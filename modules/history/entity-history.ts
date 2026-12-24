import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import type { Transaction } from "@/db/connect";
import {
  characters,
  characterVersions,
  dialogueLines,
  entityHistory,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universes,
  user,
  worldRecords,
  worldRecordVersions,
  type EntityHistoryChangeType,
  type EntityHistoryType,
  type SceneState,
  type WorldDetails,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { LocationDetails, ShotProduction } from "@/modules/story/production";
import { compositionSchema, type Composition } from "@/modules/timeline/composition";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { normalizePlaceProfile, type PlaceProfile } from "@/modules/world/place-contracts";
import { normalizeWorldProfile, type NormalizedWorldProfile, type WorldRecordKind } from "@/modules/world/world-profile";

const MAX_HISTORY_ENTRIES = 100;
const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

export type WorldRecordHistorySnapshot = {
  kind: WorldRecordKind;
  title: string;
  description: string;
  referenceId: string | null;
  details: WorldDetails;
  profile: NormalizedWorldProfile;
  archived: boolean;
};

export type LocationHistorySnapshot = {
  name: string;
  description: string;
  imageId: string | null;
  details: LocationDetails;
  placeProfile: PlaceProfile;
};

export type StoryDialogueSnapshot = {
  id: string;
  speaker: string;
  text: string;
  spokenLanguage: string;
  voiceProfileCode: string;
  voiceProfileVersion: number;
  audioId: string | null;
  startMs: number;
  endMs: number;
};

export type StoryShotSnapshot = {
  id: string;
  position: number;
  title: string;
  action: string;
  camera: string;
  durationMs: number;
  characterVersionId: string | null;
  production: ShotProduction;
  dialogue: StoryDialogueSnapshot[];
};

export type StorySceneSnapshot = {
  id: string;
  position: number;
  title: string;
  summary: string;
  locationVersionId: string | null;
  before: SceneState;
  after: SceneState;
  transition: string;
  shots: StoryShotSnapshot[];
};

export type StoryHistorySnapshot = {
  title: string;
  synopsis: string;
  season: number | null;
  episode: number | null;
  narrative: string;
  style: string;
  language: string;
  scenes: StorySceneSnapshot[];
};

export type TimelineHistorySnapshot = {
  composition: Composition;
  clipCount: number;
  durationMs: number;
};

export type EntityHistoryEntry<TSnapshot = Record<string, unknown>> = {
  id: string;
  entityType: EntityHistoryType;
  entityId: string;
  versionNumber: number;
  changeType: EntityHistoryChangeType;
  summary: string;
  actorName: string | null;
  createdAt: string;
  snapshot: TSnapshot;
};

export async function hasEntityHistory(
  tx: Transaction,
  entityType: EntityHistoryType,
  entityId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: entityHistory.id })
    .from(entityHistory)
    .where(and(eq(entityHistory.entityType, entityType), eq(entityHistory.entityId, entityId)))
    .limit(1);
  return Boolean(row);
}

