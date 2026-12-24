import "server-only";
import { and, asc, count, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { characters, characterVersions, referenceSlots, characterReferenceSlots, locations, locationVersions, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import type { characterInput, characterVersionInput, locationInput, locationVersionInput } from "./schemas";

import { checkCharacter, checkLinks, invalidReference } from "./links";
import { normalizeCharacterPersona } from "./persona";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";

export async function listReferences(ownerId: string, universeId: string) {
  const db = getDatabase();
  await getUniverse(ownerId, universeId);
  const [characterRows, locationRows] = await Promise.all([
    db.select({ character: characters, version: characterVersions }).from(characters).innerJoin(characterVersions, eq(characters.id, characterVersions.characterId))
      .innerJoin(universes, eq(characters.universeId, universes.id)).where(and(
        eq(characters.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt),
      )).orderBy(characters.createdAt, characterVersions.version),
    db.select({ location: locations, version: locationVersions }).from(locations).innerJoin(locationVersions, eq(locations.id, locationVersions.locationId))
      .innerJoin(universes, eq(locations.universeId, universes.id)).where(and(
        eq(locations.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt),
      )).orderBy(locations.createdAt, locationVersions.version),
  ]);

  const slots = characterRows.length ? await db.select().from(characterReferenceSlots)
    .where(inArray(characterReferenceSlots.versionId, characterRows.map(({ version }) => version.id))) : [];
  const byVersion = Map.groupBy(slots, ({ versionId }) => versionId);
  return {
    characters: characterRows.map(({ character, version }) => ({
      id: character.id,
      name: character.name,
      persona: normalizeCharacterPersona(character.persona),
      personaRevision: character.personaRevision,
      graphX: character.graphX,
      graphY: character.graphY,
      ...referenceVersion(version),
      profile: version.profile,
      identity: version.identity,
      appearance: version.appearance,
      slots: byVersion.get(version.id) ?? [],
      imageId: version.imageId,
    })),
    locations: locationRows.map(({ location, version }) => ({
      id: location.id,
      name: location.name,
      placeProfile: normalizePlaceProfile(location.placeProfile),
      placeRevision: location.placeRevision,
      mapX: location.mapX,
      mapY: location.mapY,
      ...referenceVersion(version),
      details: version.details,
      description: version.description,
      imageId: version.imageId,
    })),
  };
}

export const characterBrowseQuery = z.object({ q: z.string().trim().max(120).default(""), cursor: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(24) });
export type CharacterBrowseQuery = z.output<typeof characterBrowseQuery>;

export async function browseCharacterPage(ownerId: string, universeId: string, query: CharacterBrowseQuery) {
  const db = getDatabase();
  await getUniverse(ownerId, universeId);
  const latestIdentity = sql<string>`coalesce((select cv.identity from character_versions cv where cv.character_id = ${characters.id} order by cv.version_no desc limit 1), '')`;
  const latestRole = sql<string>`coalesce((select cv.profile->>'role' from character_versions cv where cv.character_id = ${characters.id} order by cv.version_no desc limit 1), '')`;
  const term = query.q.replace(/[\\%_]/g, "\\$&");
  const where = and(eq(characters.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt), query.q
    ? or(ilike(characters.name, `%${term}%`), ilike(latestIdentity, `%${term}%`), ilike(latestRole, `%${term}%`)) : undefined);
  const totalRows = await db.select({ value: count() }).from(characters)
    .innerJoin(universes, eq(characters.universeId, universes.id)).where(where);
  const cursorWhere = query.cursor ? sql`(${characters.createdAt}, ${characters.id}) > (
    select cursor_character.created_at, cursor_character.id from characters cursor_character
    where cursor_character.id = ${query.cursor} and cursor_character.universe_id = ${universeId}
    limit 1
  )` : undefined;
  const rows = await db.select({ id: characters.id }).from(characters).innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(where, cursorWhere)).orderBy(asc(characters.createdAt), asc(characters.id)).limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  return { ids: page.map((row) => row.id), total: totalRows[0]?.value ?? 0, nextCursor: rows.length > query.limit ? page.at(-1)?.id ?? null : null };
}

function referenceVersion(value: { id: string; version: number; revision: number; approvedAt: Date | null }) {
  return { revision: value.revision, versionId: value.id, version: value.version, approvedAt: value.approvedAt };
}

export async function createCharacter(ownerId: string, universeId: string, input: z.infer<typeof characterInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(characters).where(eq(characters.universeId, universeId));
    enforceCount(used, limits.characters);
    const [{ id }] = await tx.insert(characters).values({ universeId, name: input.name }).returning({ id: characters.id });
    await checkCharacter(tx, universeId, id, input);
    const [version] = await tx.insert(characterVersions).values({
      profile: input.profile,
      characterId: id, version: 1, identity: input.identity, appearance: input.appearance, imageId: input.imageId,
    }).returning();
    await writeSlots(tx, version.id, input.slots);
    return { id, name: input.name, ...referenceVersion(version) };
  }, true);
}

