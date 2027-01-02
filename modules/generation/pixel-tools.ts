import "server-only";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import type { Database } from "@/db/connect";
import {
  assetDependencies,
  characterReferenceSlots,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  commitStagedAsset,
  createScratchFilePath,
  deleteAssetObject,
  materializeAsset,
} from "@/modules/asset/storage";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import type { AccessorySlice, CharacterStateVariant } from "@/modules/story/production";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import {
  buildScopedIdempotencyKey,
  findExistingIdempotentJob,
  inspectAssetEditLineage,
  selectCharacterImageModel,
} from "./character-slot";
import {
  cropTelephotoBuffer,
  extractAboveNeckFaceBuffer,
  extractSquarePatchBuffer,
  type PixelRect,
  type SquarePatchBox,
} from "./face-patch-core";
import { getModelRegistryEntry } from "./model-registry";
import {
  DEFAULT_MASK_INPAINT_PRIORITY,
  resolveAvailableModel,
} from "./provider-availability";
import { createQuote, listModels, submitJob } from "./service";
import { computeSheetGrid, sliceGridImageToBuffers } from "./sheet-slicer";

type PersistDerivedInput = {
  ownerId: string;
  universeId: string;
  parentAssetId: string;
  buffer: Buffer;
  width: number;
  height: number;
  mime: "image/webp" | "image/png";
  sha256: string;
  title: string;
  folder: string;
  tags: string[];
  originalName: string;
  syntheticPolicyVersion?: string | null;
  autoApprove?: boolean;
};

export async function cleanupDerivedImageAsset(
  db: Database,
  ownerId: string,
  universeId: string,
  assetId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(generationQuotes)
      .where(
        and(
          eq(generationQuotes.ownerUserId, ownerId),
          eq(generationQuotes.universeId, universeId),
          eq(generationQuotes.referenceId, assetId),
          sql`NOT EXISTS (SELECT 1 FROM generation_jobs gj WHERE gj.quote_id = ${generationQuotes.id})`,
        ),
      );
    await tx
      .delete(storedImages)
      .where(
        and(
          eq(storedImages.id, assetId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.assetType, "image"),
        ),
      );
  });
  await deleteAssetObject(ownerId, universeId, "image", assetId).catch(() => undefined);
}

/**
 * Persists a 0-credit derived image (crop, face-only extract, accessory slice, or face patch source)
 * into private storage with advisory lock, quota enforcement, and asset_dependencies provenance.
 */
