import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { getDatabase } from "@/db/client";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  dialogueLines,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
  voiceProfiles,
  voiceProfileVersions,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { editUniverseContent } from "@/modules/universe/service";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { castIds } from "@/modules/story/production";
import {
  buildScopedIdempotencyKey,
  findExistingIdempotentJob,
  selectCharacterImageModel,
} from "./character-slot";
import { resolveEffectiveDurationSeconds } from "./model-registry";
import {
  DEFAULT_VIDEO_DRAFT_PRIORITY,
  resolveAvailableModel,
} from "./provider-availability";
import { resolveElevenLabsVoiceId } from "./providers/elevenlabs";
import { createQuote, listModels, submitJob } from "./service";
import {
  buildPropsSheetPrompt,
  buildStoryboardSheetPrompt,
  computeSheetGrid,
} from "./sheet-slicer";

/**
 * Tier 1B — 1-Image Scene Storyboard Contact Sheet (5-20 credits total for 2-6 shots).
 * Generates ONE 16:9 2K multi-panel sheet and slices panels at 0 credits into shot.production.previewPictureId.
 */
export async function quoteAndQueueScenePreviewSheet(
  db: Database,
  ownerId: string,
  sceneId: string,
  input: {
    modelCode?: string;
    shotIds?: string[];
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const [sceneRow] = await db
    .select({
      sceneId: scenes.id,
      sceneTitle: scenes.title,
      sceneGoal: scenes.summary,
      storyId: scenes.storyId,
      locationVersionId: scenes.locationVersionId,
      universeId: universes.id,
      projectLanguage: universes.projectLanguage,
    })
    .from(scenes)
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(scenes.id, sceneId),
        eq(universes.ownerUserId, ownerId),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!sceneRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const sceneShots = await db
    .select({
      id: shots.id,
      title: shots.title,
      action: shots.action,
      position: shots.position,
      characterVersionId: shots.characterVersionId,
      production: shots.production,
    })
    .from(shots)
    .where(and(eq(shots.sceneId, sceneId), isNull(shots.deletedAt)))
    .orderBy(asc(shots.position));

  const filtered = input.shotIds?.length
    ? sceneShots.filter((s) => input.shotIds!.includes(s.id))
    : sceneShots;
  const targetShots = filtered.slice(0, 6);
  if (targetShots.length === 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const grid = computeSheetGrid(targetShots.length);

  // Gather token-efficient cast + location context (max 1 masterSheet per cast member + 1 location)
  const castVersionIds = [...new Set(targetShots.flatMap((shot) => castIds(shot)))].slice(0, 4);
  const [castRows, slotRows, locationRows, enabledModels, effective] = await Promise.all([
    castVersionIds.length
      ? db
          .select({
            versionId: characterVersions.id,
            name: characters.name,
            anchorImageId: characterVersions.imageId,
          })
          .from(characterVersions)
          .innerJoin(characters, eq(characters.id, characterVersions.characterId))
          .where(inArray(characterVersions.id, castVersionIds))
      : Promise.resolve([]),
    castVersionIds.length
      ? db
          .select({
            versionId: characterReferenceSlots.versionId,
            slot: characterReferenceSlots.slot,
            assetId: characterReferenceSlots.assetId,
          })
          .from(characterReferenceSlots)
          .where(inArray(characterReferenceSlots.versionId, castVersionIds))
      : Promise.resolve([]),
    sceneRow.locationVersionId
      ? db
          .select({
            name: locations.name,
            description: locationVersions.description,
            imageId: locationVersions.imageId,
          })
          .from(locationVersions)
          .innerJoin(locations, eq(locations.id, locationVersions.locationId))
          .where(eq(locationVersions.id, sceneRow.locationVersionId))
          .limit(1)
      : Promise.resolve([]),
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);

  const charNameByVersion = new Map(castRows.map((c) => [c.versionId, c.name]));
  const slotsByVersion = new Map<string, Array<{ slot: string; assetId: string }>>();
  for (const row of slotRows) {
    const list = slotsByVersion.get(row.versionId) ?? [];
    list.push({ slot: row.slot, assetId: row.assetId });
    slotsByVersion.set(row.versionId, list);
  }

  const candidateRefIds: string[] = [];
  const pushRef = (id?: string | null) => {
    if (id && !candidateRefIds.includes(id)) candidateRefIds.push(id);
  };
  for (const c of castRows.slice(0, 3)) {
    const cSlots = slotsByVersion.get(c.versionId) ?? [];
    const master = cSlots.find((s) => s.slot === "masterSheet")?.assetId;
    const front = cSlots.find((s) => s.slot === "front")?.assetId;
    pushRef(master ?? front ?? c.anchorImageId ?? cSlots[0]?.assetId);
  }
  const locationInfo = locationRows[0] ?? null;
  if (locationInfo?.imageId) pushRef(locationInfo.imageId);

  let approvedRefs: string[] = [];
  if (candidateRefIds.length > 0) {
    const valid = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, candidateRefIds),
          eq(storedImages.universeId, sceneRow.universeId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(valid.map((v) => v.id));
    approvedRefs = candidateRefIds.filter((id) => validSet.has(id));
  }

  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    approvedRefs.length,
    input.modelCode,
    true,
  );
  const maxRefs = chosen.capabilities.maxReferences ?? 0;
  const referenceVersionIds = maxRefs > 0 ? approvedRefs.slice(0, Math.min(maxRefs, 4)) : [];

  const prompt = buildStoryboardSheetPrompt({
    sceneTitle: sceneRow.sceneTitle,
    sceneGoal: sceneRow.sceneGoal,
    locationName: locationInfo?.name,
    locationNotes: locationInfo?.description,
    cols: grid.cols,
    rows: grid.rows,
    shots: targetShots.map((shot, idx) => ({
      index: idx,
      title: shot.title,
      action: shot.action,
      framing: shot.production?.framing,
      cameraAngle: shot.production?.cameraAngle,
      cameraMovement: shot.production?.cameraMovement ?? shot.production?.movement,
      characterNames: castIds(shot)
        .map((id) => charNameByVersion.get(id))
        .filter((name): name is string => Boolean(name)),
    })),
  });

  const targetShotIds = targetShots.map((s) => s.id);
  const folder = sceneRow.projectLanguage === "id" ? "Preview Animatik" : "Animatic Previews";

  if (!input.quoteOnly && idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("scenesheet", [
      sceneId,
      targetShotIds.join(","),
      idempotencyKey,
    ]);
    const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingJob) {
      return {
        jobId: existingJob.jobId,
        status: existingJob.status,
        creditsReserved: existingJob.creditsReserved,
        modelCode: existingJob.modelCode,
        grid,
        shotIds: targetShotIds,
        referenceCount: referenceVersionIds.length,
      };
    }
  }

  const quote = await createQuote(db, ownerId, {
    universeId: sceneRow.universeId,
    modelCode: chosen.code,
    kind: "image",
    referenceSelection: "manual",
    referenceVersionIds,
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "scene",
      storyId: sceneRow.storyId,
      sceneId,
      aspectRatio: "16:9",
      prompt,
      title: `${sceneRow.sceneTitle} · Storyboard Sheet (${grid.cols}x${grid.rows})`.slice(0, 120),
      folder,
      previewMode: "animatic_sheet",
      sheetLayout: {
        cols: grid.cols,
        rows: grid.rows,
        shotIds: targetShotIds,
      },
    },
  });

  if (input.quoteOnly) {
    return {
      quote,
      modelCode: chosen.code,
      grid,
      shotIds: targetShotIds,
      referenceCount: referenceVersionIds.length,
    };
  }

  const fullKey = buildScopedIdempotencyKey("scenesheet", [
    sceneId,
    targetShotIds.join(","),
    idempotencyKey ?? quote.quoteId,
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
    shotIds: targetShotIds,
    referenceCount: referenceVersionIds.length,
  };
}

/**
 * Tier 2 — Low-Cost Draft AI Motion Video (video-preview-4s: Veo 3.1 Lite 720p 4s silent = 29 cr).
 * Populates shot.production.previewVideoId without replacing production videoId.
 */
export async function quoteAndQueueShotDraftMotion(
  db: Database,
  ownerId: string,
  shotId: string,
  input: {
    durationSeconds?: number;
    prompt?: string;
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const [row] = await db
    .select({
      shotId: shots.id,
      shotTitle: shots.title,
      shotAction: shots.action,
      production: shots.production,
      sceneId: scenes.id,
      storyId: scenes.storyId,
      universeId: universes.id,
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

  const candidateFrames = [row.production?.pictureId, row.production?.previewPictureId].filter(
    (id): id is string => Boolean(id),
  );
  let startFrameId: string | null = null;
  if (candidateFrames.length > 0) {
    const [approvedFrame] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, candidateFrames),
          eq(storedImages.universeId, row.universeId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    startFrameId = approvedFrame?.id ?? null;
  }

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  const chosenVideo = await resolveAvailableModel(db, {
    kind: "video",
    preferredCodes: DEFAULT_VIDEO_DRAFT_PRIORITY,
    allowedModelCodes: effective.limits.allowedModelCodes,
    excludeHidden: true,
    predicate: (m) => m.code !== "video-lipsync" && !m.capabilities.requiresVideoInput,
  });
  if (!chosenVideo) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const requestedDuration = Math.min(6, Math.max(2, Math.round(input.durationSeconds ?? 4)));
  const durationSeconds = resolveEffectiveDurationSeconds(chosenVideo.capabilities, requestedDuration);
  const maxRefs = chosenVideo.capabilities.maxReferences ?? 0;
  const effectiveRefs = startFrameId && maxRefs > 0 ? [startFrameId] : [];
  const camHints = [
    row.production?.cameraAngle,
    row.production?.cameraMovement ?? row.production?.movement,
    row.production?.framing,
  ].filter(Boolean);
  const prompt = [
    input.prompt?.trim() || row.shotAction || row.shotTitle,
    camHints.length ? `Camera: ${camHints.join(", ")}.` : "",
    "Draft animation motion preview, smooth staging and clear silhouette timing.",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1400);

  if (!input.quoteOnly && idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("shotdraft", [shotId, durationSeconds, idempotencyKey]);
    const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingJob) {
      return {
        jobId: existingJob.jobId,
        status: existingJob.status,
        creditsReserved: existingJob.creditsReserved,
        modelCode: existingJob.modelCode,
        shotId,
        startFrameId,
      };
    }
  }

  const folder = row.projectLanguage === "id" ? "Preview Animatik" : "Animatic Previews";
  const quote = await createQuote(db, ownerId, {
    universeId: row.universeId,
    shotId,
    modelCode: chosenVideo.code,
    kind: "video",
    referenceSelection: "manual",
    referenceVersionIds: effectiveRefs,
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "shot",
      storyId: row.storyId,
      sceneId: row.sceneId,
      durationSeconds,
      aspectRatio: "16:9",
      generateAudio: false,
      previewMode: "draft_motion",
      prompt,
      title: `${row.shotTitle} · Draft Motion Preview`.slice(0, 120),
      folder,
    },
  });

  if (input.quoteOnly) {
    return {
      quote,
      modelCode: chosenVideo.code,
      modelDisplayName: chosenVideo.displayName,
      shotId,
      startFrameId,
    };
  }

  const fullKey = buildScopedIdempotencyKey("shotdraft", [
    shotId,
    durationSeconds,
    idempotencyKey ?? quote.quoteId,
  ]);
  const job = await submitJob(
    db,
    ownerId,
    {
      quoteId: quote.quoteId,
      acknowledgedWarningIds: quote.warnings.map((w) => w.id),
    },
    fullKey,
  );

  return {
    jobId: job.jobId,
    status: job.status,
    creditsReserved: job.creditsReserved,
    modelCode: chosenVideo.code,
    modelDisplayName: chosenVideo.displayName,
    shotId,
    startFrameId,
  };
}

/**
 * Promotes a shot's preview image or draft preview video into its canonical production slot
 * and approves the asset at 0 credits.
 */
export async function promoteShotPreviewToProduction(
  ownerId: string,
  shotId: string,
  kind: "picture" | "video",
) {
  const db = getDatabase();
  const [shotMeta] = await db
    .select({
      shotId: shots.id,
      storyId: scenes.storyId,
      universeId: stories.universeId,
      production: shots.production,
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
      ),
    )
    .limit(1);
  if (!shotMeta) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const targetAssetId =
    kind === "picture" ? shotMeta.production?.previewPictureId : shotMeta.production?.previewVideoId;
  if (!targetAssetId) {
    throw new ApiError(422, "PREVIEW_NOT_FOUND", "errors.validation");
  }

  return editUniverseContent(ownerId, shotMeta.universeId, async (tx) => {
    const [currentShot] = await tx
      .select({ id: shots.id, production: shots.production })
      .from(shots)
      .where(and(eq(shots.id, shotMeta.shotId), isNull(shots.deletedAt)))
      .for("update");
    if (!currentShot) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const liveAssetId =
      kind === "picture" ? currentShot.production?.previewPictureId : currentShot.production?.previewVideoId;
    if (!liveAssetId) {
      throw new ApiError(422, "PREVIEW_NOT_FOUND", "errors.validation");
    }

    const expectedType = kind === "picture" ? "image" : "video";
    const [asset] = await tx
      .select({ id: storedImages.id, approvedAt: storedImages.approvedAt })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, liveAssetId),
          eq(storedImages.universeId, shotMeta.universeId),
          eq(storedImages.assetType, expectedType),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (!asset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const now = new Date();
    if (!asset.approvedAt) {
      await tx
        .update(storedImages)
        .set({ approvedAt: now })
        .where(eq(storedImages.id, asset.id));
    }

    const existingTakeIds = currentShot.production?.takeIds ?? [];
    const nextTakeIds = existingTakeIds.includes(asset.id)
      ? existingTakeIds
      : [...existingTakeIds, asset.id].slice(0, 16);

    await tx
      .update(shots)
      .set({
        production: {
          ...(currentShot.production ?? {}),
          ...(kind === "picture" ? { pictureId: asset.id } : { videoId: asset.id }),
          takeIds: nextTakeIds,
        },
        revision: sql`${shots.revision} + 1`,
      })
      .where(eq(shots.id, shotMeta.shotId));

    await tx
      .update(stories)
      .set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
      .where(eq(stories.id, shotMeta.storyId));

    return {
      shotId: shotMeta.shotId,
      kind,
      assetId: asset.id,
      promoted: true,
    };
  });
}

/**
 * Token/Credit Efficiency #6: Batch all spoken dialogue lines of a scene into ONE single
 * ElevenLabs POST /v1/text-to-dialogue (`audio-dialogue`) job instead of N separate TTS jobs.
 */
export async function queueSceneDialogueBatch(
  db: Database,
  ownerId: string,
  sceneId: string,
  input: {
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const [sceneRow] = await db
    .select({
      sceneId: scenes.id,
      sceneTitle: scenes.title,
      storyId: scenes.storyId,
      universeId: universes.id,
      projectLanguage: universes.projectLanguage,
    })
    .from(scenes)
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(scenes.id, sceneId),
        eq(universes.ownerUserId, ownerId),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!sceneRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const rawLines = await db
    .select({
      id: dialogueLines.id,
      speaker: dialogueLines.speaker,
      text: dialogueLines.text,
      voiceProfileCode: dialogueLines.voiceProfileCode,
      voiceProfileVersionId: dialogueLines.voiceProfileVersionId,
      shotPos: shots.position,
      startMs: dialogueLines.startMs,
    })
    .from(dialogueLines)
    .innerJoin(shots, eq(shots.id, dialogueLines.shotId))
    .where(and(eq(shots.sceneId, sceneId), isNull(shots.deletedAt)))
    .orderBy(asc(shots.position), asc(dialogueLines.startMs), asc(dialogueLines.id));

  const spokenLines = rawLines.filter((line) => line.text.trim().length > 0).slice(0, 20);
  if (spokenLines.length === 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const versionIds = [
    ...new Set(
      spokenLines
        .map((l) => l.voiceProfileVersionId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const voiceRows = versionIds.length
    ? await db
        .select({
          id: voiceProfileVersions.id,
          providerVoiceId: voiceProfileVersions.providerVoiceId,
        })
        .from(voiceProfileVersions)
        .innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
        .where(
          and(
            inArray(voiceProfileVersions.id, versionIds),
            eq(voiceProfiles.universeId, sceneRow.universeId),
          ),
        )
    : [];
  const providerVoiceById = new Map(voiceRows.map((v) => [v.id, v.providerVoiceId]));

  const dialogueInputs = spokenLines.map((line) => {
    const pinned = line.voiceProfileVersionId
      ? providerVoiceById.get(line.voiceProfileVersionId)
      : undefined;
    return {
      speaker: line.speaker.slice(0, 60),
      voiceId: resolveElevenLabsVoiceId(pinned ?? line.voiceProfileCode),
      text: line.text.trim().slice(0, 500),
    };
  });

  if (!input.quoteOnly && idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("scenedlg", [sceneId, spokenLines.length, idempotencyKey]);
    const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingJob) {
      return {
        jobId: existingJob.jobId,
        status: existingJob.status,
        creditsReserved: existingJob.creditsReserved,
        modelCode: existingJob.modelCode,
        lineCount: dialogueInputs.length,
      };
    }
  }

  const folder = sceneRow.projectLanguage === "id" ? "Dialog Scene AI" : "AI Scene Dialogue";
  const quote = await createQuote(db, ownerId, {
    universeId: sceneRow.universeId,
    modelCode: "audio-dialogue",
    kind: "audio",
    referenceSelection: "manual",
    referenceVersionIds: [],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "scene",
      storyId: sceneRow.storyId,
      sceneId,
      dialogueInputs,
      audioCategory: "voice",
      title: `${sceneRow.sceneTitle} · Scene Dialogue (${dialogueInputs.length} lines)`.slice(0, 120),
      folder,
    },
  });

  if (input.quoteOnly) {
    return {
      quote,
      modelCode: "audio-dialogue",
      lineCount: dialogueInputs.length,
    };
  }

  const fullKey = buildScopedIdempotencyKey("scenedlg", [
    sceneId,
    spokenLines.length,
    idempotencyKey ?? quote.quoteId,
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
    modelCode: "audio-dialogue",
    lineCount: dialogueInputs.length,
  };
}

/**
 * Pillar 2 — Consolidated World Props Sheet: batch 2-8 universe props into ONE single 16:9 2K
 * flat-lay photo (8-20 cr instead of N*12 cr), sliced cleanly at 0 credits into each prop's referenceId.
 */
export async function quoteAndQueueWorldPropsSheet(
  db: Database,
  ownerId: string,
  universeId: string,
  input: {
    propIds?: string[];
    modelCode?: string;
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const [project] = await db
    .select({
      id: universes.id,
      title: universes.name,
      projectLanguage: universes.projectLanguage,
    })
    .from(universes)
    .where(
      and(
        eq(universes.id, universeId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const rows = await db
    .select({
      recordId: worldRecords.id,
      versionNumber: worldRecordVersions.version,
      title: worldRecordVersions.title,
      description: worldRecordVersions.description,
      referenceId: worldRecordVersions.referenceId,
    })
    .from(worldRecords)
    .innerJoin(worldRecordVersions, eq(worldRecordVersions.recordId, worldRecords.id))
    .where(
      and(
        eq(worldRecords.universeId, universeId),
        eq(worldRecords.kind, "prop"),
        isNull(worldRecords.archivedAt),
      ),
    )
    .orderBy(asc(worldRecords.createdAt), desc(worldRecordVersions.version));

  const latestByProp = new Map<
    string,
    { id: string; title: string; description: string; referenceId: string | null }
  >();
  for (const row of rows) {
    if (!latestByProp.has(row.recordId)) {
      latestByProp.set(row.recordId, {
        id: row.recordId,
        title: row.title,
        description: row.description,
        referenceId: row.referenceId,
      });
    }
  }

  let candidates = [...latestByProp.values()];
  if (input.propIds?.length) {
    const wanted = new Set(input.propIds);
    candidates = candidates.filter((p) => wanted.has(p.id));
  } else {
    const missingRef = candidates.filter((p) => !p.referenceId);
    candidates = missingRef.length >= 2 ? missingRef : candidates;
  }

  const targetProps = candidates.slice(0, 8);
  if (targetProps.length === 0) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const grid = computeSheetGrid(targetProps.length);
  const [enabledModels, effective] = await Promise.all([
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
  ]);
  const chosen = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    0,
    input.modelCode,
    true,
  );

  const prompt = buildPropsSheetPrompt({
    universeTitle: project.title,
    cols: grid.cols,
    rows: grid.rows,
    props: targetProps.map((prop, idx) => ({
      index: idx,
      title: prop.title,
      description: prop.description,
    })),
  });

  const propIds = targetProps.map((p) => p.id);
  const folder = project.projectLanguage === "id" ? "Dunia AI" : "AI World";

  if (!input.quoteOnly && idempotencyKey) {
    const fullKey = buildScopedIdempotencyKey("propssheet", [
      universeId,
      propIds.join(","),
      idempotencyKey,
    ]);
    const existingJob = await findExistingIdempotentJob(db, ownerId, fullKey);
    if (existingJob) {
      return {
        jobId: existingJob.jobId,
        status: existingJob.status,
        creditsReserved: existingJob.creditsReserved,
        modelCode: existingJob.modelCode,
        grid,
        propIds,
      };
    }
  }

  const quote = await createQuote(db, ownerId, {
    universeId,
    modelCode: chosen.code,
    kind: "image",
    referenceSelection: "manual",
    referenceVersionIds: [],
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "world",
      targetSlot: "propsSheet",
      aspectRatio: "16:9",
      prompt,
      title: `${project.title} · Props Reference Sheet (${targetProps.length} items)`.slice(0, 120),
      folder,
      sheetLayout: {
        cols: grid.cols,
        rows: grid.rows,
        propIds,
      },
    },
  });

  if (input.quoteOnly) {
    return {
      quote,
      modelCode: chosen.code,
      grid,
      propIds,
    };
  }

  const fullKey = buildScopedIdempotencyKey("propssheet", [
    universeId,
    propIds.join(","),
    idempotencyKey ?? quote.quoteId,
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
    propIds,
  };
}

/**
 * Pre-Production Consistency Smoke Test (720p · 4-6s · 29-44 cr):
 * Verifies Character Master Sheet + Location 3D depth/lighting lock across a 2-shot micro-clip
 * (Close-Up expression -> Medium/Wide movement near Spatial Anchor) BEFORE full episode spend!
 */
export async function runPreProductionConsistencyTest(
  db: Database,
  ownerId: string,
  universeId: string,
  input: {
    characterVersionId?: string;
    locationVersionId?: string;
    durationSeconds?: number;
    quoteOnly?: boolean;
    providerProcessingAccepted?: true;
  },
  idempotencyKey?: string,
) {
  const [project] = await db
    .select({ id: universes.id, name: universes.name, projectLanguage: universes.projectLanguage })
    .from(universes)
    .where(
      and(
        eq(universes.id, universeId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.deletedAt),
        isNull(universes.archivedAt),
      ),
    )
    .limit(1);
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const refCandidates: string[] = [];
  let charName = "";
  let locName = "";
  let spatialAnchor = "";
  let motivatedLight = "";

  if (input.characterVersionId) {
    const [ch] = await db
      .select({
        name: characters.name,
        anchorImageId: characterVersions.imageId,
      })
      .from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId))
      .where(
        and(
          eq(characterVersions.id, input.characterVersionId),
          eq(characters.universeId, universeId),
        ),
      )
      .limit(1);
    if (!ch) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    charName = ch.name;
    const slots = await db
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, input.characterVersionId));
    const bestCharRef =
      slots.find((s) => s.slot === "masterSheet")?.assetId
      ?? ch.anchorImageId;
    if (bestCharRef) refCandidates.push(bestCharRef);
  }

  if (input.locationVersionId) {
    const [loc] = await db
      .select({
        name: locations.name,
        imageId: locationVersions.imageId,
        details: locationVersions.details,
      })
      .from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId))
      .where(
        and(
          eq(locationVersions.id, input.locationVersionId),
          eq(locations.universeId, universeId),
        ),
      )
      .limit(1);
    if (!loc) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    locName = loc.name;
    spatialAnchor = loc.details?.spatialAnchor?.trim() ?? "";
    motivatedLight = loc.details?.motivatedLightSource?.trim() ?? "";
    if (loc.imageId && !refCandidates.includes(loc.imageId)) {
      refCandidates.push(loc.imageId);
    }
  }

  const effective = await db.transaction((tx) => readEffectivePlan(tx, ownerId));
  const previewModel = await resolveAvailableModel(db, {
    kind: "video",
    preferredCodes: DEFAULT_VIDEO_DRAFT_PRIORITY,
    allowedModelCodes: effective.limits.allowedModelCodes,
    excludeHidden: true,
    predicate: (m) => m.code !== "video-lipsync" && !m.capabilities.requiresVideoInput,
  });
  if (!previewModel) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }
  const maxPreviewRefs = previewModel.capabilities.maxReferences ?? 1;

  let approvedRefs: string[] = [];
  if (refCandidates.length > 0 && maxPreviewRefs > 0) {
    const valid = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, refCandidates),
          eq(storedImages.universeId, universeId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    const validSet = new Set(valid.map((v) => v.id));
    approvedRefs = refCandidates.filter((id) => validSet.has(id)).slice(0, maxPreviewRefs);
  }

  const requestedDuration = Math.min(6, Math.max(2, Math.round(input.durationSeconds ?? 4)));
  const durationSeconds = resolveEffectiveDurationSeconds(previewModel.capabilities, requestedDuration);
  const subject = charName || "the lead character";
  const setting = locName || "the primary location";
  const prompt = [
    `Pre-production consistency smoke test (${durationSeconds}s, 2 shots):`,
    `[0s-2s] Close-up of ${subject} in ${setting} looking naturally off-camera with subtle authentic facial micro-expression.`,
    `[2s-${durationSeconds}s] Cut to medium-wide 3/4 shot of ${subject} taking two grounded steps past ${spatialAnchor || "the central landmark"} inside ${setting}.`,
    motivatedLight ? `Maintain motivated light: ${motivatedLight}.` : "",
    "Verify strict identity, wardrobe, and 3D room consistency with natural optical grain.",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 1600);

  const fullKey = !input.quoteOnly && idempotencyKey
    ? buildScopedIdempotencyKey("constest", [
        universeId,
        input.characterVersionId ?? "none",
        input.locationVersionId ?? "none",
        idempotencyKey,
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
        referenceCount: approvedRefs.length,
      };
    }
  }

  const folder = project.projectLanguage === "id" ? "Uji Konsistensi" : "Consistency Tests";
  const quote = await createQuote(db, ownerId, {
    universeId,
    modelCode: previewModel.code,
    kind: "video",
    referenceSelection: "manual",
    referenceVersionIds: approvedRefs,
    providerProcessingAccepted: input.providerProcessingAccepted,
    parameters: {
      feature: "general",
      ...(input.characterVersionId ? { characterVersionId: input.characterVersionId } : {}),
      ...(input.locationVersionId ? { locationVersionId: input.locationVersionId } : {}),
      durationSeconds,
      aspectRatio: "16:9",
      generateAudio: false,
      previewMode: "draft_motion",
      prompt,
      title: `Consistency Test · ${[charName, locName].filter(Boolean).join(" @ ") || project.name}`.slice(0, 120),
      folder,
    },
  });

  if (input.quoteOnly) {
    return { quote, modelCode: previewModel.code, modelDisplayName: previewModel.displayName, referenceIds: approvedRefs };
  }

  const resolvedKey = fullKey ?? buildScopedIdempotencyKey("constest", [
    universeId,
    input.characterVersionId ?? "none",
    input.locationVersionId ?? "none",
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
    modelCode: previewModel.code,
    modelDisplayName: previewModel.displayName,
    referenceCount: approvedRefs.length,
  };
}
