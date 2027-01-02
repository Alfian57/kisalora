import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  referenceSlots,
  storedImages,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getModelRegistryEntry, resolveEffectiveDurationSeconds } from "@/modules/generation/model-registry";
import {
  DEFAULT_VIDEO_DRAFT_PRIORITY,
  resolveAvailableModel,
} from "@/modules/generation/provider-availability";
import { createQuote, listModels, submitJob, type PublicModelEntry } from "@/modules/generation/service";
import { buildLookbookSheetPrompt, computeSheetGrid } from "@/modules/generation/sheet-slicer";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";

/**
 * Walks stored_images.parentAssetId lineage (up to 8 hops) to detect multi-pass edit depth
 * and resolve the root depth=0 canonical Base Layer asset ("One-Pass Base-Layer Edit Rule").
 */
export async function inspectAssetEditLineage(
  db: Database | Transaction,
  assetId: string,
): Promise<{ editDepth: number; rootBaseAssetId: string }> {
  let currentId = assetId;
  let depth = 0;
  const visited = new Set<string>([assetId]);
  for (let hop = 0; hop < 8; hop += 1) {
    const [row] = await db
      .select({ parentAssetId: storedImages.parentAssetId, renderSource: storedImages.renderSource })
      .from(storedImages)
      .where(eq(storedImages.id, currentId))
      .limit(1);
    if (!row?.parentAssetId || visited.has(row.parentAssetId)) break;
    // Extracted slices/tail-frames inherit their sheet/video parent; iterative edits increment editDepth
    if (row.renderSource !== "extract") {
      depth += 1;
    }
    visited.add(row.parentAssetId);
    currentId = row.parentAssetId;
  }
  return { editDepth: depth, rootBaseAssetId: currentId };
}

export function buildScopedIdempotencyKey(prefix: string, parts: readonly (string | number)[]) {
  const digest = createHash("sha256").update(parts.map(String).join(":")).digest("hex").slice(0, 48);
  return `${prefix}:${digest}`;
}

export async function findExistingIdempotentJob(db: Database, ownerId: string, fullKey: string) {
  const [existing] = await db
    .select({
      jobId: generationJobs.id,
      status: generationJobs.status,
      creditsReserved: generationQuotes.credits,
      modelCode: generationQuotes.modelCode,
    })
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.idempotencyKey, fullKey)))
    .limit(1);
  return existing ?? null;
}

export type ReferenceSlot = (typeof referenceSlots)[number];

const slotReferencePriority: Record<ReferenceSlot, readonly ReferenceSlot[]> = {
  masterSheet: [],
  accessoriesSheet: ["masterSheet"],
  faceOnly: ["masterSheet"],
};

const slotTitleMap: Record<ReferenceSlot, string> = {
  masterSheet: "Master Turnaround Sheet",
  accessoriesSheet: "Accessories & Details Sheet",
  faceOnly: "Face-Only Portrait (Spoiler-Free)",
};

export function selectCharacterImageModel(
  availableModels: PublicModelEntry[],
  allowedModelCodes: ReadonlyArray<string> | undefined,
  referenceCount: number,
  preferredOverride?: string,
  preferSheet2k = false,
): PublicModelEntry {
  const allowedSet = new Set(allowedModelCodes ?? []);
  const eligible = availableModels.filter((m) => {
    if (m.kind !== "image") return false;
    if (!allowedSet.has(m.code)) return false;
    const minRefs = m.capabilities.minReferences ?? 0;
    return minRefs <= referenceCount;
  });
  const basePriority = preferSheet2k
    ? ["image-wan-standard", "image-reference", "image-qwen-text", "image-nexabot-muse2", "image-nano-banana-3", "image-draft", "image-wan-pro"]
    : referenceCount > 0
      ? ["image-wan-standard", "image-reference", "image-nexabot-muse2", "image-nano-banana-3", "image-qwen-text", "image-wan-pro", "image-draft"]
      : ["image-wan-standard", "image-draft", "image-qwen-text", "image-nexabot-muse2", "image-reference", "image-nano-banana-3", "image-wan-pro"];
  const priority = preferredOverride ? [preferredOverride, ...basePriority] : basePriority;
  for (const code of priority) {
    const match = eligible.find((m) => m.code === code);
    if (match) return match;
  }
  if (eligible[0]) return eligible[0];
  throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
}

