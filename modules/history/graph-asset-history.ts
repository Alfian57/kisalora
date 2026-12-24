import "server-only";
import { and, asc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  characterRelationships,
  characters,
  entityHistory,
  locationConnections,
  locations,
  storedImages,
  stories,
  storyTimelines,
  timelineCheckpoints,
  type EntityHistoryChangeType,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { RelationshipItem } from "@/modules/story/relationship-contracts";
import { editUniverseContent } from "@/modules/universe/service";
import type { LocationConnectionItem } from "@/modules/world/place-contracts";
import { assertEntityAccess, hasEntityHistory, insertEntitySnapshot } from "./entity-history";

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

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

function toRelationshipSnapshotItem(row: typeof characterRelationships.$inferSelect): RelationshipItem {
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

function toConnectionSnapshotItem(row: typeof locationConnections.$inferSelect): LocationConnectionItem {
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

export async function restoreRelationshipMapHistory(
  actorId: string,
  universeId: string,
  historyId: string,
) {
  await assertEntityAccess(actorId, "relationship_map", universeId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "relationship_map"),
        eq(entityHistory.entityId, universeId),
      ))
      .limit(1);
    if (!target) throw missing();

    const snap = target.snapshot as unknown as RelationshipMapHistorySnapshot;
    const [charRows, storyRows] = await Promise.all([
      tx.select({ id: characters.id }).from(characters).where(eq(characters.universeId, universeId)),
      tx.select({ id: stories.id }).from(stories).where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt))),
    ]);
    const validCharIds = new Set(charRows.map((row) => row.id));
    const validStoryIds = new Set(storyRows.map((row) => row.id));

    await tx.delete(characterRelationships).where(eq(characterRelationships.universeId, universeId));

    const now = new Date();
    const candidateRels = Array.isArray(snap.relationships) ? snap.relationships : [];
    for (const rel of candidateRels) {
      if (
        !validCharIds.has(rel.sourceCharacterId)
        || !validCharIds.has(rel.targetCharacterId)
        || rel.sourceCharacterId === rel.targetCharacterId
        || !rel.label?.trim()
      ) {
        continue;
      }
      const cleanLinks = Array.isArray(rel.storyLinks)
        ? rel.storyLinks.filter((link) => validStoryIds.has(link.storyId) && typeof link.moment === "string")
        : [];
      await tx.insert(characterRelationships).values({
        id: rel.id,
        universeId,
        sourceCharacterId: rel.sourceCharacterId,
        targetCharacterId: rel.targetCharacterId,
        label: rel.label.trim().slice(0, 80),
        reverseLabel: (rel.reverseLabel ?? "").slice(0, 80),
        category: rel.category,
        direction: rel.direction,
        status: rel.status,
        strength: Math.max(1, Math.min(5, Number(rel.strength) || 3)),
        description: rel.description ?? "",
        storyLinks: cleanLinks,
        revision: Math.max(1, Number(rel.revision) || 1) + 1,
        updatedAt: now,
      });
    }

    const snapPositions = snap.positions && typeof snap.positions === "object" ? snap.positions : {};
    for (const [charId, pos] of Object.entries(snapPositions)) {
      if (!validCharIds.has(charId)) continue;
      await tx
        .update(characters)
        .set({
          graphX: typeof pos?.x === "number" ? Math.round(pos.x) : null,
          graphY: typeof pos?.y === "number" ? Math.round(pos.y) : null,
        })
        .where(and(eq(characters.id, charId), eq(characters.universeId, universeId)));
    }

    const recorded = await recordRelationshipMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
    });

    const [restoredRels, restoredChars] = await Promise.all([
      tx
        .select()
        .from(characterRelationships)
        .where(eq(characterRelationships.universeId, universeId))
        .orderBy(asc(characterRelationships.createdAt), asc(characterRelationships.id)),
      tx
        .select({ id: characters.id, graphX: characters.graphX, graphY: characters.graphY })
        .from(characters)
        .where(eq(characters.universeId, universeId)),
    ]);

    const positions: GraphPositionRecord = {};
    for (const ch of restoredChars) {
      positions[ch.id] = { x: ch.graphX, y: ch.graphY };
    }

    return {
      relationships: restoredRels.map(toRelationshipSnapshotItem),
      positions,
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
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

export async function restorePlaceMapHistory(
  actorId: string,
  universeId: string,
  historyId: string,
) {
  await assertEntityAccess(actorId, "place_map", universeId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "place_map"),
        eq(entityHistory.entityId, universeId),
      ))
      .limit(1);
    if (!target) throw missing();

    const snap = target.snapshot as unknown as PlaceMapHistorySnapshot;
    const [locRows, storyRows] = await Promise.all([
      tx.select({ id: locations.id }).from(locations).where(eq(locations.universeId, universeId)),
      tx.select({ id: stories.id }).from(stories).where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt))),
    ]);
    const validLocIds = new Set(locRows.map((row) => row.id));
    const validStoryIds = new Set(storyRows.map((row) => row.id));

    await tx.delete(locationConnections).where(eq(locationConnections.universeId, universeId));

    const now = new Date();
    const candidateConns = Array.isArray(snap.connections) ? snap.connections : [];
    for (const conn of candidateConns) {
      if (
        !validLocIds.has(conn.sourceLocationId)
        || !validLocIds.has(conn.targetLocationId)
        || conn.sourceLocationId === conn.targetLocationId
        || !conn.label?.trim()
      ) {
        continue;
      }
      const cleanLinks = Array.isArray(conn.storyLinks)
        ? conn.storyLinks.filter((link) => validStoryIds.has(link.storyId) && typeof link.moment === "string")
        : [];
      await tx.insert(locationConnections).values({
        id: conn.id,
        universeId,
        sourceLocationId: conn.sourceLocationId,
        targetLocationId: conn.targetLocationId,
        label: conn.label.trim().slice(0, 80),
        reverseLabel: (conn.reverseLabel ?? "").slice(0, 80),
        category: conn.category,
        direction: conn.direction,
        status: conn.status,
        travelTime: (conn.travelTime ?? "").slice(0, 120),
        description: conn.description ?? "",
        storyLinks: cleanLinks,
        revision: Math.max(1, Number(conn.revision) || 1) + 1,
        updatedAt: now,
      });
    }

    const snapPositions = snap.positions && typeof snap.positions === "object" ? snap.positions : {};
    for (const [locId, pos] of Object.entries(snapPositions)) {
      if (!validLocIds.has(locId)) continue;
      await tx
        .update(locations)
        .set({
          mapX: typeof pos?.x === "number" ? Math.round(pos.x) : null,
          mapY: typeof pos?.y === "number" ? Math.round(pos.y) : null,
        })
        .where(and(eq(locations.id, locId), eq(locations.universeId, universeId)));
    }

    const recorded = await recordPlaceMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
    });

    const [restoredConns, restoredLocs] = await Promise.all([
      tx
        .select()
        .from(locationConnections)
        .where(eq(locationConnections.universeId, universeId))
        .orderBy(asc(locationConnections.createdAt), asc(locationConnections.id)),
      tx
        .select({ id: locations.id, mapX: locations.mapX, mapY: locations.mapY })
        .from(locations)
        .where(eq(locations.universeId, universeId)),
    ]);

    const positions: GraphPositionRecord = {};
    for (const loc of restoredLocs) {
      positions[loc.id] = { x: loc.mapX, y: loc.mapY };
    }

    return {
      connections: restoredConns.map(toConnectionSnapshotItem),
      positions,
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
    };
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

