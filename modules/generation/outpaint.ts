import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { materializeAsset } from "@/modules/asset/storage";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { findExistingIdempotentJob } from "./character-slot";
import { quoteInput } from "./contracts";
import { prepareOutpaintCanvasAndMask, type OutpaintTargetAspect } from "./outpaint-core";
import { cleanupDerivedImageAsset, persistDerivedImageAsset } from "./pixel-tools";
import { DEFAULT_MASK_INPAINT_PRIORITY, resolveAvailableModel } from "./provider-availability";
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
    .select({
      id: storedImages.id,
      universeId: storedImages.universeId,
      title: storedImages.title,
      originalName: storedImages.originalName,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
    })
    .from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(
      and(
        eq(storedImages.id, sourceAssetId),
        eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!source) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const existing = await findExistingIdempotentJob(db, ownerId, idempotencyKey);
  if (existing) {
    return {
      jobId: existing.jobId,
      quoteId: null,
      status: existing.status,
      creditsReserved: existing.creditsReserved,
      targetAspect: input.targetAspect,
      paddedAssetId: null,
      maskAssetId: null,
    };
  }

  // Resolve an active mask-inpaint model BEFORE persisting derived canvas/mask assets so
  // disabling Vertex AI automatically fails over to Alibaba (or fails fast with 0 orphaned files).
  const effectivePlan = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  const chosenModel = await resolveAvailableModel(db, {
    kind: "image",
    explicitCode: input.modelCode,
    preferredCodes: DEFAULT_MASK_INPAINT_PRIORITY,
    allowedModelCodes: effectivePlan.limits.allowedModelCodes,
    predicate: (m) => Boolean(m.capabilities.supportsMaskInpaint),
  });
  if (!chosenModel || (input.modelCode && chosenModel.code !== input.modelCode)) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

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

  let maskAssetId: string | null = null;
  try {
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
    maskAssetId = mask.assetId;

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
        modelCode: chosenModel.code,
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
  } catch (error) {
    // Delete padded first so any unsubmitted quote referencing padded.assetId is removed before mask cleanup
    await cleanupDerivedImageAsset(db, ownerId, source.universeId, padded.assetId).catch(() => undefined);
    if (maskAssetId) {
      await cleanupDerivedImageAsset(db, ownerId, source.universeId, maskAssetId).catch(() => undefined);
    }
    throw error;
  }
}