function defaultCharacterFolder(projectLanguage: string) {
  return projectLanguage === "id" ? "Karakter AI" : "AI Characters";
}

export async function generateCharacterReferenceSlot(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    slot: ReferenceSlot;
    idempotencyKey: string;
    accessoryItems?: string[];
    notes?: string;
    modelCode?: string;
    sheetMode?: "headless_3panel" | "classic_turnaround";
    organicRealism?: boolean;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      projectLanguage: universes.projectLanguage,
      creativeConfig: universes.creativeConfig,
      characterId: characters.id,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      appearance: characterVersions.appearance,
      profile: characterVersions.profile,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, input.versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const creative = normalizeCreativeConfig(entry.creativeConfig);
  const resolvedSheetMode =
    input.sheetMode
    ?? (creative.filmmakingDefaults.headlessSheetDefault ? "headless_3panel" : "classic_turnaround");
  const resolvedRealism = input.organicRealism ?? creative.filmmakingDefaults.organicRealismDefault;

  const [existingSlots, enabledModels, effective] = await Promise.all([
    db
      .select({
        slot: characterReferenceSlots.slot,
        assetId: characterReferenceSlots.assetId,
        notes: characterReferenceSlots.notes,
      })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.versionId)),
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  const bySlot = new Map(existingSlots.map((row) => [row.slot, row.assetId]));
  const candidateIds: string[] = [];
  const pushCandidate = (assetId?: string | null) => {
    if (assetId && !candidateIds.includes(assetId)) candidateIds.push(assetId);
  };

  for (const preferredSlot of slotReferencePriority[input.slot]) {
    pushCandidate(bySlot.get(preferredSlot));
  }
  pushCandidate(entry.anchorImageId);
  // Master Style-Anchor Propagation: inherit Universe Master Style Anchor when creating a fresh character sheet
  if (candidateIds.length === 0 && creative.masterStyleAssetId) {
    pushCandidate(creative.masterStyleAssetId);
  }

  let approvedRefs: string[] = [];
  if (candidateIds.length > 0) {
    const validRows = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, candidateIds),
          eq(storedImages.universeId, entry.universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(validRows.map((row) => row.id));
    approvedRefs = candidateIds.filter((id) => validSet.has(id));
  }

  // One-Pass Base-Layer Edit Rule: resolve any stacked candidate reference back to its depth=0 base layer if approved
  if (approvedRefs.length > 0) {
    const lineage = await inspectAssetEditLineage(db, approvedRefs[0]!);
    if (lineage.editDepth >= 1 && lineage.rootBaseAssetId !== approvedRefs[0]) {
      const [validRoot] = await db
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.id, lineage.rootBaseAssetId),
            eq(storedImages.universeId, entry.universeId),
            eq(storedImages.assetType, "image"),
            isNotNull(storedImages.readyAt),
            isNotNull(storedImages.approvedAt),
            isNull(storedImages.archivedAt),
          ),
        )
        .limit(1);
      if (validRoot) approvedRefs[0] = validRoot.id;
    }
  }

  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    approvedRefs.length,
    input.modelCode,
    true,
  );
  const preferredModel = chosen.code;

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  // Token-efficient single-reference lock: consolidated sheets send at most 1 reference!
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, 1) : [];

  const mergedAccessoryItems = [
    ...new Set(
      [
        ...(input.accessoryItems ?? []),
        ...(entry.profile?.accessoryItems ?? []),
        ...(entry.profile?.accessories
          ? entry.profile.accessories
              .split(/[,;\n]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []),
      ].slice(0, 12),
    ),
  ];

  const existingSlotNotes = existingSlots.find((s) => s.slot === input.slot)?.notes?.trim() ?? "";
  const extraNotes = input.notes?.trim() || existingSlotNotes;
  let customPrompt: string | undefined;
  const effectiveTargetSlot =
    input.slot === "masterSheet" && resolvedSheetMode === "classic_turnaround"
      ? "masterSheetClassic"
      : input.slot;

  if (input.slot === "masterSheet") {
    customPrompt =
      resolvedSheetMode === "headless_3panel"
        ? [
            `16:9 3-Panel Headless-Body Character Sheet for ${entry.characterName} on a flat neutral #808080 gray studio backdrop.`,
            "Panel 1 (left): High-resolution Face Close-Up portrait with natural skin texture, subtle human asymmetry, and 2 expression insets.",
            "Panel 2 (center): Full-body Front View cropped cleanly BELOW THE NECK (HEADLESS, no face/head) showing outfit seams and silhouette.",
            "Panel 3 (right): Full-body Back View cropped cleanly BELOW THE NECK (HEADLESS, no head) showing back outfit and silhouette.",
            entry.appearance ? `Appearance: ${entry.appearance.slice(0, 320)}.` : "",
            entry.profile?.outfit ? `Core outfit: ${entry.profile.outfit.slice(0, 180)}.` : "",
            extraNotes ? `Notes: ${extraNotes.slice(0, 180)}.` : "",
            "Zero text labels, zero plastic/CGI sheen, even studio lighting.",
          ]
            .filter(Boolean)
            .join(" ")
            .slice(0, 1900)
        : [
            `16:9 all-in-one studio character turnaround sheet for ${entry.characterName}.`,
            "Show Front full-body, Back full-body, Left and Right side profile, 3/4 view, Face close-up with 4 core expressions, and Core Outfit all cleanly arranged in ONE single unified sheet on a neutral dark studio backdrop.",
            entry.appearance ? `Appearance: ${entry.appearance.slice(0, 320)}.` : "",
            entry.profile?.outfit ? `Core outfit: ${entry.profile.outfit.slice(0, 180)}.` : "",
            extraNotes ? `Notes: ${extraNotes.slice(0, 180)}.` : "",
            "Consistent face, proportions, hair, and costume across every angle; zero text labels or watermarks.",
          ]
            .filter(Boolean)
            .join(" ")
            .slice(0, 1900);
  } else if (input.slot === "faceOnly") {
    customPrompt = [
      `1:1 high-resolution Face-Only close-up portrait of ${entry.characterName} on a neutral #808080 gray studio backdrop.`,
      "Crop cleanly ABOVE THE NECKLINE / COLLAR so zero clothing, jewelry, pendant, satchel strap, or chest accessories appear in frame (spoiler-free facial identity lock).",
      entry.appearance ? `Facial features & hair: ${entry.appearance.slice(0, 300)}.` : "",
      extraNotes ? `Notes: ${extraNotes.slice(0, 180)}.` : "",
      "Natural skin pores, subtle human asymmetry, even soft studio lighting, zero text or watermarks.",
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 1900);
  } else if (input.slot === "accessoriesSheet") {
    const itemList = mergedAccessoryItems.length
      ? mergedAccessoryItems.map((item, idx) => `(${idx + 1}) ${item}`).join(", ")
      : "signature gear, jewelry, footwear, props, and fine costume details";
    customPrompt = [
      `16:9 consolidated character accessories & extra details flat-lay sheet for ${entry.characterName}.`,
      `Combine ALL of the following accessories and details into ONE organized studio callout photo: ${itemList}.`,
      entry.profile?.outfit ? `Matching costume palette: ${entry.profile.outfit.slice(0, 140)}.` : "",
      extraNotes ? `Extra detail notes: ${extraNotes.slice(0, 180)}.` : "",
      "Clean neutral #808080 studio surface, consistent material lighting, crisp isolated items arranged neatly in one frame, no text watermarks.",
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 1900);
  }

  const fullKey = buildScopedIdempotencyKey("charslot", [input.versionId, input.slot, input.idempotencyKey]);
  const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existingJob) {
    return {
      jobId: existingJob.jobId,
      status: existingJob.status,
      creditsReserved: existingJob.creditsReserved,
      modelCode: existingJob.modelCode,
      slot: input.slot,
      sheetMode: resolvedSheetMode,
      referenceCount: referenceVersionIds.length,
    };
  }

  const quote = await createQuote(db, ownerId, {
    universeId: entry.universeId,
    modelCode: preferredModel,
    kind: "image",
    referenceSelection: "manual",
    providerProcessingAccepted: input.providerProcessingAccepted,
    referenceVersionIds,
    parameters: {
      feature: "character",
      characterVersionId: input.versionId,
      targetSlot: effectiveTargetSlot,
      ...(input.slot === "masterSheet" ? { sheetMode: resolvedSheetMode } : {}),
      organicRealism: resolvedRealism,
      ...(customPrompt ? { prompt: customPrompt } : {}),
      ...(mergedAccessoryItems.length && input.slot === "accessoriesSheet"
        ? { accessoryItems: mergedAccessoryItems }
        : {}),
      aspectRatio: input.slot === "faceOnly" ? "1:1" : "16:9",
      title: `${entry.characterName} · ${slotTitleMap[input.slot]}`.slice(0, 120),
      folder: defaultCharacterFolder(entry.projectLanguage),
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
    modelCode: preferredModel,
    slot: input.slot,
    sheetMode: resolvedSheetMode,
    referenceCount: referenceVersionIds.length,
  };
}

const lookKindDirective: Record<string, string> = {
  wardrobe: "Full-body character costume & wardrobe turnaround showcasing outfit design, fabric texture, and accessories",
  expression: "Close-up character portrait focusing on facial expression, eyes, emotion, and micro-details",
  pose: "Dynamic full-body character action pose showcasing silhouette, motion, and signature stance",
  hairstyle: "Character portrait highlighting hairstyle, hair texture, silhouette, and framing details",
  makeup: "Close-up character portrait highlighting makeup, skin details, lighting, and facial styling",
  ageStage: "Character portrait showing this life stage with age-consistent features, posture, and attire",
  casual: "Natural full-body character reference in everyday casual attire and relaxed posture",
  formal: "Full-body character reference in formal attire with refined tailoring and composed stance",
  alternate: "Alternate character visual reference showcasing distinct styling while preserving core identity",
};

function resolveLookDirective(kind: string): string {
  const trimmed = kind.trim();
  return lookKindDirective[trimmed]
    ?? `Character visual reference (${trimmed || "custom look"}) showcasing styling, expression, and clear design continuity`;
}

export async function generateCharacterCustomLook(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    lookIndex: number;
    idempotencyKey: string;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      projectLanguage: universes.projectLanguage,
      characterId: characters.id,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      profile: characterVersions.profile,
      appearance: characterVersions.appearance,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, input.versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const gallery = entry.profile?.gallery ?? [];
  const targetLook = gallery[input.lookIndex];
  if (!targetLook) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [existingSlots, enabledModels, effective] = await Promise.all([
    db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.versionId)),
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  const bySlot = new Map(existingSlots.map((row) => [row.slot, row.assetId]));
  const candidateIds: string[] = [];
  const pushCandidate = (assetId?: string | null) => {
    if (assetId && !candidateIds.includes(assetId)) candidateIds.push(assetId);
  };
  for (const userRefId of targetLook.referenceImageIds ?? []) {
    pushCandidate(userRefId);
  }
  if (targetLook.imageId) pushCandidate(targetLook.imageId);
  pushCandidate(bySlot.get("masterSheet"));
  pushCandidate(bySlot.get("accessoriesSheet"));
  pushCandidate(entry.anchorImageId);

  let approvedRefs: string[] = [];
  if (candidateIds.length > 0) {
    const validRows = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, candidateIds),
          eq(storedImages.universeId, entry.universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(validRows.map((row) => row.id));
    approvedRefs = candidateIds.filter((id) => validSet.has(id));
  }

  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    approvedRefs.length,
  );
  const preferredModel = chosen.code;

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, 4)) : [];

  const promptParts = [
    `${resolveLookDirective(targetLook.kind)} for ${entry.characterName}: ${targetLook.name}.`,
    targetLook.notes ? `Specific visual direction: ${targetLook.notes}.` : "",
    entry.appearance ? `Base character continuity: ${entry.appearance}.` : "",
    "Consistent character identity, face, hair, and proportions; clean consistent studio lighting.",
  ].filter(Boolean);

  const fullKey = buildScopedIdempotencyKey("charlook", [input.versionId, input.lookIndex, input.idempotencyKey]);
  const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
  if (existingJob) {
    return {
      jobId: existingJob.jobId,
      status: existingJob.status,
      creditsReserved: existingJob.creditsReserved,
      modelCode: existingJob.modelCode,
      lookIndex: input.lookIndex,
      referenceCount: referenceVersionIds.length,
    };
  }

  const quote = await createQuote(db, ownerId, {
    universeId: entry.universeId,
    modelCode: preferredModel,
    kind: "image",
    providerProcessingAccepted: input.providerProcessingAccepted,
    referenceVersionIds,
    parameters: {
      feature: "character",
      characterVersionId: input.versionId,
      customLookIndex: input.lookIndex,
      prompt: promptParts.join(" ").slice(0, 1950),
      aspectRatio: "3:4",
      title: `${entry.characterName} · ${targetLook.name}`.slice(0, 120),
      folder: defaultCharacterFolder(entry.projectLanguage),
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
    modelCode: preferredModel,
    lookIndex: input.lookIndex,
    referenceCount: referenceVersionIds.length,
  };
}

/**
 * Generates ONE 16:9 2K Character Lookbook Sheet covering 2-4 Alternate Looks in a single
 * image call, then auto-slices each look at 0 credits via Sharp into profile.gallery[i].imageId.
 */
export async function generateCharacterLookbookSheet(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    lookIndices?: number[];
    modelCode?: string;
    quoteOnly?: boolean;
    idempotencyKey?: string;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      projectLanguage: universes.projectLanguage,
      characterId: characters.id,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      profile: characterVersions.profile,
      appearance: characterVersions.appearance,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, input.versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const gallery = entry.profile?.gallery ?? [];
  const targetIndices = (
    input.lookIndices?.length
      ? input.lookIndices.filter((idx) => idx >= 0 && idx < gallery.length)
      : gallery
          .map((item, idx) => ({ item, idx }))
          .filter(({ item }) => !item.imageId)
          .map(({ idx }) => idx)
  ).slice(0, 4);

  if (targetIndices.length === 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const [existingSlots, enabledModels, effective] = await Promise.all([
    db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.versionId)),
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  const bySlot = new Map(existingSlots.map((row) => [row.slot, row.assetId]));
  const primaryCandidate =
    bySlot.get("masterSheet") ?? entry.anchorImageId ?? existingSlots[0]?.assetId;

  let approvedRefs: string[] = [];
  if (primaryCandidate) {
    const [valid] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, primaryCandidate),
          eq(storedImages.universeId, entry.universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (valid) approvedRefs = [valid.id];
  }

  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    approvedRefs.length,
    input.modelCode,
    true,
  );
  const maxRefs = chosen.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, 1) : [];

  const grid = computeSheetGrid(targetIndices.length);
  const prompt = buildLookbookSheetPrompt({
    characterName: entry.characterName,
    appearance: entry.appearance,
    cols: grid.cols,
    rows: grid.rows,
    looks: targetIndices.map((idx) => ({
      index: idx,
      name: gallery[idx].name,
      kind: gallery[idx].kind,
      notes: gallery[idx].notes,
    })),
  });

  if (!input.quoteOnly && input.idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("charlookbook", [
      input.versionId,
      targetIndices.join(","),
      input.idempotencyKey,
    ]);
    const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingJob) {
      return {
        jobId: existingJob.jobId,
        status: existingJob.status,
        creditsReserved: existingJob.creditsReserved,
        modelCode: existingJob.modelCode,
        grid,
        lookIndices: targetIndices,
        referenceCount: referenceVersionIds.length,
      };
    }
  }

  const quote = await createQuote(db, ownerId, {
    universeId: entry.universeId,
    modelCode: chosen.code,
    kind: "image",
    referenceSelection: "manual",
    referenceVersionIds,
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "character",
      characterVersionId: input.versionId,
      targetSlot: "lookbookSheet",
      aspectRatio: "16:9",
      prompt,
      title: `${entry.characterName} · Lookbook Sheet (${targetIndices.length} looks)`.slice(0, 120),
      folder: defaultCharacterFolder(entry.projectLanguage),
      sheetLayout: {
        cols: grid.cols,
        rows: grid.rows,
        lookIndices: targetIndices,
      },
    },
  });

  if (input.quoteOnly) {
    return {
      quote,
      modelCode: chosen.code,
      grid,
      lookIndices: targetIndices,
      referenceCount: referenceVersionIds.length,
    };
  }

  const fullKey = buildScopedIdempotencyKey("charlookbook", [
    input.versionId,
    targetIndices.join(","),
    input.idempotencyKey ?? quote.quoteId,
  ]);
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
    grid,
    lookIndices: targetIndices,
    referenceCount: referenceVersionIds.length,
  };
}

