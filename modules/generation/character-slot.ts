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
  front: ["threeQuarter", "faceDetail", "bodyDetail", "sideLeft"],
  back: ["front", "sideLeft", "sideRight", "outfitDetail"],
  sideLeft: ["front", "threeQuarter", "faceDetail", "back"],
  sideRight: ["front", "sideLeft", "threeQuarter", "faceDetail"],
  threeQuarter: ["front", "faceDetail", "bodyDetail", "sideLeft"],
  faceDetail: ["front", "threeQuarter", "bodyDetail", "expression"],
  bodyDetail: ["front", "outfitDetail", "threeQuarter", "sideLeft"],
  outfitDetail: ["front", "bodyDetail", "back", "threeQuarter"],
  expression: ["faceDetail", "front", "threeQuarter", "bodyDetail"],
  pose: ["front", "outfitDetail", "threeQuarter", "sideLeft"],
};

const slotTitleMap: Record<ReferenceSlot, string> = {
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
): PublicModelEntry {
  const allowedSet = new Set(allowedModelCodes ?? []);
  const eligible = availableModels.filter((m) => {
    if (m.kind !== "image") return false;
    if (!allowedSet.has(m.code)) return false;
    const minRefs = m.capabilities.minReferences ?? 0;
    return minRefs <= referenceCount;
  });
  const priority = preferredOverride
    ? [preferredOverride, "image-reference", "image-gpt-mini", "image-draft"]
    : referenceCount > 0
      ? ["image-reference", "image-gpt-mini", "image-draft"]
      : ["image-draft", "image-gpt-mini", "image-reference"];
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

  for (const preferredSlot of slotReferencePriority[input.slot]) {
    pushCandidate(bySlot.get(preferredSlot));
  }
  pushCandidate(entry.anchorImageId);
  for (const row of existingSlots) {
    if (row.slot !== input.slot) pushCandidate(row.assetId);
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
  );
  const preferredModel = chosen.code;

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, 4)) : [];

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
    providerProcessingAccepted: input.providerProcessingAccepted,
    referenceVersionIds,
    parameters: {
      feature: "character",
      characterVersionId: input.versionId,
      targetSlot: input.slot,
      aspectRatio: "3:4",
      title: `${entry.characterName} · ${slotTitleMap[input.slot]}`,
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
  for (const preferred of ["front", "threeQuarter", "faceDetail", "outfitDetail"] as const) {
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
