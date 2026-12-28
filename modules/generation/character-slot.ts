import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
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
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { createQuote, listModels, submitJob, type PublicModelEntry } from "@/modules/generation/service";
import { buildLookbookSheetPrompt, computeSheetGrid } from "@/modules/generation/sheet-slicer";
import { readEffectivePlan } from "@/modules/plans/entitlements";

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
  masterSheet: ["front", "threeQuarter", "faceDetail"],
  accessoriesSheet: ["masterSheet", "front", "outfitDetail"],
  front: ["masterSheet", "threeQuarter", "faceDetail", "bodyDetail", "sideLeft"],
  back: ["masterSheet", "front", "sideLeft", "sideRight", "outfitDetail"],
  sideLeft: ["masterSheet", "front", "threeQuarter", "faceDetail", "back"],
  sideRight: ["masterSheet", "front", "sideLeft", "threeQuarter", "faceDetail"],
  threeQuarter: ["masterSheet", "front", "faceDetail", "bodyDetail", "sideLeft"],
  faceDetail: ["masterSheet", "front", "threeQuarter", "bodyDetail", "expression"],
  bodyDetail: ["masterSheet", "front", "outfitDetail", "threeQuarter", "sideLeft"],
  outfitDetail: ["masterSheet", "front", "bodyDetail", "back", "threeQuarter"],
  expression: ["masterSheet", "faceDetail", "front", "threeQuarter", "bodyDetail"],
  pose: ["masterSheet", "front", "outfitDetail", "threeQuarter", "sideLeft"],
};

const slotTitleMap: Record<ReferenceSlot, string> = {
  masterSheet: "Master Turnaround Sheet",
  accessoriesSheet: "Accessories & Details Sheet",
  front: "Front View",
  back: "Back View",
  sideLeft: "Left Side",
  sideRight: "Right Side",
  threeQuarter: "3/4 Angle",
  faceDetail: "Face Details",
  bodyDetail: "Body Details",
  outfitDetail: "Outfit & Props",
  expression: "Expressions",
  pose: "Action Pose",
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
    ? ["image-seedream-lite", "image-flash-pro", "image-reference", "image-draft", "image-gpt-mini"]
    : referenceCount > 0
      ? ["image-seedream-lite", "image-reference", "image-gpt-mini", "image-draft"]
      : ["image-seedream-lite", "image-draft", "image-gpt-mini", "image-reference"];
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
    db.transaction((tx) => readEffectivePlan(tx, ownerId, new Date(), entry.universeId)),
  ]);

  const bySlot = new Map(existingSlots.map((row) => [row.slot, row.assetId]));
  const isConsolidatedSheet = input.slot === "masterSheet" || input.slot === "accessoriesSheet";
  const candidateIds: string[] = [];
  const pushCandidate = (assetId?: string | null) => {
    if (assetId && !candidateIds.includes(assetId)) candidateIds.push(assetId);
  };

  for (const preferredSlot of slotReferencePriority[input.slot]) {
    pushCandidate(bySlot.get(preferredSlot));
  }
  pushCandidate(entry.anchorImageId);
  if (!isConsolidatedSheet) {
    for (const row of existingSlots) {
      if (row.slot !== input.slot) pushCandidate(row.assetId);
    }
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

  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    approvedRefs.length,
    input.modelCode,
    isConsolidatedSheet,
  );
  const preferredModel = chosen.code;

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  // Token-efficient single-reference lock: consolidated sheets send at most 1 reference!
  const refLimit = isConsolidatedSheet ? 1 : Math.min(maxRefs, 3);
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, refLimit)) : [];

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
  if (input.slot === "masterSheet") {
    customPrompt = [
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
  } else if (input.slot === "accessoriesSheet") {
    const itemList = mergedAccessoryItems.length
      ? mergedAccessoryItems.map((item, idx) => `(${idx + 1}) ${item}`).join(", ")
      : "signature gear, jewelry, footwear, props, and fine costume details";
    customPrompt = [
      `16:9 consolidated character accessories & extra details flat-lay sheet for ${entry.characterName}.`,
      `Combine ALL of the following accessories and details into ONE organized studio callout photo: ${itemList}.`,
      entry.profile?.outfit ? `Matching costume palette: ${entry.profile.outfit.slice(0, 140)}.` : "",
      extraNotes ? `Extra detail notes: ${extraNotes.slice(0, 180)}.` : "",
      "Clean neutral dark studio surface, consistent material lighting, crisp isolated items arranged neatly in one frame, no text watermarks.",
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
      targetSlot: input.slot,
      ...(customPrompt ? { prompt: customPrompt } : {}),
      ...(mergedAccessoryItems.length && input.slot === "accessoriesSheet"
        ? { accessoryItems: mergedAccessoryItems }
        : {}),
      aspectRatio: isConsolidatedSheet ? "16:9" : "3:4",
      title: `${entry.characterName} · ${slotTitleMap[input.slot]}`.slice(0, 120),
      folder: defaultCharacterFolder(entry.projectLanguage),
    },
  });

  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
    fullKey,
  );

  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode: preferredModel,
    slot: input.slot,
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
    db.transaction((tx) => readEffectivePlan(tx, ownerId, new Date(), entry.universeId)),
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
  for (const preferred of ["masterSheet", "front", "threeQuarter", "faceDetail", "outfitDetail"] as const) {
    pushCandidate(bySlot.get(preferred));
  }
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
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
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
    db.transaction((tx) => readEffectivePlan(tx, ownerId, new Date(), entry.universeId)),
  ]);

  const bySlot = new Map(existingSlots.map((row) => [row.slot, row.assetId]));
  const primaryCandidate =
    bySlot.get("masterSheet") ?? bySlot.get("front") ?? entry.anchorImageId ?? existingSlots[0]?.assetId;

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
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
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