export async function persistDerivedImageAsset(
  db: Database,
  input: PersistDerivedInput,
): Promise<{ assetId: string; width: number; height: number; bytes: number; mime: string }> {
  const now = new Date();
  let committedAssetId: string | null = null;
  let assetId: string;
  try {
    assetId = await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, input.ownerId);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(382414034)`);
      const { limits } = await readEffectivePlan(tx, input.ownerId, now);
      const [{ usage }] = await tx
        .select({
          usage: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
        })
        .from(storedImages)
        .innerJoin(universes, eq(universes.id, storedImages.universeId))
        .where(and(eq(storedImages.ownerUserId, input.ownerId), isNull(universes.deletedAt)));
      if (usage + input.buffer.length > limits.storageBytes) {
        throw new ApiError(403, "STORAGE_QUOTA_EXCEEDED", "errors.storageQuota");
      }

      const [inserted] = await tx
        .insert(storedImages)
        .values({
          ownerUserId: input.ownerId,
          universeId: input.universeId,
          assetType: "image",
          renderSource: "extract",
          originalName: input.originalName.slice(0, 180),
          title: input.title.slice(0, 120),
          tags: input.tags,
          folder: (input.folder || "AI Studio").slice(0, 80),
          parentAssetId: input.parentAssetId,
          syntheticPolicyVersion: input.syntheticPolicyVersion ?? null,
          mime: input.mime,
          bytes: input.buffer.length,
          sha256: input.sha256,
          width: input.width,
          height: input.height,
          readyAt: now,
          approvedAt: input.autoApprove !== false ? now : null,
        })
        .returning({ id: storedImages.id });

      const id = inserted!.id;
      await enforceAccountCapacity(tx, input.ownerId, limits);
      await tx
        .insert(assetDependencies)
        .values({
          universeId: input.universeId,
          sourceAssetId: input.parentAssetId,
          targetAssetId: id,
          relation: "reference_to_output",
        })
        .onConflictDoNothing();

      const ext = input.mime === "image/png" ? "png" : "webp";
      const scratch = await createScratchFilePath(`derived-${id}-${randomUUID()}.${ext}`);
      try {
        await writeFile(scratch, input.buffer, { mode: 0o640 });
        committedAssetId = id;
        await commitStagedAsset(
          input.ownerId,
          input.universeId,
          "image",
          id,
          scratch,
          input.buffer.length,
          input.sha256,
          input.mime,
        );
      } catch (error) {
        committedAssetId = null;
        await deleteAssetObject(input.ownerId, input.universeId, "image", id).catch(() => undefined);
        throw error;
      } finally {
        await rm(scratch, { force: true }).catch(() => undefined);
      }

      return id;
    });
  } catch (error) {
    if (committedAssetId) {
      await deleteAssetObject(input.ownerId, input.universeId, "image", committedAssetId).catch(() => undefined);
    }
    throw error;
  }

  return {
    assetId,
    width: input.width,
    height: input.height,
    bytes: input.buffer.length,
    mime: input.mime,
  };
}

/**
 * 0-Credit Interactive Telephoto Punch-In Crop (all plans, including Explorer).
 * Crops a clean 16:9 or custom rect via Sharp Lanczos3 from any approved image asset.
 */
export async function cropAssetTelephoto(
  db: Database,
  ownerId: string,
  assetId: string,
  input: {
    left: number;
    top: number;
    width: number;
    height: number;
    normalized?: boolean;
    outputWidth?: number;
    outputHeight?: number;
    title?: string;
    attachToShotId?: string;
  },
) {
  const [source] = await db
    .select({
      id: storedImages.id,
      universeId: storedImages.universeId,
      title: storedImages.title,
      originalName: storedImages.originalName,
      folder: storedImages.folder,
      width: storedImages.width,
      height: storedImages.height,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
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
        isNull(storedImages.archivedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!source) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const mat = await materializeAsset(ownerId, source.universeId, "image", source.id);
  try {
    const meta = await sharp(mat.path, { limitInputPixels: 32_000_000 }).metadata();
    const imgW = meta.width ?? source.width ?? 1024;
    const imgH = meta.height ?? source.height ?? 576;
    const rect: PixelRect = input.normalized
      ? {
          left: Math.round(input.left * imgW),
          top: Math.round(input.top * imgH),
          width: Math.round(input.width * imgW),
          height: Math.round(input.height * imgH),
        }
      : {
          left: input.left,
          top: input.top,
          width: input.width,
          height: input.height,
        };

    const cropped = await cropTelephotoBuffer(mat.path, rect, {
      outputWidth: input.outputWidth,
      outputHeight: input.outputHeight,
      format: "webp",
    });

    const saved = await persistDerivedImageAsset(db, {
      ownerId,
      universeId: source.universeId,
      parentAssetId: source.id,
      buffer: cropped.buffer,
      width: cropped.width,
      height: cropped.height,
      mime: "image/webp",
      sha256: cropped.sha256,
      title: input.title?.trim() || `${(source.title || source.originalName || "Frame").slice(0, 88)} (Telephoto Crop)`,
      folder: source.folder || "AI Studio",
      tags: ["telephoto-crop", "zero-credit"],
      originalName: `crop-${source.id.slice(0, 8)}-${randomUUID().slice(0, 6)}.webp`,
      syntheticPolicyVersion: source.syntheticPolicyVersion,
      autoApprove: true,
    });

    if (input.attachToShotId) {
      const [shotRow] = await db
        .select({ id: shots.id, storyId: scenes.storyId, production: shots.production })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            eq(shots.id, input.attachToShotId),
            eq(stories.universeId, source.universeId),
            isNull(shots.deletedAt),
          ),
        )
        .limit(1);
      if (shotRow) {
        const takes = shotRow.production?.takeIds ?? [];
        const nextTakes = takes.includes(saved.assetId) ? takes : [...takes, saved.assetId].slice(0, 16);
        await db
          .update(shots)
          .set({ production: { ...(shotRow.production ?? {}), takeIds: nextTakes } })
          .where(eq(shots.id, shotRow.id));
      }
    }

    return {
      assetId: saved.assetId,
      width: saved.width,
      height: saved.height,
      bytes: saved.bytes,
      creditsUsed: 0,
    };
  } finally {
    await mat.cleanup();
  }
}

/**
 * 0-Credit Face-Only Extractor: crops cleanly above the neckline/collar from the character's
 * Master Sheet (or primary portrait) and binds the spoiler-free `faceOnly` slot. Open to ALL plans.
 */
export async function extractCharacterFaceOnlyCrop(
  db: Database,
  ownerId: string,
  versionId: string,
  customRect?: PixelRect,
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      projectLanguage: universes.projectLanguage,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [masterSlot] = await db
    .select({ assetId: characterReferenceSlots.assetId })
    .from(characterReferenceSlots)
    .where(and(eq(characterReferenceSlots.versionId, versionId), eq(characterReferenceSlots.slot, "masterSheet")))
    .limit(1);

  const sourceAssetId = masterSlot?.assetId ?? entry.anchorImageId;
  if (!sourceAssetId) {
    throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }

  const [sourceAsset] = await db
    .select({
      id: storedImages.id,
      folder: storedImages.folder,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
    })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, sourceAssetId),
        eq(storedImages.universeId, entry.universeId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!sourceAsset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const mat = await materializeAsset(ownerId, entry.universeId, "image", sourceAsset.id);
  try {
    const face = await extractAboveNeckFaceBuffer(mat.path, customRect);
    const saved = await persistDerivedImageAsset(db, {
      ownerId,
      universeId: entry.universeId,
      parentAssetId: sourceAsset.id,
      buffer: face.buffer,
      width: face.width,
      height: face.height,
      mime: "image/webp",
      sha256: face.sha256,
      title: `${entry.characterName} · Face-Only (Above Neckline)`,
      folder: sourceAsset.folder || (entry.projectLanguage === "id" ? "Karakter AI" : "AI Characters"),
      tags: ["face-only", "spoiler-free", "zero-credit"],
      originalName: `face-only-${versionId.slice(0, 8)}.webp`,
      syntheticPolicyVersion: sourceAsset.syntheticPolicyVersion,
      autoApprove: true,
    });

    await db
      .insert(characterReferenceSlots)
      .values({
        versionId,
        slot: "faceOnly",
        assetId: saved.assetId,
        notes: "Spoiler-free face-only portrait cropped above neckline",
      })
      .onConflictDoUpdate({
        target: [characterReferenceSlots.versionId, characterReferenceSlots.slot],
        set: {
          assetId: saved.assetId,
          notes: "Spoiler-free face-only portrait cropped above neckline",
        },
      });

    return {
      slot: "faceOnly" as const,
      assetId: saved.assetId,
      width: saved.width,
      height: saved.height,
      creditsUsed: 0,
    };
  } finally {
    await mat.cleanup();
  }
}

/**
 * 0-Credit Accessories Grid Slicer: slices the character's consolidated `accessoriesSheet`
 * into individual per-item assets and stores them in `profile.accessorySlices` so anti-spoiler
 * State Variants can attach ONLY non-spoiler items! Open to ALL plans.
 */
export async function sliceCharacterAccessoriesGrid(
  db: Database,
  ownerId: string,
  versionId: string,
  options?: { cols?: number; rows?: number; labels?: string[] },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      characterName: characters.name,
      profile: characterVersions.profile,
      revision: characterVersions.revision,
      projectLanguage: universes.projectLanguage,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [accSlot] = await db
    .select({ assetId: characterReferenceSlots.assetId })
    .from(characterReferenceSlots)
    .where(and(eq(characterReferenceSlots.versionId, versionId), eq(characterReferenceSlots.slot, "accessoriesSheet")))
    .limit(1);
  if (!accSlot) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");

  const [sheetAsset] = await db
    .select({
      id: storedImages.id,
      folder: storedImages.folder,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
    })
    .from(storedImages)
    .where(and(eq(storedImages.id, accSlot.assetId), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt)))
    .limit(1);
  if (!sheetAsset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const labels = (
    options?.labels?.length
      ? options.labels
      : entry.profile?.accessoryItems?.length
        ? entry.profile.accessoryItems
        : (entry.profile?.accessories ?? "")
            .split(/[,;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
  ).slice(0, 12);
  const countItems = Math.max(2, labels.length || 4);
  const grid = options?.cols && options?.rows
    ? { cols: options.cols, rows: options.rows }
    : computeSheetGrid(countItems);

  const mat = await materializeAsset(ownerId, entry.universeId, "image", sheetAsset.id);
  try {
    const panels = await sliceGridImageToBuffers(mat.path, grid.cols, grid.rows, countItems);
    const slices: AccessorySlice[] = [];
    for (const panel of panels) {
      const label = labels[panel.index] || `Accessory ${panel.index + 1}`;
      const saved = await persistDerivedImageAsset(db, {
        ownerId,
        universeId: entry.universeId,
        parentAssetId: sheetAsset.id,
        buffer: panel.buffer,
        width: panel.width,
        height: panel.height,
        mime: "image/webp",
        sha256: panel.sha256,
        title: `${entry.characterName} · ${label}`,
        folder: sheetAsset.folder || (entry.projectLanguage === "id" ? "Karakter AI" : "AI Characters"),
        tags: ["accessory-slice", "zero-credit"],
        originalName: `acc-slice-${versionId.slice(0, 8)}-${panel.index + 1}.webp`,
        syntheticPolicyVersion: sheetAsset.syntheticPolicyVersion,
        autoApprove: true,
      });
      slices.push({
        label: label.slice(0, 120),
        assetId: saved.assetId,
        row: Math.floor(panel.index / grid.cols),
        col: panel.index % grid.cols,
      });
    }

    await db
      .update(characterVersions)
      .set({
        profile: { ...(entry.profile ?? {}), accessorySlices: slices },
        revision: entry.revision + 1,
      })
      .where(eq(characterVersions.id, versionId));

    return { slices, grid, creditsUsed: 0 };
  } finally {
    await mat.cleanup();
  }
}

/**
 * Generates a Spoiler-Free Character State Variant Sheet in 1 single pass from depth=0 masterSheet
 * (e.g., "Act 1 Pre-Artifact" removing a future pendant/amulet) and registers the variant on profile.stateVariants.
 */
export async function generateSpoilerFreeVariantSheet(
  db: Database,
  ownerId: string,
  versionId: string,
  input: {
    variantName: string;
    storyId?: string | null;
    fromScenePosition?: number | null;
    toScenePosition?: number | null;
    excludedAccessories: string[];
    includedAccessories?: string[];
    negativeLockText?: string;
    modelCode?: string;
    idempotencyKey: string;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      projectLanguage: universes.projectLanguage,
      creativeConfig: universes.creativeConfig,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      appearance: characterVersions.appearance,
      profile: characterVersions.profile,
      revision: characterVersions.revision,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [existingSlots, enabledModels, effective] = await Promise.all([
    db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, versionId)),
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  const bySlot = new Map(existingSlots.map((s) => [s.slot, s.assetId]));
  let baseRefId = bySlot.get("masterSheet") ?? entry.anchorImageId ?? null;
  if (baseRefId) {
    // Enforce One-Pass Base-Layer Edit Rule: always branch from depth=0 root base asset
    const lineage = await inspectAssetEditLineage(db, baseRefId);
    if (lineage.editDepth >= 1) {
      const [rootRow] = await db
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.id, lineage.rootBaseAssetId),
            eq(storedImages.universeId, entry.universeId),
            isNotNull(storedImages.approvedAt),
            isNull(storedImages.archivedAt),
          ),
        )
        .limit(1);
      if (rootRow) baseRefId = rootRow.id;
    }
  }

  const refIds = baseRefId ? [baseRefId] : [];
  const creative = normalizeCreativeConfig(entry.creativeConfig);
  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    refIds.length,
    input.modelCode || creative.imageEngineLock.lockedModelCode || undefined,
    true,
  );

  const excludedList = input.excludedAccessories.map((s) => s.trim()).filter(Boolean);
  const includedList = (input.includedAccessories ?? []).map((s) => s.trim()).filter(Boolean);
  const negativeLock = input.negativeLockText?.trim()
    || (excludedList.length ? excludedList.map((item) => `NO ${item}`).join(", ") : "");

  const prompt = [
    `16:9 3-Panel Headless-Body Character Variant Sheet (${input.variantName}) for ${entry.characterName} on neutral #808080 gray studio backdrop, branched in 1 clean pass from the base reference.`,
    "Preserve exact face, hair, body build, and core clothing tailoring.",
    excludedList.length ? `STRICTLY REMOVE AND OMIT: ${excludedList.join(", ")} (leave clean bare garment/collar/skin in that area).` : "",
    includedList.length ? `Keep visible accessories: ${includedList.join(", ")}.` : "",
    negativeLock ? `Negative lock: ${negativeLock}.` : "",
    "Zero text labels or watermarks.",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1950);

  const fullKey = buildScopedIdempotencyKey("charvariant", [versionId, input.variantName, input.idempotencyKey]);
  const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existing) {
    return {
      jobId: existing.jobId,
      status: existing.status,
      creditsReserved: existing.creditsReserved,
      modelCode: existing.modelCode,
    };
  }

  const quote = await createQuote(db, ownerId, {
    universeId: entry.universeId,
    modelCode: chosen.code,
    kind: "image",
    referenceSelection: "manual",
    referenceVersionIds: (chosen.capabilities.maxReferences ?? 0) > 0 ? refIds : [],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "character",
      characterVersionId: versionId,
      aspectRatio: "16:9",
      prompt,
      negativePrompt: negativeLock || undefined,
      title: `${entry.characterName} · Variant: ${input.variantName}`.slice(0, 120),
      folder: entry.projectLanguage === "id" ? "Karakter AI" : "AI Characters",
    },
  });

  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
    fullKey,
  );

  // Register state variant metadata immediately on profile.stateVariants
  const variant: CharacterStateVariant = {
    id: randomUUID().slice(0, 16),
    name: input.variantName.trim().slice(0, 80),
    storyId: input.storyId ?? null,
    fromScenePosition: input.fromScenePosition ?? null,
    toScenePosition: input.toScenePosition ?? null,
    masterSheetAssetId: null,
    excludedAccessories: excludedList,
    includedAccessories: includedList,
    negativeLockText: negativeLock || undefined,
  };
  const nextVariants = [...(entry.profile?.stateVariants ?? []), variant].slice(0, 12);
  await db
    .update(characterVersions)
    .set({
      profile: { ...(entry.profile ?? {}), stateVariants: nextVariants },
      revision: entry.revision + 1,
    })
    .where(eq(characterVersions.id, versionId));

  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode: chosen.code,
    variant,
  };
}