/**
 * Character as a Video ("Video ID"): generates a 2-panel neutral-gray reference clip
 * (Panel 1: close-up talking with natural expressions; Panel 2: full-body rotation + gesture)
 * usable directly via HappyWan's native multi-reference video slot.
 */
export async function generateCharacterVideoId(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    spokenLine?: string;
    durationSeconds?: number;
    modelCode?: string;
    quoteOnly?: boolean;
    idempotencyKey?: string;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
      projectLanguage: universes.projectLanguage,
      characterName: characters.name,
      anchorImageId: characterVersions.imageId,
      appearance: characterVersions.appearance,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characterVersions.id, input.versionId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const existingSlots = await db
    .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
    .from(characterReferenceSlots)
    .where(eq(characterReferenceSlots.versionId, input.versionId));
  const bySlot = new Map(existingSlots.map((s) => [s.slot, s.assetId]));
  const startCandidate = bySlot.get("masterSheet") ?? entry.anchorImageId;
  if (!startCandidate) {
    throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }
  const [validRef] = await db
    .select({ id: storedImages.id })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, startCandidate),
        eq(storedImages.universeId, entry.universeId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNotNull(storedImages.approvedAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!validRef) {
    throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
  }

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  let modelCode = input.modelCode?.trim() || "";
  let chosenCapabilities = modelCode ? getModelRegistryEntry(modelCode)?.capabilities : undefined;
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
    chosenCapabilities = resolved.capabilities;
  }
  const requestedDuration = Math.min(6, Math.max(2, input.durationSeconds ?? 4));
  const durationSeconds = chosenCapabilities
    ? resolveEffectiveDurationSeconds(chosenCapabilities, requestedDuration)
    : requestedDuration;
  const prompt = [
    `2-panel split-screen Character Video ID clip for ${entry.characterName} on a clean neutral #808080 gray studio backdrop.`,
    `Left panel: high-resolution close-up of ${entry.characterName} speaking naturally${input.spokenLine ? ` ("${input.spokenLine.slice(0, 120)}")` : ""} with authentic micro-expressions.`,
    "Right panel: full-body view smoothly turning 180 degrees showing signature stance, posture, and natural cloth sway without speaking.",
    entry.appearance ? `Appearance lock: ${entry.appearance.slice(0, 220)}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1800);

  const fullKey = !input.quoteOnly && input.idempotencyKey
    ? buildScopedIdempotencyKey("charvidid", [
        input.versionId,
        modelCode,
        input.idempotencyKey,
      ])
    : null;
  if (fullKey) {
    const existingBeforeQuote = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingBeforeQuote) {
      return {
        jobId: existingBeforeQuote.jobId,
        status: existingBeforeQuote.status,
        creditsReserved: existingBeforeQuote.creditsReserved,
        modelCode: existingBeforeQuote.modelCode,
      };
    }
  }

  const quote = await createQuote(db, ownerId, {
    universeId: entry.universeId,
    modelCode,
    kind: "video",
    referenceSelection: "manual",
    referenceVersionIds: [validRef.id],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "character",
      characterVersionId: input.versionId,
      targetSlot: "characterVideoId",
      durationSeconds,
      aspectRatio: "16:9",
      generateAudio: false,
      prompt,
      title: `${entry.characterName} · Video ID Reference`.slice(0, 120),
      folder: defaultCharacterFolder(entry.projectLanguage),
    },
  });

  if (input.quoteOnly) {
    return { quote, modelCode, referenceAssetId: validRef.id };
  }

  const resolvedKey = fullKey ?? buildScopedIdempotencyKey("charvidid", [
    input.versionId,
    modelCode,
    quote.quoteId,
  ]);
  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map((w) => w.id) },
    resolvedKey,
  );
  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode,
  };
}
