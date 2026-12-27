import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  characterHistory,
  characterReferenceSlots,
  characterRelationships,
  characters,
  characterVersions,
  dialogueLines,
  entityHistory,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  worldRecords,
  worldRecordVersions,
  type CharacterHistoryChangeType,
  type CharacterHistorySnapshot,
  type EntityHistoryChangeType,
  type EntityHistoryType,
  type SceneState,
  type WorldDetails,
} from "@/db/schema";
import type { LocationDetails, ShotProduction } from "@/modules/story/production";
import type { RelationshipItem } from "@/modules/story/relationship-contracts";
import type { Composition } from "@/modules/timeline/composition";
import { normalizePlaceProfile, type LocationConnectionItem, type PlaceProfile } from "@/modules/world/place-contracts";
import { normalizeWorldProfile, type NormalizedWorldProfile, type WorldRecordKind } from "@/modules/world/world-profile";

const MAX_HISTORY_ENTRIES = 100;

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
  voiceProfileVersionId?: string | null;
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

export type GraphPositionRecord = Record<string, { x: number | null; y: number | null }>;

export type RelationshipMapHistorySnapshot = {
  relationships: RelationshipItem[];
  positions: GraphPositionRecord;
};

export type PlaceMapHistorySnapshot = {
  connections: LocationConnectionItem[];
  positions: GraphPositionRecord;
};

export type AssetHistorySnapshot = {
  title: string;
  folder: string;
  tags: string[];
  originPrompt: string;
  originProvider: string;
  parentAssetId: string | null;
  archived: boolean;
  approved: boolean;
};

export async function recordCharacterSnapshot(
  tx: Transaction,
  input: {
    characterId: string;
    actorUserId: string | null;
    changeType: CharacterHistoryChangeType;
    summary?: string;
    versionId?: string;
  },
) {
  const [charRow] = await tx
    .select({
      id: characters.id,
      persona: characters.persona,
      activeVersionId: characters.activeVersionId,
    })
    .from(characters)
    .where(eq(characters.id, input.characterId))
    .limit(1);
  if (!charRow) return null;

  const targetVersionId = input.versionId ?? charRow.activeVersionId;
  const [verRow] = targetVersionId
    ? await tx
        .select()
        .from(characterVersions)
        .where(and(eq(characterVersions.id, targetVersionId), eq(characterVersions.characterId, charRow.id)))
        .limit(1)
    : await tx
        .select()
        .from(characterVersions)
        .where(eq(characterVersions.characterId, charRow.id))
        .orderBy(desc(characterVersions.version))
        .limit(1);

  if (!verRow) return null;

  const slotRows = await tx
    .select({
      slot: characterReferenceSlots.slot,
      assetId: characterReferenceSlots.assetId,
      notes: characterReferenceSlots.notes,
    })
    .from(characterReferenceSlots)
    .where(eq(characterReferenceSlots.versionId, verRow.id));

  const snapshot: CharacterHistorySnapshot = {
    identity: verRow.identity,
    appearance: verRow.appearance,
    imageId: verRow.imageId,
    profile: verRow.profile ?? {},
    persona: charRow.persona ?? {},
    slots: slotRows.map((row) => ({
      slot: row.slot,
      assetId: row.assetId,
      notes: row.notes ?? "",
    })),
  };

  const [{ maxVersion }] = await tx
    .select({
      maxVersion: sql<number>`coalesce(max(${characterHistory.versionNumber}), 0)::int`,
    })
    .from(characterHistory)
    .where(eq(characterHistory.characterId, charRow.id));

  const nextNumber = (maxVersion ?? 0) + 1;
  const [inserted] = await tx
    .insert(characterHistory)
    .values({
      characterId: charRow.id,
      versionNumber: nextNumber,
      changeType: input.changeType,
      summary: (input.summary ?? "").trim().slice(0, 200),
      actorUserId: input.actorUserId,
      snapshot,
    })
    .returning({ id: characterHistory.id, versionNumber: characterHistory.versionNumber });

  if (nextNumber > MAX_HISTORY_ENTRIES) {
    const keepRows = await tx
      .select({ id: characterHistory.id })
      .from(characterHistory)
      .where(eq(characterHistory.characterId, charRow.id))
      .orderBy(desc(characterHistory.versionNumber))
      .limit(MAX_HISTORY_ENTRIES);
    const keepIds = keepRows.map((row) => row.id);
    if (keepIds.length > 0) {
      await tx
        .delete(characterHistory)
        .where(and(eq(characterHistory.characterId, charRow.id), notInArray(characterHistory.id, keepIds)));
    }
  }

  return inserted;
}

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
          voiceProfileVersionId: line.voiceProfileVersionId,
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

