import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { characters, locationConnections, locations, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { recordLocationSnapshot } from "@/modules/history/entity-history";
import { ensurePlaceMapBaseline, recordPlaceMapSnapshot } from "@/modules/history/graph-asset-history";
import type { Transaction } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import {
  normalizePlaceProfile,
  placeProfileSchema,
  type LocationConnectionInput,
  type LocationConnectionItem,
  type LocationConnectionUpdate,
  type PlaceMapLayoutInput,
  type PlaceProfileUpdateInput,
} from "./place-contracts";

const invalidRef = () => new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

function toConnectionItem(row: typeof locationConnections.$inferSelect): LocationConnectionItem {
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

async function assertUniverseLocations(tx: Transaction, universeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select({ id: locations.id }).from(locations)
    .where(and(eq(locations.universeId, universeId), inArray(locations.id, unique)));
  if (rows.length !== unique.length) throw invalidRef();
}

async function assertUniverseCharacters(tx: Transaction, universeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select({ id: characters.id }).from(characters)
    .where(and(eq(characters.universeId, universeId), inArray(characters.id, unique)));
  if (rows.length !== unique.length) throw invalidRef();
}

async function assertUniverseStories(tx: Transaction, universeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx.select({ id: stories.id }).from(stories)
    .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt), inArray(stories.id, unique)));
  if (rows.length !== unique.length) throw invalidRef();
}

export async function listLocationConnections(actorId: string, universeId: string): Promise<LocationConnectionItem[]> {
  await getUniverse(actorId, universeId);
  const rows = await getDatabase().select().from(locationConnections)
    .where(eq(locationConnections.universeId, universeId))
    .orderBy(asc(locationConnections.createdAt), asc(locationConnections.id));
  return rows.map(toConnectionItem);
}

export async function createLocationConnection(
  actorId: string,
  universeId: string,
  input: LocationConnectionInput,
): Promise<LocationConnectionItem> {
  if (input.sourceLocationId === input.targetLocationId) throw invalidRef();
  return editUniverseContent(actorId, universeId, async (tx) => {
    await assertUniverseLocations(tx, universeId, [input.sourceLocationId, input.targetLocationId]);
    await assertUniverseStories(tx, universeId, input.storyLinks.map((link) => link.storyId));
    await ensurePlaceMapBaseline(tx, universeId, actorId);
    const [created] = await tx.insert(locationConnections).values({
      universeId,
      sourceLocationId: input.sourceLocationId,
      targetLocationId: input.targetLocationId,
      label: input.label,
      reverseLabel: input.reverseLabel,
      category: input.category,
      direction: input.direction,
      status: input.status,
      travelTime: input.travelTime,
      description: input.description,
      storyLinks: input.storyLinks,
    }).returning();
    await recordPlaceMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "connection_created",
      summary: created.label,
    });
    return toConnectionItem(created);
  });
}

export async function updateLocationConnection(
  actorId: string,
  universeId: string,
  connectionId: string,
  input: LocationConnectionUpdate,
): Promise<LocationConnectionItem> {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [existing] = await tx.select().from(locationConnections)
      .where(and(eq(locationConnections.id, connectionId), eq(locationConnections.universeId, universeId)))
      .for("update");
    if (!existing) throw missing();
    if (existing.revision !== input.revision) throw conflict();

    const nextSource = input.sourceLocationId ?? existing.sourceLocationId;
    const nextTarget = input.targetLocationId ?? existing.targetLocationId;
    if (nextSource === nextTarget) throw invalidRef();

    if (input.sourceLocationId !== undefined || input.targetLocationId !== undefined) {
      await assertUniverseLocations(tx, universeId, [nextSource, nextTarget]);
    }
    if (input.storyLinks !== undefined) {
      await assertUniverseStories(tx, universeId, input.storyLinks.map((link) => link.storyId));
    }

    await ensurePlaceMapBaseline(tx, universeId, actorId);
    const [updated] = await tx.update(locationConnections).set({
      sourceLocationId: nextSource,
      targetLocationId: nextTarget,
      label: input.label ?? existing.label,
      reverseLabel: input.reverseLabel ?? existing.reverseLabel,
      category: input.category ?? existing.category,
      direction: input.direction ?? existing.direction,
      status: input.status ?? existing.status,
      travelTime: input.travelTime ?? existing.travelTime,
      description: input.description ?? existing.description,
      storyLinks: input.storyLinks ?? existing.storyLinks,
      revision: existing.revision + 1,
      updatedAt: new Date(),
    }).where(eq(locationConnections.id, connectionId)).returning();
    await recordPlaceMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "connection_edited",
      summary: updated.label,
    });
    return toConnectionItem(updated);
  });
}