export async function restoreAssetHistory(
  actorId: string,
  assetId: string,
  historyId: string,
) {
  const universeId = await assertEntityAccess(actorId, "asset", assetId);
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [target] = await tx
      .select()
      .from(entityHistory)
      .where(and(
        eq(entityHistory.id, historyId),
        eq(entityHistory.entityType, "asset"),
        eq(entityHistory.entityId, assetId),
      ))
      .limit(1);
    if (!target) throw missing();

    const [current] = await tx
      .select()
      .from(storedImages)
      .where(and(eq(storedImages.id, assetId), eq(storedImages.universeId, universeId), isNotNull(storedImages.readyAt)))
      .limit(1);
    if (!current) throw missing();

    const snap = target.snapshot as unknown as AssetHistorySnapshot;

    if (snap.archived && !current.archivedAt) {
      const reference = JSON.stringify([{ assetId }]);
      const [used] = await tx
        .select({ id: stories.id })
        .from(stories)
        .where(and(
          eq(stories.universeId, universeId),
          isNull(stories.deletedAt),
          sql`(exists (select 1 from ${storyTimelines} where ${storyTimelines.storyId} = ${stories.id}
            and ${storyTimelines.composition}->'clips' @> ${reference}::jsonb)
            or exists (select 1 from ${timelineCheckpoints} where ${timelineCheckpoints.storyId} = ${stories.id}
            and ${timelineCheckpoints.composition}->'clips' @> ${reference}::jsonb))`,
        ))
        .limit(1);
      if (used) throw new ApiError(409, "ASSET_IN_TIMELINE", "production.assetInTimeline");
    }

    let validParentId: string | null = null;
    if (snap.parentAssetId) {
      const [parent] = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(and(
          eq(storedImages.id, snap.parentAssetId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.ownerUserId, current.ownerUserId),
          eq(storedImages.assetType, current.assetType),
          isNotNull(storedImages.readyAt),
          lt(storedImages.createdAt, current.createdAt),
        ))
        .limit(1);
      if (parent) validParentId = parent.id;
    }

    const now = new Date();
    const cleanTags = Array.isArray(snap.tags)
      ? [...new Set(snap.tags.map((item) => String(item).trim().slice(0, 32)).filter(Boolean))].slice(0, 12)
      : [];

    await tx
      .update(storedImages)
      .set({
        title: (snap.title ?? "").slice(0, 120),
        folder: (snap.folder ?? "").slice(0, 80),
        tags: cleanTags,
        originPrompt: (snap.originPrompt ?? "").slice(0, 2000),
        originProvider: (snap.originProvider ?? "").slice(0, 120),
        parentAssetId: validParentId,
        archivedAt: snap.archived ? (current.archivedAt ?? now) : null,
        approvedAt: snap.approved ? (current.approvedAt ?? now) : null,
      })
      .where(and(eq(storedImages.id, assetId), eq(storedImages.universeId, universeId)));

    const recorded = await recordAssetSnapshot(tx, {
      assetId,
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
