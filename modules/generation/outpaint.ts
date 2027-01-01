import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { materializeAsset } from "@/modules/asset/storage";
import { quoteInput } from "./contracts";
import { prepareOutpaintCanvasAndMask, type OutpaintTargetAspect } from "./outpaint-core";
import { persistDerivedImageAsset } from "./pixel-tools";
import { createQuote, submitJob } from "./service";

/**
 * AI Vertical/Horizontal Keyframe Outpainting (16:9 <-> 9:16):
 * Pads the source image with mirror lighting cues + black/white outpaint mask at 0 cr,
 * then queues Zero-Drift Mask Inpainting so ONLY the newly added margins are painted
 * while the original frame pixels remain exact diff === 0.
 */
export async function queueAssetOutpaint(
  db: Database,
  ownerId: string,
  sourceAssetId: string,
  input: {
    targetAspect: OutpaintTargetAspect;
    prompt?: string;
    modelCode?: string;
    shotId?: string;
    providerProcessingAccepted?: true;
  },
  idempotencyKey: string,
) {
  const [source] = await db
    .select()
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, sourceAssetId),
        eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!source) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const mat = await materializeAsset(ownerId, source.universeId, "image", source.id);
  let prepared;
  try {
    prepared = await prepareOutpaintCanvasAndMask(mat.path, input.targetAspect);
  } finally {
    await mat.cleanup();
  }

  const baseTitle = source.title || source.originalName || source.id.slice(0, 8);
  const padded = await persistDerivedImageAsset(db, {
    ownerId,
    universeId: source.universeId,
    parentAssetId: source.id,
    buffer: prepared.paddedImagePng,
    width: prepared.width,
    height: prepared.height,
    mime: "image/png",
    sha256: prepared.paddedSha256,
    title: `Outpaint Canvas (${input.targetAspect}) · ${baseTitle}`.slice(0, 120),
    folder: "outpaint",
    tags: ["outpaint-canvas", input.targetAspect],
    originalName: `outpaint-canvas-${input.targetAspect.replace(":", "x")}.png`,
    syntheticPolicyVersion: source.syntheticPolicyVersion,
    autoApprove: true,
  });

  const mask = await persistDerivedImageAsset(db, {
    ownerId,
    universeId: source.universeId,
    parentAssetId: source.id,
    buffer: prepared.maskPng,
    width: prepared.width,
    height: prepared.height,
    mime: "image/png",
    sha256: prepared.maskSha256,
    title: `Outpaint Mask (${input.targetAspect})`.slice(0, 120),
    folder: "outpaint",
    tags: ["outpaint-mask", input.targetAspect],
    originalName: `outpaint-mask-${input.targetAspect.replace(":", "x")}.png`,
    syntheticPolicyVersion: source.syntheticPolicyVersion,
    autoApprove: true,
  });

  const prompt = [
    `Seamlessly extend and outpaint ONLY the masked ${input.targetAspect} margins around the original scene.`,
    input.prompt?.trim()
      ? `Extended area direction: ${input.prompt.trim()}.`
      : "Continue natural environment architecture, sky/ceiling headroom, floor texture, lighting direction, and depth of field seamlessly across the border.",
    "Preserve exact color grade, lens grain, and original center composition untouched.",
  ].join(" ");

  const quote = await createQuote(
    db,
    ownerId,
    quoteInput.parse({
      universeId: source.universeId,
      kind: "image",
      modelCode: input.modelCode ?? "image-nano-banana-3",
      ...(input.shotId ? { shotId: input.shotId } : {}),
      referenceSelection: "manual",
      referenceVersionIds: [padded.assetId],
      ...(input.providerProcessingAccepted ? { providerProcessingAccepted: true } : {}),
      parameters: {
        feature: input.shotId ? "shot" : "general",
        aspectRatio: input.targetAspect,
        inpaintMaskAssetId: mask.assetId,
        zeroDriftComposite: true,
        prompt,
        title: `Outpainted ${input.targetAspect} · ${baseTitle}`.slice(0, 120),
      },
    }),
  );

  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
    idempotencyKey,
  );

  return {
    jobId: job.jobId,
    quoteId: quote.quoteId,
    status: job.status,
    creditsReserved: quote.creditAmount,
    targetAspect: input.targetAspect,
    paddedAssetId: padded.assetId,
    maskAssetId: mask.assetId,
  };
}