export async function deleteLocationConnection(
  actorId: string,
  universeId: string,
  connectionId: string,
) {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const [existing] = await tx.select({ id: locationConnections.id, label: locationConnections.label })
      .from(locationConnections)
      .where(and(eq(locationConnections.id, connectionId), eq(locationConnections.universeId, universeId)))
      .limit(1);
    if (!existing) throw missing();
    await ensurePlaceMapBaseline(tx, universeId, actorId);
    const [deleted] = await tx.delete(locationConnections)
      .where(and(eq(locationConnections.id, connectionId), eq(locationConnections.universeId, universeId)))
      .returning({ id: locationConnections.id });
    if (!deleted) throw missing();
    await recordPlaceMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "connection_deleted",
      summary: existing.label,
    });
    return { id: deleted.id, deleted: true as const };
  });
}

export async function savePlaceMapLayout(
  actorId: string,
  universeId: string,
  input: PlaceMapLayoutInput,
) {
  return editUniverseContent(actorId, universeId, async (tx) => {
    const deduped = Array.from(new Map(input.positions.map((pos) => [pos.locationId, pos])).values());
    await assertUniverseLocations(tx, universeId, deduped.map((pos) => pos.locationId));
    await ensurePlaceMapBaseline(tx, universeId, actorId);
    for (const pos of deduped) {
      await tx.update(locations)
        .set({ mapX: pos.x, mapY: pos.y })
        .where(and(eq(locations.id, pos.locationId), eq(locations.universeId, universeId)));
    }
    await recordPlaceMapSnapshot(tx, {
      universeId,
      actorUserId: actorId,
      changeType: "layout_saved",
      coalesceWindowMs: 12_000,
    });
    return { updated: deduped.length };
  });
}

export async function updatePlaceProfile(
  actorId: string,
  locationId: string,
  input: PlaceProfileUpdateInput,
) {
  const [parent] = await getDatabase()
    .select({ id: locations.id, universeId: locations.universeId })
    .from(locations)
    .innerJoin(universes, eq(locations.universeId, universes.id))
    .where(and(eq(locations.id, locationId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!parent) throw missing();

  return editUniverseContent(actorId, parent.universeId, async (tx) => {
    const [existing] = await tx.select({
      id: locations.id,
      name: locations.name,
      placeRevision: locations.placeRevision,
    }).from(locations)
      .where(and(eq(locations.id, locationId), eq(locations.universeId, parent.universeId)))
      .for("update");
    if (!existing) throw missing();
    if (existing.placeRevision !== input.revision) throw conflict();

    const normalized = normalizePlaceProfile(placeProfileSchema.parse(input.profile));
    await assertUniverseCharacters(tx, parent.universeId, normalized.linkedCharacterIds);
    await assertUniverseStories(tx, parent.universeId, normalized.linkedStoryIds);

    const [updated] = await tx.update(locations).set({
      name: input.name ?? existing.name,
      placeProfile: normalized,
      placeRevision: existing.placeRevision + 1,
    }).where(eq(locations.id, locationId)).returning({
      id: locations.id,
      name: locations.name,
      placeProfile: locations.placeProfile,
      placeRevision: locations.placeRevision,
    });

    await recordLocationSnapshot(tx, {
      locationId,
      actorUserId: actorId,
      changeType: "profile_edited",
    });

    return {
      id: updated.id,
      name: updated.name,
      placeProfile: normalizePlaceProfile(updated.placeProfile),
      placeRevision: updated.placeRevision,
    };
  });
}