export async function insertEntitySnapshot(
  tx: Transaction,
  input: {
    universeId: string;
    entityType: EntityHistoryType;
    entityId: string;
    changeType: EntityHistoryChangeType;
    summary?: string;
    actorUserId: string | null;
    snapshot: Record<string, unknown>;
    coalesceWindowMs?: number;
  },
) {
  const cleanSummary = (input.summary ?? "").trim().slice(0, 200);
  if (input.coalesceWindowMs && input.coalesceWindowMs > 0) {
    const [latest] = await tx
      .select({
        id: entityHistory.id,
        versionNumber: entityHistory.versionNumber,
        changeType: entityHistory.changeType,
        actorUserId: entityHistory.actorUserId,
        createdAt: entityHistory.createdAt,
      })
      .from(entityHistory)
      .where(and(eq(entityHistory.entityType, input.entityType), eq(entityHistory.entityId, input.entityId)))
      .orderBy(desc(entityHistory.versionNumber))
      .limit(1);

    if (
      latest
      && latest.changeType === input.changeType
      && latest.actorUserId === input.actorUserId
      && Date.now() - latest.createdAt.getTime() <= input.coalesceWindowMs
    ) {
      await tx
        .update(entityHistory)
        .set({
          summary: cleanSummary,
          snapshot: input.snapshot,
          createdAt: new Date(),
        })
        .where(eq(entityHistory.id, latest.id));
      return { id: latest.id, versionNumber: latest.versionNumber };
    }
  }

  const [{ maxVersion }] = await tx
    .select({
      maxVersion: sql<number>`coalesce(max(${entityHistory.versionNumber}), 0)::int`,
    })
    .from(entityHistory)
    .where(and(eq(entityHistory.entityType, input.entityType), eq(entityHistory.entityId, input.entityId)));

  const nextNumber = (maxVersion ?? 0) + 1;
  const [inserted] = await tx
    .insert(entityHistory)
    .values({
      universeId: input.universeId,
      entityType: input.entityType,
      entityId: input.entityId,
      versionNumber: nextNumber,
      changeType: input.changeType,
      summary: cleanSummary,
      actorUserId: input.actorUserId,
      snapshot: input.snapshot,
    })
    .returning({ id: entityHistory.id, versionNumber: entityHistory.versionNumber });

  if (nextNumber > MAX_HISTORY_ENTRIES) {
    const keepRows = await tx
      .select({ id: entityHistory.id })
      .from(entityHistory)
      .where(and(eq(entityHistory.entityType, input.entityType), eq(entityHistory.entityId, input.entityId)))
      .orderBy(desc(entityHistory.versionNumber))
      .limit(MAX_HISTORY_ENTRIES);
    const keepIds = keepRows.map((row) => row.id);
    if (keepIds.length > 0) {
      await tx
        .delete(entityHistory)
        .where(and(
          eq(entityHistory.entityType, input.entityType),
          eq(entityHistory.entityId, input.entityId),
          notInArray(entityHistory.id, keepIds),
        ));
    }
  }
  return inserted;
}

export async function recordWorldRecordSnapshot(
  tx: Transaction,
  input: {
    recordId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
    versionId?: string;
  },
) {
  const [record] = await tx.select().from(worldRecords).where(eq(worldRecords.id, input.recordId)).limit(1);
  if (!record) return null;

  const [ver] = input.versionId
    ? await tx.select().from(worldRecordVersions)
        .where(and(eq(worldRecordVersions.id, input.versionId), eq(worldRecordVersions.recordId, record.id)))
        .limit(1)
    : await tx.select().from(worldRecordVersions)
        .where(eq(worldRecordVersions.recordId, record.id))
        .orderBy(desc(worldRecordVersions.version))
        .limit(1);
  if (!ver) return null;

  const snapshot: WorldRecordHistorySnapshot = {
    kind: record.kind,
    title: ver.title,
    description: ver.description,
    referenceId: ver.referenceId ?? null,
    details: ver.details ?? {},
    profile: normalizeWorldProfile(record.profile, record.kind),
    archived: Boolean(record.archivedAt),
  };

  return insertEntitySnapshot(tx, {
    universeId: record.universeId,
    entityType: "world_record",
    entityId: record.id,
    changeType: input.changeType,
    summary: input.summary,
    actorUserId: input.actorUserId,
    snapshot,
  });
}

export async function recordLocationSnapshot(
  tx: Transaction,
  input: {
    locationId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
    versionId?: string;
  },
) {
  const [loc] = await tx.select().from(locations).where(eq(locations.id, input.locationId)).limit(1);
  if (!loc) return null;

  const [ver] = input.versionId
    ? await tx.select().from(locationVersions)
        .where(and(eq(locationVersions.id, input.versionId), eq(locationVersions.locationId, loc.id)))
        .limit(1)
    : await tx.select().from(locationVersions)
        .where(eq(locationVersions.locationId, loc.id))
        .orderBy(desc(locationVersions.version))
        .limit(1);
  if (!ver) return null;

  const snapshot: LocationHistorySnapshot = {
    name: loc.name,
    description: ver.description,
    imageId: ver.imageId ?? null,
    details: ver.details ?? {},
    placeProfile: normalizePlaceProfile(loc.placeProfile),
  };

  return insertEntitySnapshot(tx, {
    universeId: loc.universeId,
    entityType: "location",
    entityId: loc.id,
    changeType: input.changeType,
    summary: input.summary,
    actorUserId: input.actorUserId,
    snapshot,
  });
}