/**
 * Zero-Drift Face-Detailer Patch Edit:
 * 1) Extracts a 1:1 1024x1024 square head patch from the original keyframe via Sharp Lanczos3 (0 cr)
 * 2) Queues a 1-pass image edit on ONLY the 1024px patch anchored to `faceReferenceAssetId` (`faceOnly`)
 * 3) Worker automatically runs border-ring MAD sub-pixel alignment + cosine-feathered elliptical composite
 *    back onto the untouched original keyframe (0 background drift!).
 */
export async function queueFaceDetailerPatch(
  db: Database,
  ownerId: string,
  assetId: string,
  input: {
    box: SquarePatchBox;
    faceReferenceAssetId: string;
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
      folder: storedImages.folder,
      syntheticPolicyVersion: storedImages.syntheticPolicyVersion,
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

  const [faceRef] = await db
    .select({ id: storedImages.id })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, input.faceReferenceAssetId),
        eq(storedImages.universeId, source.universeId),
        eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!faceRef) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  let chosenModelCode = input.modelCode?.trim() || "";
  if (!chosenModelCode) {
    const resolved = await resolveAvailableModel(db, {
      kind: "image",
      preferredCodes: ["image-reference", "image-wan-standard", ...DEFAULT_MASK_INPAINT_PRIORITY],
      allowedModelCodes: effective.limits.allowedModelCodes,
      predicate: (m) => (m.capabilities.maxReferences ?? 0) >= 2,
    });
    if (!resolved) throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    chosenModelCode = resolved.code;
  }
  const chosenEntry = getModelRegistryEntry(chosenModelCode);
  if (!chosenEntry || chosenEntry.kind !== "image" || (chosenEntry.capabilities.maxReferences ?? 0) < 2) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const fullKey = buildScopedIdempotencyKey("facepatch", [
    assetId,
    input.faceReferenceAssetId,
    input.box.x,
    input.box.y,
    input.box.size,
    chosenModelCode,
    idempotencyKey,
  ]);
  const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existing) {
    return {
      jobId: existing.jobId,
      status: existing.status,
      creditsReserved: existing.creditsReserved,
      modelCode: existing.modelCode,
    };
  }

  // Extract 1024x1024 head patch from original keyframe
  const mat = await materializeAsset(ownerId, source.universeId, "image", source.id);
  let patchAssetId: string;
  let clampedBox: { left: number; top: number; size: number };
  try {
    const extracted = await extractSquarePatchBuffer(mat.path, input.box, 1024);
    clampedBox = extracted.cropBox;
    const savedPatch = await persistDerivedImageAsset(db, {
      ownerId,
      universeId: source.universeId,
      parentAssetId: source.id,
      buffer: extracted.buffer,
      width: extracted.width,
      height: extracted.height,
      mime: "image/png",
      sha256: extracted.sha256,
      title: `${(source.title || "Keyframe").slice(0, 80)} (Face Patch 1024px)`,
      folder: source.folder || "AI Studio",
      tags: ["face-patch-source"],
      originalName: `face-patch-${source.id.slice(0, 8)}.png`,
      syntheticPolicyVersion: source.syntheticPolicyVersion,
      autoApprove: true,
    });
    patchAssetId = savedPatch.assetId;
  } finally {
    await mat.cleanup();
  }

  const prompt = [
    "Image 1 is the exact 1:1 cropped head region from the scene keyframe. Image 2 is the canonical character Face-Only identity reference.",
    "Restore crisp, faithful facial identity matching Image 2 (eyes, nose bridge, jawline, eyebrows, natural skin pores) while preserving Image 1's EXACT head angle, hair silhouette, lighting direction, color temperature, shadow falloff, and surrounding background pixels.",
    input.prompt?.trim() ? `Extra direction: ${input.prompt.trim().slice(0, 400)}.` : "",
    "Do NOT zoom, shift, rotate, or alter anything near the patch borders.",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1950);

  let quote;
  let job;
  try {
    quote = await createQuote(db, ownerId, {
      universeId: source.universeId,
      shotId: input.shotId,
      modelCode: chosenModelCode,
      kind: "image",
      referenceSelection: "manual",
      referenceVersionIds: [patchAssetId, faceRef.id],
      providerProcessingAccepted: input.providerProcessingAccepted,
      parameters: {
        feature: input.shotId ? "shot" : "general",
        aspectRatio: "1:1",
        prompt,
        title: `${(source.title || source.originalName || "Keyframe").slice(0, 84)} (Face-Locked)`,
        folder: source.folder || "AI Studio",
        zeroDriftComposite: true,
        facePatchBox: {
          sourceAssetId: source.id,
          x: clampedBox.left,
          y: clampedBox.top,
          size: clampedBox.size,
          featherPx: input.box.featherPx,
        },
      },
    });

    job = await submitJob(
      db,
      ownerId,
      { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
      fullKey,
    );
  } catch (error) {
    await cleanupDerivedImageAsset(db, ownerId, source.universeId, patchAssetId).catch(() => undefined);
    throw error;
  }

  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode: chosenModelCode,
    patchAssetId,
    cropBox: clampedBox,
  };
}

