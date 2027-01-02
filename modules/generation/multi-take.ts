import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import sharp, { type Metadata } from "sharp";
import type { Database } from "@/db/connect";
import {
  generationJobs,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import {
  commitStagedAsset,
  createScratchFilePath,
  deleteAssetObject,
} from "@/modules/asset/storage";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import {
  buildScopedIdempotencyKey,
  findExistingIdempotentJob,
} from "./character-slot";
import { buildAndPersistReferenceCollage } from "./collage-builder";
import { cleanupDerivedImageAsset } from "./pixel-tools";
import { getModelRegistryEntry, planVideoBeatSegments } from "./model-registry";
import {
  DEFAULT_MASK_INPAINT_PRIORITY,
  DEFAULT_VIDEO_DRAFT_PRIORITY,
  resolveAvailableModel,
} from "./provider-availability";
import { createQuote, submitJob } from "./service";

/**
 * Multi-Take Batch Generation (2-3 parallel takes with distinct seeds) &
 * 1-Click Auto-Chunk Long Shot Execution (splits shots exceeding maxSingleSeconds
 * and chains chunks via 0-cr Last-Frame Relay in the worker).
 */
export async function queueShotMultiTakeOrChunk(
  db: Database,
  ownerId: string,
  shotId: string,
  input: {
    mode: "multi_take" | "auto_chunk";
    modelCode?: string;
    takeCount?: number;
    durationSeconds?: number;
    prompt?: string;
    referenceVersionIds?: string[];
    videoReferenceIds?: string[];
    collageMode?: boolean;
    contactShotLead?: boolean;
    generateAudio?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey: string,
) {
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
      projectLanguage: universes.projectLanguage,
    })
    .from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(shots.id, shotId),
        eq(universes.ownerUserId, ownerId),
        isNull(shots.deletedAt),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  let modelCode = input.modelCode?.trim() || "";
  if (!modelCode) {
    const resolved = await resolveAvailableModel(db, {
      kind: "video",
      preferredCodes: DEFAULT_VIDEO_DRAFT_PRIORITY,
      allowedModelCodes: effective.limits.allowedModelCodes,
      excludeHidden: true,
      predicate: (m) => m.code !== "video-lipsync" && !m.capabilities.requiresVideoInput,
    });
    if (!resolved) {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
    modelCode = resolved.code;
  }
  const reg = getModelRegistryEntry(modelCode);
  if (!reg || reg.kind !== "video") {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  let effectiveRefs = input.referenceVersionIds?.length
    ? [...new Set(input.referenceVersionIds)]
    : [row.shot.production.pictureId, row.shot.production.previewPictureId].filter(
        (id): id is string => Boolean(id),
      );

  // Filter to approved references in this universe
  if (effectiveRefs.length > 0) {
    const valid = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, effectiveRefs),
          eq(storedImages.universeId, row.story.universeId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(valid.map((v) => v.id));
    effectiveRefs = effectiveRefs.filter((id) => validSet.has(id));
  }

  const autoChunkFullKey = input.mode === "auto_chunk"
    ? buildScopedIdempotencyKey("autochunk", [shotId, modelCode, 0, idempotencyKey])
    : null;
  if (autoChunkFullKey) {
    const existing = await findExistingIdempotentJob(db, ownerId, autoChunkFullKey);
    if (existing) {
      const plan = planVideoBeatSegments(row.shot.durationMs, reg.capabilities);
      const segments = plan.segmentsSeconds.length > 0 ? plan.segmentsSeconds : [4];
      return {
        mode: "auto_chunk" as const,
        segmentsSeconds: segments,
        collageAssetId: null,
        queued: [{ takeIndex: 0, jobId: existing.jobId, status: existing.status, creditsReserved: existing.creditsReserved }],
      };
    }
  }

  // Zero-credit Smart Collage Packing when user opts in or exceeds model maxReferences
  let collageAssetId: string | null = null;
  const maxRefs = reg.capabilities.maxReferences ?? 1;
  if ((input.collageMode || effectiveRefs.length > maxRefs) && effectiveRefs.length >= 2) {
    const collage = await buildAndPersistReferenceCollage(db, ownerId, row.story.universeId, {
      assetIds: effectiveRefs.slice(0, 4),
      title: `${row.shot.title} · Smart Ref Collage`,
    });
    collageAssetId = collage.collageAssetId;
    effectiveRefs = [collageAssetId];
  } else {
    effectiveRefs = effectiveRefs.slice(0, maxRefs);
  }

  const cleanupCollageIfUnused = async () => {
    if (!collageAssetId) return;
    await cleanupDerivedImageAsset(db, ownerId, row.story.universeId, collageAssetId).catch(() => undefined);
  };

  const videoReferenceIds =
    reg.capabilities.supportsVideoReference
      ? [...new Set([...(input.videoReferenceIds ?? []), ...(row.shot.production.videoReferenceIds ?? [])])].slice(0, 2)
      : [];

  const basePrompt = (input.prompt?.trim() || row.shot.visualPrompt || row.shot.action || row.shot.title).slice(0, 1800);
  const contactShotLead = input.contactShotLead ?? row.shot.production.contactShotLead ?? false;

  if (input.mode === "auto_chunk") {
    const plan = planVideoBeatSegments(row.shot.durationMs, reg.capabilities);
    const segments = plan.segmentsSeconds.length > 0 ? plan.segmentsSeconds : [4];
    const firstDur = segments[0]!;
    const fullKey = autoChunkFullKey!;

    try {
      const quote = await createQuote(db, ownerId, {
        universeId: row.story.universeId,
        shotId,
        modelCode,
        kind: "video",
        referenceSelection: effectiveRefs.length ? "manual" : "auto",
        referenceVersionIds: effectiveRefs,
        providerProcessingAccepted: input.providerProcessingAccepted,
        parameters: {
          feature: "shot",
          storyId: row.story.id,
          sceneId: row.scene.id,
          durationSeconds: firstDur,
          aspectRatio: "16:9",
          generateAudio: Boolean(input.generateAudio && reg.capabilities.supportsNativeAudio),
          contactShotLead,
          ...(videoReferenceIds.length ? { videoReferenceIds } : {}),
          ...(collageAssetId ? { collageMode: true } : {}),
          autoChunkPlan: {
            segmentsSeconds: segments,
            currentIndex: 0,
            shotId,
          },
          prompt: `${basePrompt} [Beat 1/${segments.length}, ${firstDur}s]`.slice(0, 2000),
          title: `${row.shot.title} · Beat 1/${segments.length}`.slice(0, 120),
        },
      });
      const job = await submitJob(
        db,
        ownerId,
        { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
        fullKey,
      );
      return {
        mode: "auto_chunk" as const,
        segmentsSeconds: segments,
        collageAssetId,
        queued: [{ takeIndex: 0, jobId: job.jobId, status: job.status, creditsReserved: job.creditsReserved }],
      };
    } catch (error) {
      await cleanupCollageIfUnused();
      throw error;
    }
  }

  // Multi-Take Batch (2-3 parallel takes with distinct seeds)
  const requestedCount = Math.min(3, Math.max(2, Math.round(input.takeCount ?? 2)));
  const activeRows = await db
    .select({ active: count() })
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.ownerUserId, ownerId),
        inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
      ),
    );
  const { limits } = effective;
  const budgetSlots = Math.max(1, limits.jobs - Number(activeRows[0]?.active ?? 0));
  const actualCount = Math.min(requestedCount, budgetSlots);
  const batchId = randomUUID().slice(0, 24);
  const baseSeed = Math.floor(Math.random() * 1_000_000) + 100;
  const durationSeconds = input.durationSeconds ?? reg.capabilities.durationSpec?.defaultSeconds ?? 4;

  const queued: Array<{ takeIndex: number; jobId: string; status: string; creditsReserved: number; seed: number }> = [];
  const failed: Array<{ takeIndex: number; code: string }> = [];

  for (let i = 0; i < actualCount; i += 1) {
    const seed = baseSeed + i * 97;
    const fullKey = buildScopedIdempotencyKey("multitake", [shotId, modelCode, i, idempotencyKey]);
    try {
      const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
      if (existing) {
        queued.push({
          takeIndex: i + 1,
          jobId: existing.jobId,
          status: existing.status,
          creditsReserved: existing.creditsReserved,
          seed,
        });
        continue;
      }
      const quote = await createQuote(db, ownerId, {
        universeId: row.story.universeId,
        shotId,
        modelCode,
        kind: "video",
        referenceSelection: effectiveRefs.length ? "manual" : "auto",
        referenceVersionIds: effectiveRefs,
        providerProcessingAccepted: input.providerProcessingAccepted,
        parameters: {
          feature: "shot",
          storyId: row.story.id,
          sceneId: row.scene.id,
          durationSeconds,
          aspectRatio: "16:9",
          seed,
          generateAudio: Boolean(input.generateAudio && reg.capabilities.supportsNativeAudio),
          contactShotLead,
          multiTakeBatchId: batchId,
          ...(videoReferenceIds.length ? { videoReferenceIds } : {}),
          ...(collageAssetId ? { collageMode: true } : {}),
          prompt: basePrompt,
          title: `${row.shot.title} · Take ${i + 1}`.slice(0, 120),
        },
      });
      const job = await submitJob(
        db,
        ownerId,
        { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
        fullKey,
      );
      queued.push({
        takeIndex: i + 1,
        jobId: job.jobId,
        status: job.status,
        creditsReserved: job.creditsReserved,
        seed,
      });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "GENERATION_FAILED";
      failed.push({ takeIndex: i + 1, code });
      if (code === "INSUFFICIENT_CREDITS" || code === "JOB_LIMIT_REACHED" || code === "PLAN_LIMIT_REACHED") {
        break;
      }
    }
  }

  if (queued.length === 0 && collageAssetId) {
    await cleanupCollageIfUnused();
    collageAssetId = null;
  }

  return {
    mode: "multi_take" as const,
    batchId,
    requestedCount,
    collageAssetId,
    queued,
    failed,
  };
}

/**
 * Localized Mask Inpainting (default Vertex AI Nano Banana 3 `image-nano-banana-3`,
 * with Alibaba Wan 2.7 Image Pro `image-wan-pro` as high-detail alternative):
 * Persists a binary PNG mask drawn in the browser canvas privately, then invokes a
 * mask-capable image model to repair ONLY the masked area without drifting the rest of the frame.
 */
export async function queueAssetMaskInpaint(
  db: Database,
  ownerId: string,
  assetId: string,
  input: {
    maskBase64Png: string;
    prompt: string;
    modelCode?: string;
    providerProcessingAccepted?: true;
  },
  idempotencyKey: string,
) {
  let chosenModelCode = input.modelCode?.trim() || "";
  if (!chosenModelCode) {
    const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
    const resolved = await resolveAvailableModel(db, {
      kind: "image",
      preferredCodes: DEFAULT_MASK_INPAINT_PRIORITY,
      allowedModelCodes: effective.limits.allowedModelCodes,
      predicate: (m) => Boolean(m.capabilities.supportsMaskInpaint),
    });
    if (!resolved) {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
    chosenModelCode = resolved.code;
  }
  const chosenEntry = getModelRegistryEntry(chosenModelCode);
  if (!chosenEntry || chosenEntry.kind !== "image" || !chosenEntry.capabilities.supportsMaskInpaint) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }
  const [source] = await db
    .select({
      id: storedImages.id,
      universeId: storedImages.universeId,
      title: storedImages.title,
      originalName: storedImages.originalName,
      folder: storedImages.folder,
      width: storedImages.width,
      height: storedImages.height,
    })
    .from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(
      and(
        eq(storedImages.id, assetId),
        eq(storedImages.ownerUserId, ownerId),
        eq(universes.ownerUserId, ownerId),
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

  const stripped = input.maskBase64Png.replace(/^data:image\/png;base64,/, "").trim();
  const rawMask = Buffer.from(stripped, "base64");
  if (rawMask.length === 0 || rawMask.length > 8_000_000) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }
  // Normalize mask safely via Sharp into clean PNG matching source aspect
  let normalizedMask: Buffer;
  let maskMeta: Metadata;
  try {
    normalizedMask = await sharp(rawMask, { limitInputPixels: 24_000_000 })
      .ensureAlpha()
      .png()
      .toBuffer();
    maskMeta = await sharp(normalizedMask).metadata();
  } catch {
    throw new ApiError(422, "INVALID_IMAGE", "errors.invalidImage");
  }
  const maskHash = createHash("sha256").update(normalizedMask).digest("hex");

  const fullKey = buildScopedIdempotencyKey("inpaint", [
    assetId,
    chosenModelCode,
    maskHash.slice(0, 16),
    idempotencyKey,
  ]);
  const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existing) {
    return {
      jobId: existing.jobId,
      status: existing.status,
      creditsReserved: existing.creditsReserved,
      modelCode: existing.modelCode,
      maskAssetId: null,
    };
  }

  const now = new Date();
  const maskAssetId = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(382414034)`);
    const { limits } = await readEffectivePlan(tx, ownerId, now);
    const [{ usage }] = await tx
      .select({
        usage: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
      })
      .from(storedImages)
      .innerJoin(universes, eq(universes.id, storedImages.universeId))
      .where(and(eq(storedImages.ownerUserId, ownerId), isNull(universes.deletedAt)));
    if (usage + normalizedMask.length > limits.storageBytes) {
      throw new ApiError(403, "STORAGE_QUOTA_EXCEEDED", "errors.storageQuota");
    }

    const [inserted] = await tx
      .insert(storedImages)
      .values({
        ownerUserId: ownerId,
        universeId: source.universeId,
        assetType: "image",
        renderSource: "upload",
        originalName: `inpaint-mask-${randomUUID()}.png`,
        title: `${(source.title || source.originalName || "Asset").slice(0, 80)} (Inpaint Mask)`,
        tags: ["inpaint-mask"],
        folder: source.folder || "AI Studio",
        parentAssetId: source.id,
        mime: "image/png",
        bytes: normalizedMask.length,
        sha256: maskHash,
        width: maskMeta.width ?? source.width ?? 1024,
        height: maskMeta.height ?? source.height ?? 1024,
        readyAt: now,
        approvedAt: now,
      })
      .returning({ id: storedImages.id });

    const id = inserted!.id;
    const scratch = await createScratchFilePath(`mask-${id}.png`);
    try {
      await writeFile(scratch, normalizedMask, { mode: 0o640 });
      await commitStagedAsset(
        ownerId,
        source.universeId,
        "image",
        id,
        scratch,
        normalizedMask.length,
        maskHash,
        "image/png",
      );
    } catch (error) {
      await deleteAssetObject(ownerId, source.universeId, "image", id).catch(() => undefined);
      throw error;
    } finally {
      await rm(scratch, { force: true }).catch(() => undefined);
    }
    await enforceAccountCapacity(tx, ownerId, limits);
    return id;
  });

  try {
    const quote = await createQuote(db, ownerId, {
      universeId: source.universeId,
      modelCode: chosenModelCode,
      kind: "image",
      referenceSelection: "manual",
      referenceVersionIds: [source.id],
      providerProcessingAccepted: input.providerProcessingAccepted,
      parameters: {
        feature: "general",
        inpaintMaskAssetId: maskAssetId,
        zeroDriftComposite: true,
        aspectRatio: "16:9",
        prompt: `Localized mask inpaint edit: ${input.prompt.trim()}. Preserve every unmasked pixel, lighting angle, and texture seamlessly.`.slice(0, 2000),
        title: `${(source.title || "Asset").slice(0, 96)} (Inpainted)`,
        folder: source.folder || "AI Studio",
      },
    });

    const job = await submitJob(
      db,
      ownerId,
      { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
      fullKey,
    );

    return {
      jobId: job.jobId,
      status: job.status,
      creditsReserved: job.creditsReserved,
      modelCode: chosenModelCode,
      maskAssetId,
    };
  } catch (error) {
    await deleteAssetObject(ownerId, source.universeId, "image", maskAssetId).catch(() => undefined);
    await db.delete(storedImages).where(eq(storedImages.id, maskAssetId)).catch(() => undefined);
    throw error;
  }
}