export async function recordStorySnapshot(
  tx: Transaction,
  input: {
    storyId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
  },
) {
  const [story] = await tx.select().from(stories)
    .where(and(eq(stories.id, input.storyId), isNull(stories.deletedAt)))
    .limit(1);
  if (!story) return null;

  const sceneRows = await tx.select().from(scenes)
    .where(and(eq(scenes.storyId, story.id), isNull(scenes.deletedAt)))
    .orderBy(asc(scenes.position), asc(scenes.createdAt));

  const sceneIds = sceneRows.map((row) => row.id);
  const shotRows = sceneIds.length
    ? await tx.select().from(shots)
        .where(and(inArray(shots.sceneId, sceneIds), isNull(shots.deletedAt)))
        .orderBy(asc(shots.position), asc(shots.createdAt))
    : [];

  const shotIds = shotRows.map((row) => row.id);
  const dialogueRows = shotIds.length
    ? await tx.select().from(dialogueLines)
        .where(inArray(dialogueLines.shotId, shotIds))
        .orderBy(asc(dialogueLines.startMs), asc(dialogueLines.id))
    : [];

  const dialogueByShot = Map.groupBy(dialogueRows, (row) => row.shotId);
  const shotsByScene = Map.groupBy(shotRows, (row) => row.sceneId);

  const snapshot: StoryHistorySnapshot = {
    title: story.title,
    synopsis: story.synopsis,
    season: story.season,
    episode: story.episode,
    narrative: story.narrative,
    style: story.style,
    language: story.language,
    scenes: sceneRows.map((scene) => ({
      id: scene.id,
      position: scene.position,
      title: scene.title,
      summary: scene.summary,
      locationVersionId: scene.locationVersionId ?? null,
      before: scene.before ?? {},
      after: scene.after ?? {},
      transition: scene.transition,
      shots: (shotsByScene.get(scene.id) ?? []).map((shot) => ({
        id: shot.id,
        position: shot.position,
        title: shot.title,
        action: shot.action,
        camera: shot.camera,
        durationMs: shot.durationMs,
        characterVersionId: shot.characterVersionId ?? null,
        production: shot.production ?? {},
        dialogue: (dialogueByShot.get(shot.id) ?? []).map((line) => ({
          id: line.id,
          speaker: line.speaker,
          text: line.text,
          spokenLanguage: line.spokenLanguage,
          voiceProfileCode: line.voiceProfileCode,
          voiceProfileVersion: line.voiceProfileVersion,
          audioId: line.audioId ?? null,
          startMs: line.startMs,
          endMs: line.endMs,
        })),
      })),
    })),
  };

  return insertEntitySnapshot(tx, {
    universeId: story.universeId,
    entityType: "story",
    entityId: story.id,
    changeType: input.changeType,
    summary: input.summary,
    actorUserId: input.actorUserId,
    snapshot,
  });
}