/**
 * 1-Click Auto Bridge Start Frame:
 * Generates a pixel-aligned Start Frame N seconds earlier from an approved Target/End Keyframe
 * (holding any prop visibly closed/ready to prevent hidden-prop bag extraction warping),
 * returning both the queued start-frame job AND a pre-configured start_end_frame (>=10s) video recipe.
 */
export async function queueBridgeStartFrame(
  db: Database,
  ownerId: string,
  shotId: string,
  input: {
    endFrameAssetId?: string;
    secondsEarlier?: number;
    bridgeNote?: string;
    visiblePropInHand?: string;
    modelCode?: string;
    providerProcessingAccepted?: true;
  },
  idempotencyKey: string,
) {
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
      creativeConfig: universes.creativeConfig,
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

  const targetEndId =
    input.endFrameAssetId
    ?? row.shot.continuityMeta?.endFrameAssetId
    ?? row.shot.production.pictureId
    ?? null;
  if (!targetEndId) {
    throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }

  const [validEnd] = await db
    .select({ id: storedImages.id })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, targetEndId),
        eq(storedImages.universeId, row.story.universeId),
        eq(storedImages.ownerUserId, ownerId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!validEnd) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const creative = normalizeCreativeConfig(row.creativeConfig);
  const [enabledModels, effective] = await Promise.all([
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);
  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    1,
    input.modelCode || creative.imageEngineLock.lockedModelCode || undefined,
    true,
  );

  const secs = Math.max(2, Math.min(12, Math.round(input.secondsEarlier ?? 4)));
  const propClause = input.visiblePropInHand?.trim()
    ? `Subject is ALREADY visibly holding the ${input.visiblePropInHand.trim()} closed/ready in hand (never hidden inside bag/pocket).`
    : "Any featured prop is ALREADY visibly held in closed/resting state in hand (no hidden extraction from bags or pockets).";

  const prompt = [
    `Pixel-aligned bridge START frame depicting the EXACT same camera framing, lens, lighting angle, environment geometry, and character wardrobe as the reference END frame, captured ${secs} seconds EARLIER right before the action completes.`,
    propClause,
    input.bridgeNote?.trim() ? `Initial pose & staging: ${input.bridgeNote.trim().slice(0, 320)}.` : `Initial state leading smoothly into: ${(row.shot.action || row.shot.title).slice(0, 260)}.`,
    "Keep background structures and camera horizon 100% locked to the reference frame for seamless start-to-end video interpolation.",
  ].join(" ").slice(0, 1950);

  const fullKey = buildScopedIdempotencyKey("bridge-start", [shotId, validEnd.id, secs, idempotencyKey]);
  const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existing) {
    return {
      jobId: existing.jobId,
      status: existing.status,
      creditsReserved: existing.creditsReserved,
      modelCode: existing.modelCode,
      endFrameAssetId: validEnd.id,
      recommendedVideoRecipe: {
        videoInputMode: "start_end_frame" as const,
        endReferenceId: validEnd.id,
        recommendedDurationSeconds: Math.max(10, Math.ceil(row.shot.durationMs / 1000)),
        audioMode: "diegetic_only" as const,
      },
    };
  }

  const quote = await createQuote(db, ownerId, {
    universeId: row.story.universeId,
    shotId,
    modelCode: chosen.code,
    kind: "image",
    referenceSelection: "manual",
    referenceVersionIds: [validEnd.id],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "shot",
      storyId: row.story.id,
      sceneId: row.scene.id,
      aspectRatio: "16:9",
      prompt,
      title: `${row.shot.title} · Bridge Start (-${secs}s)`.slice(0, 120),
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
    modelCode: chosen.code,
    endFrameAssetId: validEnd.id,
    recommendedVideoRecipe: {
      videoInputMode: "start_end_frame" as const,
      endReferenceId: validEnd.id,
      recommendedDurationSeconds: Math.max(10, Math.ceil(row.shot.durationMs / 1000)),
      audioMode: "diegetic_only" as const,
    },
  };
}