export async function createLocation(ownerId: string, universeId: string, input: z.infer<typeof locationInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(locations).where(eq(locations.universeId, universeId));
    enforceCount(used, limits.locations);
    await assertImage(tx, projectOwnerId, universeId, input.imageId);
    await checkLinks(tx, universeId, { locations: [input.details?.parentLocationId], regionId: input.details?.regionId });
    const [{ id }] = await tx.insert(locations).values({ universeId, name: input.name }).returning({ id: locations.id });
    const [version] = await tx.insert(locationVersions).values({
      locationId: id, version: 1, details: input.details, description: input.description, imageId: input.imageId,
    }).returning();
    return { id, name: input.name, ...referenceVersion(version) };
  }, true);
}

async function assertImage(tx: Transaction, ownerId: string, universeId: string, id: string | null) {
  if (id === null) return;
  const [image] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
    eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId), eq(storedImages.id, id),
    isNotNull(storedImages.readyAt), isNotNull(storedImages.approvedAt),
    isNull(storedImages.archivedAt), eq(storedImages.assetType, "image"),
  ));
  if (!image) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
}

export async function addCharacterVersion(ownerId: string, id: string, input: z.infer<typeof characterVersionInput>) {
  const [parent] = await getDatabase().select({ universeId: characters.universeId }).from(characters)
    .innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(eq(characters.id, id), universeAccessCondition(ownerId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, parent.universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(characterVersions).where(eq(characterVersions.characterId, id));
    enforceCount(used, limits.versions);
    await checkCharacter(tx, parent.universeId, id, input);
    const { slots, ...fields } = input;
    const [version] = await tx.insert(characterVersions)
      .values({ ...fields, characterId: id, version: used + 1 }).returning();
    await writeSlots(tx, version.id, slots);
    return referenceVersion(version);
  }, true);
}

export async function addLocationVersion(ownerId: string, id: string, input: z.infer<typeof locationVersionInput>) {
  const [parent] = await getDatabase().select({ universeId: locations.universeId }).from(locations)
    .innerJoin(universes, eq(locations.universeId, universes.id))
    .where(and(eq(locations.id, id), universeAccessCondition(ownerId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, parent.universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(locationVersions).where(eq(locationVersions.locationId, id));
    enforceCount(used, limits.versions);
    await assertImage(tx, projectOwnerId, parent.universeId, input.imageId);
    if (id === input.details?.parentLocationId) throw invalidReference();
    await checkLinks(tx, parent.universeId, { locations: [input.details?.parentLocationId], regionId: input.details?.regionId });
    const [version] = await tx.insert(locationVersions)
      .values({ ...input, locationId: id, version: used + 1 }).returning();
    return referenceVersion(version);
  }, true);
}

export async function approveCharacter(ownerId: string, versionId: string, revision?: number) {
  const [entry] = await getDatabase().select({ universeId: characters.universeId }).from(characterVersions)
    .innerJoin(characters, eq(characterVersions.characterId, characters.id))
    .innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    const [draft] = await tx.select().from(characterVersions).where(eq(characterVersions.id, versionId));
    if (!draft || (revision !== undefined && revision !== draft.revision)) throw conflict();
    if (!draft.approvedAt) {
      const slots = await tx.select().from(characterReferenceSlots).where(eq(characterReferenceSlots.versionId, versionId));
      await checkCharacter(tx, entry.universeId, draft.characterId, {
        ...draft, slots: Object.fromEntries(slots.map((slot) => [slot.slot, slot.assetId])),
      });
      await tx.update(characterVersions).set({ approvedAt: new Date() }).where(eq(characterVersions.id, versionId));
    }
    return { id: versionId, approved: true };
  });
}