function formatDurationShort(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function recordTimelineSnapshot(
  tx: Transaction,
  input: {
    universeId: string;
    storyId: string;
    composition: Composition;
    actorUserId: string | null;
    changeType?: EntityHistoryChangeType;
    summary?: string;
    coalesceWindowMs?: number;
  },
) {
  const durationMs = input.composition.clips.reduce(
    (maxEnd, clip) => Math.max(maxEnd, clip.startMs + clip.durationMs),
    0,
  );
  const clipCount = input.composition.clips.length;
  const autoSummary = input.summary ?? `${clipCount} · ${formatDurationShort(durationMs)}`;
  const snapshot: TimelineHistorySnapshot = {
    composition: input.composition,
    clipCount,
    durationMs,
  };

  return insertEntitySnapshot(tx, {
    universeId: input.universeId,
    entityType: "timeline",
    entityId: input.storyId,
    changeType: input.changeType ?? "timeline_saved",
    summary: autoSummary,
    actorUserId: input.actorUserId,
    snapshot,
    coalesceWindowMs: input.coalesceWindowMs,
  });
}

export async function assertEntityAccess(actorId: string, entityType: EntityHistoryType, entityId: string): Promise<string> {
  const db = getDatabase();
  if (entityType === "relationship_map" || entityType === "place_map") {
    const [row] = await db
      .select({ universeId: universes.id })
      .from(universes)
      .where(and(eq(universes.id, entityId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
      .limit(1);
    if (!row) throw missing();
    return row.universeId;
  }
  if (entityType === "asset") {
    const [row] = await db
      .select({ universeId: storedImages.universeId })
      .from(storedImages)
      .innerJoin(universes, eq(universes.id, storedImages.universeId))
      .where(and(
        eq(storedImages.id, entityId),
        universeAccessCondition(actorId),
        isNotNull(storedImages.readyAt),
        isNull(universes.deletedAt),
      ))
      .limit(1);
    if (!row) throw missing();
    return row.universeId;
  }
  if (entityType === "world_record") {
    const [row] = await db
      .select({ universeId: worldRecords.universeId })
      .from(worldRecords)
      .innerJoin(universes, eq(universes.id, worldRecords.universeId))
      .where(and(eq(worldRecords.id, entityId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
      .limit(1);
    if (!row) throw missing();
    return row.universeId;
  }
  if (entityType === "location") {
    const [row] = await db
      .select({ universeId: locations.universeId })
      .from(locations)
      .innerJoin(universes, eq(universes.id, locations.universeId))
      .where(and(eq(locations.id, entityId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
      .limit(1);
    if (!row) throw missing();
    return row.universeId;
  }
  const [row] = await db
    .select({ universeId: stories.universeId })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, entityId), universeAccessCondition(actorId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);
  if (!row) throw missing();
  return row.universeId;
}

export async function listEntityHistory<TSnapshot = Record<string, unknown>>(
  actorId: string,
  entityType: EntityHistoryType,
  entityId: string,
): Promise<EntityHistoryEntry<TSnapshot>[]> {
  await assertEntityAccess(actorId, entityType, entityId);
  const rows = await getDatabase()
    .select({
      entry: entityHistory,
      actorName: user.name,
    })
    .from(entityHistory)
    .leftJoin(user, eq(user.id, entityHistory.actorUserId))
    .where(and(eq(entityHistory.entityType, entityType), eq(entityHistory.entityId, entityId)))
    .orderBy(desc(entityHistory.versionNumber))
    .limit(60);

  return rows.map(({ entry, actorName }) => ({
    id: entry.id,
    entityType: entry.entityType,
    entityId: entry.entityId,
    versionNumber: entry.versionNumber,
    changeType: entry.changeType,
    summary: entry.summary,
    actorName,
    createdAt: entry.createdAt.toISOString(),
    snapshot: entry.snapshot as TSnapshot,
  }));
}

async function validUniverseImageIds(tx: Transaction, universeId: string, candidateIds: string[]) {
  const unique = [...new Set(candidateIds.filter(Boolean))];
  if (!unique.length) return new Set<string>();
  const rows = await tx
    .select({ id: storedImages.id })
    .from(storedImages)
    .where(and(
      eq(storedImages.universeId, universeId),
      inArray(storedImages.id, unique),
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    ));
  return new Set(rows.map((row) => row.id));
}

export async function restoreWorldRecordHistory(actorId: string, recordId: string, historyId: string) {
  const universeId = await assertEntityAccess(actorId, "world_record", recordId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "world_record"),
        eq(entityHistory.entityId, recordId),
      ))
      .limit(1);
    if (!target) throw missing();

    const [record] = await tx.select().from(worldRecords).where(eq(worldRecords.id, recordId)).limit(1);
    if (!record) throw missing();

    const [latestVer] = await tx
      .select()
      .from(worldRecordVersions)
      .where(eq(worldRecordVersions.recordId, recordId))
      .orderBy(desc(worldRecordVersions.version))
      .limit(1);
    if (!latestVer) throw missing();

    const snap = target.snapshot as unknown as WorldRecordHistorySnapshot;
    const rawRefIds = Array.isArray(snap.details?.referenceImageIds)
      ? snap.details.referenceImageIds.filter((id): id is string => typeof id === "string" && Boolean(id))
      : undefined;
    const validImgs = await validUniverseImageIds(tx, universeId, [
      ...(snap.referenceId ? [snap.referenceId] : []),
      ...(rawRefIds ?? []),
    ]);
    const validRefIds = rawRefIds?.filter((id) => validImgs.has(id));
    const refId = (snap.referenceId && validImgs.has(snap.referenceId) ? snap.referenceId : null) ?? validRefIds?.[0] ?? null;
    const nextDetails: WorldDetails = { ...(snap.details ?? {}) };
    if (validRefIds !== undefined) {
      if (validRefIds.length > 0) nextDetails.referenceImageIds = validRefIds;
      else delete nextDetails.referenceImageIds;
    }
    const now = new Date();

    await tx
      .update(worldRecordVersions)
      .set({
        title: snap.title || latestVer.title,
        description: snap.description ?? "",
        referenceId: refId,
        details: nextDetails,
        approvedAt: sql`coalesce(${worldRecordVersions.approvedAt}, ${now})`,
        revision: sql`${worldRecordVersions.revision} + 1`,
      })
      .where(eq(worldRecordVersions.id, latestVer.id));

    await tx
      .update(worldRecords)
      .set({
        profile: normalizeWorldProfile(snap.profile, record.kind),
        profileRevision: sql`${worldRecords.profileRevision} + 1`,
        activeVersion: latestVer.version,
        archivedAt: snap.archived ? now : null,
      })
      .where(eq(worldRecords.id, recordId));

    const recorded = await recordWorldRecordSnapshot(tx, {
      recordId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
      versionId: latestVer.id,
    });

    return {
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
  });
}

export async function restoreLocationHistory(actorId: string, locationId: string, historyId: string) {
  const universeId = await assertEntityAccess(actorId, "location", locationId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "location"),
        eq(entityHistory.entityId, locationId),
      ))
      .limit(1);
    if (!target) throw missing();

    const [loc] = await tx.select().from(locations).where(eq(locations.id, locationId)).limit(1);
    if (!loc) throw missing();

    const [latestVer] = await tx
      .select()
      .from(locationVersions)
      .where(eq(locationVersions.locationId, locationId))
      .orderBy(desc(locationVersions.version))
      .limit(1);
    if (!latestVer) throw missing();

    const snap = target.snapshot as unknown as LocationHistorySnapshot;
    const rawRefIds = Array.isArray(snap.details?.referenceImageIds)
      ? snap.details.referenceImageIds.filter((id): id is string => typeof id === "string" && Boolean(id))
      : undefined;
    const validImgs = await validUniverseImageIds(tx, universeId, [
      ...(snap.imageId ? [snap.imageId] : []),
      ...(rawRefIds ?? []),
    ]);
    const validRefIds = rawRefIds?.filter((id) => validImgs.has(id));
    const imageId = (snap.imageId && validImgs.has(snap.imageId) ? snap.imageId : null) ?? validRefIds?.[0] ?? null;
    const nextDetails: LocationDetails = { ...(snap.details ?? {}) };
    if (validRefIds !== undefined) {
      if (validRefIds.length > 0) nextDetails.referenceImageIds = validRefIds;
      else delete nextDetails.referenceImageIds;
    }
    const now = new Date();

    await tx
      .update(locations)
      .set({
        name: snap.name || loc.name,
        placeProfile: normalizePlaceProfile(snap.placeProfile),
        placeRevision: sql`${locations.placeRevision} + 1`,
      })
      .where(eq(locations.id, locationId));

    await tx
      .update(locationVersions)
      .set({
        description: snap.description ?? "",
        imageId,
        details: nextDetails,
        approvedAt: sql`coalesce(${locationVersions.approvedAt}, ${now})`,
        revision: sql`${locationVersions.revision} + 1`,
      })
      .where(eq(locationVersions.id, latestVer.id));

    const recorded = await recordLocationSnapshot(tx, {
      locationId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
      versionId: latestVer.id,
    });

    return {
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
  });
}

export async function restoreStoryHistory(actorId: string, storyId: string, historyId: string) {
  const universeId = await assertEntityAccess(actorId, "story", storyId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "story"),
        eq(entityHistory.entityId, storyId),
      ))
      .limit(1);
    if (!target) throw missing();

    const [story] = await tx.select().from(stories)
      .where(and(eq(stories.id, storyId), isNull(stories.deletedAt)))
      .limit(1);
    if (!story) throw missing();

    const snap = target.snapshot as unknown as StoryHistorySnapshot;
    const now = new Date();

    let nextSeason = snap.season ?? null;
    let nextEpisode = snap.episode ?? null;
    if (nextSeason && nextEpisode) {
      const [clash] = await tx
        .select({ id: stories.id })
        .from(stories)
        .where(and(
          eq(stories.universeId, universeId),
          eq(stories.season, nextSeason),
          eq(stories.episode, nextEpisode),
          isNull(stories.deletedAt),
          sql`${stories.id} <> ${storyId}`,
        ))
        .limit(1);
      if (clash) {
        nextSeason = story.season;
        nextEpisode = story.episode;
      }
    }

    await tx
      .update(stories)
      .set({
        title: snap.title || story.title,
        synopsis: snap.synopsis ?? "",
        season: nextSeason,
        episode: nextEpisode,
        narrative: snap.narrative ?? "",
        style: snap.style ?? "",
        language: snap.language || story.language,
        revision: sql`${stories.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(stories.id, storyId));

    const snapScenes = Array.isArray(snap.scenes) ? snap.scenes : [];
    const candidateLocIds = snapScenes.map((s) => s.locationVersionId).filter((v): v is string => Boolean(v));
    const validLocIds = new Set(
      candidateLocIds.length
        ? (await tx.select({ id: locationVersions.id }).from(locationVersions)
            .innerJoin(locations, eq(locations.id, locationVersions.locationId))
            .where(and(eq(locations.universeId, universeId), inArray(locationVersions.id, candidateLocIds))))
            .map((r) => r.id)
        : [],
    );

    const candidateCharIds = snapScenes.flatMap((s) => s.shots.map((sh) => sh.characterVersionId)).filter((v): v is string => Boolean(v));
    const validCharIds = new Set(
      candidateCharIds.length
        ? (await tx.select({ id: characterVersions.id }).from(characterVersions)
            .innerJoin(characters, eq(characters.id, characterVersions.characterId))
            .where(and(eq(characters.universeId, universeId), inArray(characterVersions.id, candidateCharIds))))
            .map((r) => r.id)
        : [],
    );

    const candidateAudioIds = snapScenes.flatMap((s) =>
      s.shots.flatMap((sh) => sh.dialogue.map((d) => d.audioId)),
    ).filter((v): v is string => Boolean(v));
    const validAudioIds = await validUniverseImageIds(tx, universeId, candidateAudioIds);

    const existingScenes = await tx.select({ id: scenes.id, position: scenes.position }).from(scenes)
      .where(eq(scenes.storyId, storyId));
    const existingSceneMap = new Set(existingScenes.map((row) => row.id));
    const snapSceneIds = new Set(snapScenes.map((row) => row.id));

    // Shift all existing scene positions negative to avoid unique(story_id, position) collisions
    if (existingScenes.length > 0) {
      await tx.update(scenes)
        .set({ position: sql`-(abs(${scenes.position}) + 10000)` })
        .where(eq(scenes.storyId, storyId));
    }

    for (const existing of existingScenes) {
      if (!snapSceneIds.has(existing.id)) {
        await tx.update(scenes).set({ deletedAt: now }).where(eq(scenes.id, existing.id));
      }
    }

    for (let sIdx = 0; sIdx < snapScenes.length; sIdx++) {
      const sc = snapScenes[sIdx];
      const pos = sIdx + 1;
      const locVerId = sc.locationVersionId && validLocIds.has(sc.locationVersionId) ? sc.locationVersionId : null;
      if (existingSceneMap.has(sc.id)) {
        await tx.update(scenes).set({
          position: pos,
          title: sc.title || "Scene",
          summary: sc.summary ?? "",
          locationVersionId: locVerId,
          before: sc.before ?? {},
          after: sc.after ?? {},
          transition: sc.transition ?? "",
          deletedAt: null,
          revision: sql`${scenes.revision} + 1`,
        }).where(eq(scenes.id, sc.id));
      } else {
        await tx.insert(scenes).values({
          id: sc.id,
          storyId,
          position: pos,
          title: sc.title || "Scene",
          summary: sc.summary ?? "",
          locationVersionId: locVerId,
          before: sc.before ?? {},
          after: sc.after ?? {},
          transition: sc.transition ?? "",
        });
      }

      const existingShots = await tx.select({ id: shots.id }).from(shots).where(eq(shots.sceneId, sc.id));
      const existingShotSet = new Set(existingShots.map((row) => row.id));
      const snapShots = Array.isArray(sc.shots) ? sc.shots : [];
      const snapShotIds = new Set(snapShots.map((row) => row.id));

      if (existingShots.length > 0) {
        await tx.update(shots)
          .set({ position: sql`-(abs(${shots.position}) + 10000)` })
          .where(eq(shots.sceneId, sc.id));
      }

      for (const existing of existingShots) {
        if (!snapShotIds.has(existing.id)) {
          await tx.update(shots).set({ deletedAt: now }).where(eq(shots.id, existing.id));
        }
      }

      for (let shIdx = 0; shIdx < snapShots.length; shIdx++) {
        const sh = snapShots[shIdx];
        const shotPos = shIdx + 1;
        const charVerId = sh.characterVersionId && validCharIds.has(sh.characterVersionId) ? sh.characterVersionId : null;
        const durationMs = Math.max(100, Number(sh.durationMs) || 5000);
        if (existingShotSet.has(sh.id)) {
          await tx.update(shots).set({
            position: shotPos,
            title: sh.title || "Shot",
            action: sh.action ?? "",
            camera: sh.camera ?? "",
            durationMs,
            characterVersionId: charVerId,
            production: sh.production ?? {},
            deletedAt: null,
            revision: sql`${shots.revision} + 1`,
          }).where(eq(shots.id, sh.id));
        } else {
          await tx.insert(shots).values({
            id: sh.id,
            sceneId: sc.id,
            position: shotPos,
            title: sh.title || "Shot",
            action: sh.action ?? "",
            camera: sh.camera ?? "",
            durationMs,
            characterVersionId: charVerId,
            production: sh.production ?? {},
          });
        }

        await tx.delete(dialogueLines).where(eq(dialogueLines.shotId, sh.id));
        const lines = Array.isArray(sh.dialogue) ? sh.dialogue : [];
        if (lines.length > 0) {
          await tx.insert(dialogueLines).values(
            lines.map((line) => ({
              id: line.id,
              storyId,
              shotId: sh.id,
              speaker: line.speaker || "Speaker",
              text: line.text || "",
              spokenLanguage: line.spokenLanguage || story.language,
              voiceProfileCode: line.voiceProfileCode || "default",
              voiceProfileVersion: Math.max(1, Number(line.voiceProfileVersion) || 1),
              audioId: line.audioId && validAudioIds.has(line.audioId) ? line.audioId : null,
              startMs: Math.max(0, Number(line.startMs) || 0),
              endMs: Math.max(Math.max(0, Number(line.startMs) || 0) + 100, Number(line.endMs) || 1000),
            })),
          );
        }
      }
    }

    const recorded = await recordStorySnapshot(tx, {
      storyId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
    });

    return {
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
  });
}

export async function restoreTimelineHistory(actorId: string, storyId: string, historyId: string) {
  const universeId = await assertEntityAccess(actorId, "timeline", storyId);
  return editUniverseContent(actorId, universeId, async (tx, limits) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");

    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "timeline"),
        eq(entityHistory.entityId, storyId),
      ))
      .limit(1);
    if (!target) throw missing();

    const snap = target.snapshot as unknown as TimelineHistorySnapshot;
    const parsed = compositionSchema.parse(snap.composition);

    const candidateAssetIds = parsed.clips.map((c) => c.assetId).filter((v): v is string => Boolean(v));
    const validAssets = await validUniverseImageIds(tx, universeId, candidateAssetIds);
    const cleaned: Composition = {
      ...parsed,
      clips: parsed.clips.filter((clip) => !clip.assetId || validAssets.has(clip.assetId)),
    };

    const [current] = await tx
      .select({ revision: storyTimelines.revision })
      .from(storyTimelines)
      .where(eq(storyTimelines.storyId, storyId))
      .limit(1);

    const nextRevision = (current?.revision ?? 0) + 1;
    const now = new Date();

    await tx
      .insert(storyTimelines)
      .values({
        storyId,
        revision: nextRevision,
        composition: cleaned,
        updatedBy: actorId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: storyTimelines.storyId,
        set: {
          revision: nextRevision,
          composition: cleaned,
          updatedBy: actorId,
          updatedAt: now,
        },
      });

    await tx.update(stories).set({ updatedAt: now }).where(eq(stories.id, storyId));

    const recorded = await recordTimelineSnapshot(tx, {
      universeId,
      storyId,
      composition: cleaned,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
    });

    return {
      revision: nextRevision,
      composition: cleaned,
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
  });
}