/**
 * 4-Up Keyframe Variant Picker:
 * - Budget Mode (all plans, 1x image credit): generates ONE 2x2 16:9 2K grid sheet of 4 framing/lighting/expression
 *   variants, auto-sliced at 0 credits into 4 selectable shot takes!
 * - Pro Mode (Starter/Creator/Studio, N x image credits): queues 2-4 parallel native full-res seeded jobs!
 */
export async function queueKeyframeVariants(
  db: Database,
  ownerId: string,
  shotId: string,
  input: {
    mode: "budget" | "pro";
    variantCount?: number;
    modelCode?: string;
    prompt?: string;
    referenceVersionIds?: string[];
    providerProcessingAccepted?: true;
  },
  idempotencyKey: string,
) {
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
      creativeConfig: universes.creativeConfig,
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

  const [enabledModels, effective] = await Promise.all([
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  if (input.mode === "pro" && effective.code === "explorer") {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }

  const creative = normalizeCreativeConfig(row.creativeConfig);
  const refs = input.referenceVersionIds?.length ? [...new Set(input.referenceVersionIds)] : [];
  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    refs.length,
    input.modelCode || creative.imageEngineLock.lockedModelCode || undefined,
    true,
  );

  const basePrompt = (input.prompt?.trim() || row.shot.visualPrompt || row.shot.action || row.shot.title).slice(0, 1450);

  if (input.mode === "budget") {
    const fullKey = buildScopedIdempotencyKey("kf-4up-budget", [shotId, chosen.code, idempotencyKey]);
    const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existing) {
      return {
        mode: "budget" as const,
        modelCode: existing.modelCode,
        queued: [{ variantIndex: 0, jobId: existing.jobId, status: existing.status, creditsReserved: existing.creditsReserved }],
        failed: [],
      };
    }

    const gridPrompt = [
      "16:9 2x2 four-panel keyframe exploration sheet with thin dark borders between equal panels, exploring 4 subtle cinematic variations of the EXACT same shot, character likeness, wardrobe, and set:",
      "Top-Left (Variant A): classic balanced framing & natural key light;",
      "Top-Right (Variant B): slightly tighter framing with stronger rim-light separation;",
      "Bottom-Left (Variant C): subtle 10-degree lower heroic angle with rich atmospheric depth;",
      "Bottom-Right (Variant D): expressive micro-beat timing with crisp focal clarity.",
      `Shot direction: ${basePrompt}`,
      "Zero text labels or watermarks inside any panel.",
    ].join(" ").slice(0, 1950);

    const quote = await createQuote(db, ownerId, {
      universeId: row.story.universeId,
      shotId,
      modelCode: chosen.code,
      kind: "image",
      referenceSelection: refs.length ? "manual" : "auto",
      referenceVersionIds: refs,
      providerProcessingAccepted: input.providerProcessingAccepted,
      parameters: {
        feature: "shot",
        storyId: row.story.id,
        sceneId: row.scene.id,
        aspectRatio: "16:9",
        prompt: gridPrompt,
        title: `${row.shot.title} · 4-Up Variants (2x2)`.slice(0, 120),
        sheetLayout: {
          cols: 2,
          rows: 2,
          panelCount: 4,
          panelLabels: ["Variant A", "Variant B", "Variant C", "Variant D"],
        },
      },
    });
    const job = await submitJob(
      db,
      ownerId,
      { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
      fullKey,
    );
    return {
      mode: "budget" as const,
      modelCode: chosen.code,
      queued: [{ variantIndex: 1, jobId: job.jobId, status: job.status, creditsReserved: job.creditsReserved }],
      failed: [],
    };
  }

  // Pro Mode: 2-4 parallel native full-res seeded jobs
  const requestedCount = Math.min(4, Math.max(2, Math.round(input.variantCount ?? 4)));
  const activeRows = await db
    .select({ active: count() })
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.ownerUserId, ownerId),
        inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
      ),
    );
  const budgetSlots = Math.max(1, effective.limits.jobs - Number(activeRows[0]?.active ?? 0));
  const actualCount = Math.min(requestedCount, budgetSlots);
  const batchId = `kf4up-${randomUUID().slice(0, 16)}`;
  const baseSeed = Math.floor(Math.random() * 1_000_000) + 1000;
  const variantNuances = [
    "classic balanced composition & natural key light",
    "slightly tighter framing with crisp rim-light separation",
    "subtle lower camera elevation with rich foreground depth",
    "expressive micro-beat timing & tactile atmospheric contrast",
  ];

  const queued: Array<{ variantIndex: number; jobId: string; status: string; creditsReserved: number; seed: number }> = [];
  const failed: Array<{ variantIndex: number; code: string }> = [];

  for (let i = 0; i < actualCount; i += 1) {
    const seed = baseSeed + i * 131;
    const fullKey = buildScopedIdempotencyKey("kf-4up-pro", [shotId, chosen.code, i, idempotencyKey]);
    try {
      const existing = await findExistingIdempotentJob(db, ownerId, fullKey);
      if (existing) {
        queued.push({
          variantIndex: i + 1,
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
        modelCode: chosen.code,
        kind: "image",
        referenceSelection: refs.length ? "manual" : "auto",
        referenceVersionIds: refs,
        providerProcessingAccepted: input.providerProcessingAccepted,
        parameters: {
          feature: "shot",
          storyId: row.story.id,
          sceneId: row.scene.id,
          aspectRatio: "16:9",
          seed,
          multiTakeBatchId: batchId,
          prompt: `${basePrompt}. Variation ${i + 1}: ${variantNuances[i % variantNuances.length]}.`.slice(0, 1950),
          title: `${row.shot.title} · Variant ${String.fromCharCode(65 + i)}`.slice(0, 120),
        },
      });
      const job = await submitJob(
        db,
        ownerId,
        { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
        fullKey,
      );
      queued.push({
        variantIndex: i + 1,
        jobId: job.jobId,
        status: job.status,
        creditsReserved: job.creditsReserved,
        seed,
      });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "GENERATION_FAILED";
      failed.push({ variantIndex: i + 1, code });
      if (code === "INSUFFICIENT_CREDITS" || code === "JOB_LIMIT_REACHED" || code === "PLAN_LIMIT_REACHED") {
        break;
      }
    }
  }

  return {
    mode: "pro" as const,
    batchId,
    modelCode: chosen.code,
    queued,
    failed,
  };
}