export function toRelationshipSnapshotItem(row: typeof characterRelationships.$inferSelect): RelationshipItem {
  return {
    id: row.id,
    universeId: row.universeId,
    sourceCharacterId: row.sourceCharacterId,
    targetCharacterId: row.targetCharacterId,
    label: row.label,
    reverseLabel: row.reverseLabel,
    category: row.category,
    direction: row.direction,
    status: row.status,
    strength: row.strength,
    description: row.description,
    storyLinks: Array.isArray(row.storyLinks) ? row.storyLinks : [],
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toConnectionSnapshotItem(row: typeof locationConnections.$inferSelect): LocationConnectionItem {
  return {
    id: row.id,
    universeId: row.universeId,
    sourceLocationId: row.sourceLocationId,
    targetLocationId: row.targetLocationId,
    label: row.label,
    reverseLabel: row.reverseLabel,
    category: row.category,
    direction: row.direction,
    status: row.status,
    travelTime: row.travelTime,
    description: row.description,
    storyLinks: Array.isArray(row.storyLinks) ? row.storyLinks : [],
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function ensureRelationshipMapBaseline(
  tx: Transaction,
  universeId: string,
  actorUserId: string | null,
) {
  if (await hasEntityHistory(tx, "relationship_map", universeId)) return;
  await recordRelationshipMapSnapshot(tx, {
    universeId,
    actorUserId,
    changeType: "created",
  });
}

export async function recordRelationshipMapSnapshot(
  tx: Transaction,
  input: {
    universeId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
    coalesceWindowMs?: number;
  },
) {
  const [relRows, charRows] = await Promise.all([
    tx
      .select()
      .from(characterRelationships)
      .where(eq(characterRelationships.universeId, input.universeId))
      .orderBy(asc(characterRelationships.createdAt), asc(characterRelationships.id)),
    tx
      .select({ id: characters.id, graphX: characters.graphX, graphY: characters.graphY })
      .from(characters)
      .where(eq(characters.universeId, input.universeId)),
  ]);

  const positions: GraphPositionRecord = {};
  for (const ch of charRows) {
    positions[ch.id] = { x: ch.graphX, y: ch.graphY };
  }

  const snapshot: RelationshipMapHistorySnapshot = {
    relationships: relRows.map(toRelationshipSnapshotItem),
    positions,
  };

  return insertEntitySnapshot(tx, {
    universeId: input.universeId,
    entityType: "relationship_map",
    entityId: input.universeId,
    changeType: input.changeType,
    summary: input.summary,
    actorUserId: input.actorUserId,
    snapshot,
    coalesceWindowMs: input.coalesceWindowMs,
  });
}

export async function ensurePlaceMapBaseline(
  tx: Transaction,
  universeId: string,
  actorUserId: string | null,
) {
  if (await hasEntityHistory(tx, "place_map", universeId)) return;
  await recordPlaceMapSnapshot(tx, {
    universeId,
    actorUserId,
    changeType: "created",
  });
}

export async function recordPlaceMapSnapshot(
  tx: Transaction,
  input: {
    universeId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
    coalesceWindowMs?: number;
  },
) {
  const [connRows, locRows] = await Promise.all([
    tx
      .select()
      .from(locationConnections)
      .where(eq(locationConnections.universeId, input.universeId))
      .orderBy(asc(locationConnections.createdAt), asc(locationConnections.id)),
    tx
      .select({ id: locations.id, mapX: locations.mapX, mapY: locations.mapY })
      .from(locations)
      .where(eq(locations.universeId, input.universeId)),
  ]);

  const positions: GraphPositionRecord = {};
  for (const loc of locRows) {
    positions[loc.id] = { x: loc.mapX, y: loc.mapY };
  }

  const snapshot: PlaceMapHistorySnapshot = {
    connections: connRows.map(toConnectionSnapshotItem),
    positions,
  };

  return insertEntitySnapshot(tx, {
    universeId: input.universeId,
    entityType: "place_map",
    entityId: input.universeId,
    changeType: input.changeType,
    summary: input.summary,
    actorUserId: input.actorUserId,
    snapshot,
    coalesceWindowMs: input.coalesceWindowMs,
  });
}

export async function ensureAssetBaseline(
  tx: Transaction,
  assetId: string,
  actorUserId: string | null,
) {
  if (await hasEntityHistory(tx, "asset", assetId)) return;
  await recordAssetSnapshot(tx, {
    assetId,
    actorUserId,
    changeType: "created",
  });
}

export async function recordAssetSnapshot(
  tx: Transaction,
  input: {
    assetId: string;
    actorUserId: string | null;
    changeType: EntityHistoryChangeType;
    summary?: string;
  },
) {
  const [asset] = await tx
    .select()
    .from(storedImages)
    .where(and(eq(storedImages.id, input.assetId), isNotNull(storedImages.readyAt)))
    .limit(1);
  if (!asset) return null;

  const snapshot: AssetHistorySnapshot = {
    title: asset.title,
    folder: asset.folder,
    tags: Array.isArray(asset.tags) ? asset.tags : [],
    originPrompt: asset.originPrompt,
    originProvider: asset.originProvider,
    parentAssetId: asset.parentAssetId ?? null,
    archived: Boolean(asset.archivedAt),
    approved: Boolean(asset.approvedAt),
  };

  return insertEntitySnapshot(tx, {
    universeId: asset.universeId,
    entityType: "asset",
    entityId: asset.id,
    changeType: input.changeType,
    summary: input.summary ?? asset.title,
    actorUserId: input.actorUserId,
    snapshot,
  });
}
