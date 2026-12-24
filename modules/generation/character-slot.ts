import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  generationModelCatalog,
  referenceSlots,
  storedImages,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { createQuote, submitJob } from "@/modules/generation/service";
import { universeAccessCondition } from "@/modules/universe/service";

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

export async function generateCharacterReferenceSlot(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    slot: ReferenceSlot;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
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
        universeAccessCondition(ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [existingSlots, enabledImageModels] = await Promise.all([
    db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.versionId)),
    db
      .select({ code: generationModelCatalog.code })
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.kind, "image"),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .orderBy(asc(generationModelCatalog.sortOrder)),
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
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(validRows.map((row) => row.id));
    approvedRefs = candidateIds.filter((id) => validSet.has(id));
  }

  const enabledCodes = new Set(enabledImageModels.map((m) => m.code));
  const preferredModel =
    approvedRefs.length > 0 && enabledCodes.has("image-reference")
      ? "image-reference"
      : enabledCodes.has("image-draft")
        ? "image-draft"
        : enabledImageModels[0]?.code;

  if (!preferredModel) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, 4)) : [];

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
      folder: "Karakter AI",
    },
  });

  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
    `charslot:${input.versionId}:${input.slot}:${randomUUID()}`,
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

const lookKindDirective: Record<"wardrobe" | "expression" | "pose", string> = {
  wardrobe: "Full-body character costume & wardrobe turnaround showcasing outfit design, fabric texture, and accessories",
  expression: "Close-up character portrait focusing on facial expression, eyes, emotion, and micro-details",
  pose: "Dynamic full-body character action pose showcasing silhouette, motion, and signature stance",
};

export async function generateCharacterCustomLook(
  db: Database,
  ownerId: string,
  input: {
    versionId: string;
    lookIndex: number;
    providerProcessingAccepted?: true;
  },
) {
  const [entry] = await db
    .select({
      universeId: characters.universeId,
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
        universeAccessCondition(ownerId),
        isNull(universes.deletedAt),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const gallery = entry.profile?.gallery ?? [];
  const targetLook = gallery[input.lookIndex];
  if (!targetLook) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [existingSlots, enabledImageModels] = await Promise.all([
    db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.versionId)),
    db
      .select({ code: generationModelCatalog.code })
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.kind, "image"),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .orderBy(asc(generationModelCatalog.sortOrder)),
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
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(validRows.map((row) => row.id));
    approvedRefs = candidateIds.filter((id) => validSet.has(id));
  }

  const enabledCodes = new Set(enabledImageModels.map((m) => m.code));
  const preferredModel =
    approvedRefs.length > 0 && enabledCodes.has("image-reference")
      ? "image-reference"
      : enabledCodes.has("image-draft")
        ? "image-draft"
        : enabledImageModels[0]?.code;

  if (!preferredModel) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }

  const registry = getModelRegistryEntry(preferredModel);
  const maxRefs = registry?.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, 4)) : [];

  const promptParts = [
    `${lookKindDirective[targetLook.kind]} for ${entry.characterName}: ${targetLook.name}.`,
    targetLook.notes ? `Specific visual direction: ${targetLook.notes}.` : "",
    entry.appearance ? `Base character continuity: ${entry.appearance}.` : "",
    "Consistent character identity, face, hair, and proportions; studio concept art sheet lighting.",
  ].filter(Boolean);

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
      folder: "Karakter AI",
    },
  });

  const job = await submitJob(
    db,
    ownerId,
    { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
    `charlook:${input.versionId}:${input.lookIndex}:${randomUUID()}`,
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