export async function approveLocation(ownerId: string, versionId: string, revision?: number) {
  const [entry] = await getDatabase().select({ universeId: locations.universeId }).from(locationVersions)
    .innerJoin(locations, eq(locationVersions.locationId, locations.id))
    .innerJoin(universes, eq(locations.universeId, universes.id))
    .where(and(eq(locationVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    const [draft] = await tx.select().from(locationVersions).where(eq(locationVersions.id, versionId));
    if (!draft || (revision !== undefined && revision !== draft.revision)) throw conflict();
    if (!draft.approvedAt) {
      await checkLinks(tx, entry.universeId, {
        locations: [draft.details.parentLocationId], regionId: draft.details.regionId, media: { image: [draft.imageId] },
      });
      await tx.update(locationVersions).set({ approvedAt: new Date() }).where(eq(locationVersions.id, versionId));
    }
    return { id: versionId, approved: true };
  });
}

export async function assertApprovedReference(
  tx: Transaction, universeId: string, kind: "character" | "location", id: string,
) {
  const [entry] = kind === "character"
    ? await tx.select({ id: characterVersions.id }).from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId)).where(and(
        eq(characterVersions.id, id), eq(characters.universeId, universeId), isNotNull(characterVersions.approvedAt),
      ))
    : await tx.select({ id: locationVersions.id }).from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId)).where(and(
        eq(locationVersions.id, id), eq(locations.universeId, universeId), isNotNull(locationVersions.approvedAt),
      ));
  if (!entry) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
}

export async function setCharacterReferenceSlot(
  ownerId: string,
  versionId: string,
  slot: typeof characterReferenceSlots.$inferInsert.slot,
  assetId: string | null,
  notes?: string,
) {
  const [entry] = await getDatabase().select({ universeId: characters.universeId }).from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const project = await getUniverse(ownerId, entry.universeId);
  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    const [draft] = await tx.select({ approvedAt: characterVersions.approvedAt }).from(characterVersions)
      .where(eq(characterVersions.id, versionId));
    if (!draft || draft.approvedAt) throw new ApiError(409, "VERSION_APPROVED", "errors.revisionConflict");
    if (assetId) {
      await assertImage(tx, project.ownerUserId, entry.universeId, assetId);
      const safeNotes = (notes ?? "").trim().slice(0, 500);
      await tx.insert(characterReferenceSlots).values({ versionId, slot, assetId, notes: safeNotes }).onConflictDoUpdate({
        target: [characterReferenceSlots.versionId, characterReferenceSlots.slot],
        set: { assetId, ...(notes !== undefined ? { notes: safeNotes } : {}) },
      });
    } else {
      await tx.delete(characterReferenceSlots).where(and(eq(characterReferenceSlots.versionId, versionId), eq(characterReferenceSlots.slot, slot)));
    }
    await tx.update(characterVersions).set({ revision: sql`${characterVersions.revision} + 1` }).where(eq(characterVersions.id, versionId));
    return { slot, assetId, notes: notes ?? "" };
  });
}

type CharacterDraft = z.infer<typeof characterVersionInput>;
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

async function writeSlots(tx: Transaction, versionId: string, slots: CharacterDraft["slots"]) {
  if (!slots) return;
  const rows = referenceSlots.flatMap((slot) => {
    const assetId = slots[slot];
    return assetId ? [{ versionId, slot, assetId }] : [];
  });
  await tx.delete(characterReferenceSlots).where(eq(characterReferenceSlots.versionId, versionId));
  if (rows.length) await tx.insert(characterReferenceSlots).values(rows);
}

export async function editCharacterDraft(actorId: string, versionId: string, input: CharacterDraft & { revision: number }) {
  const [parent] = await getDatabase().select({ id: characters.id, project: characters.universeId }).from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(actorId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(actorId, parent.project, async (tx) => {
    await checkCharacter(tx, parent.project, parent.id, input);
    const { revision, slots, ...fields } = input;
    const [updated] = await tx.update(characterVersions).set({ ...fields, revision: revision + 1 }).where(and(
      eq(characterVersions.id, versionId), eq(characterVersions.revision, revision), isNull(characterVersions.approvedAt),
    )).returning();
    if (!updated) throw conflict();
    await writeSlots(tx, versionId, slots);
    return referenceVersion(updated);
  });
}

export async function editLocationDraft(actorId: string, versionId: string, input: z.infer<typeof locationVersionInput> & { revision: number }) {
  const [parent] = await getDatabase().select({ id: locations.id, project: locations.universeId }).from(locationVersions)
    .innerJoin(locations, eq(locations.id, locationVersions.locationId))
    .innerJoin(universes, eq(universes.id, locations.universeId))
    .where(and(eq(locationVersions.id, versionId), universeAccessCondition(actorId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(actorId, parent.project, async (tx) => {
    if (parent.id === input.details?.parentLocationId) throw invalidReference();
    await checkLinks(tx, parent.project, { locations: [input.details?.parentLocationId], regionId: input.details?.regionId, media: { image: [input.imageId] } });
    const [updated] = await tx.update(locationVersions).set({ ...input, revision: input.revision + 1 }).where(and(
      eq(locationVersions.id, versionId), eq(locationVersions.revision, input.revision), isNull(locationVersions.approvedAt),
    )).returning();
    if (!updated) throw conflict();
    return referenceVersion(updated);
  });
}
