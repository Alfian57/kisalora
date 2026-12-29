import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  characters,
  characterVersions,
  entityHistory,
  referenceSlots,
  characterReferenceSlots,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  storedImages,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/http";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import type {
  characterInput,
  characterVersionInput,
  createCharacterVersionInput,
  locationInput,
  locationVersionInput,
} from "./schemas";

import { checkCharacter, checkLinks, invalidReference } from "./links";
import { recordCharacterSnapshot } from "./character-history";
import { recordLocationSnapshot } from "@/modules/history/entity-history";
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
      activeVersionId: character.activeVersionId,
      persona: normalizeCharacterPersona(character.persona),
      personaRevision: character.personaRevision,
      graphX: character.graphX,
      graphY: character.graphY,
      ...referenceVersion(version),
      label: version.label,
      createdAt: version.createdAt.toISOString(),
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

export const characterBrowseQuery = z.object({
  q: z.string().trim().max(120).default(""),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type CharacterBrowseQuery = z.output<typeof characterBrowseQuery>;

export async function browseCharacterPage(ownerId: string, universeId: string, query: CharacterBrowseQuery) {
  const db = getDatabase();
  await getUniverse(ownerId, universeId);
  const latestIdentity = sql<string>`coalesce((select cv.identity from character_versions cv where cv.character_id = ${characters.id} order by (cv.id = ${characters.activeVersionId}) desc, cv.version_no desc limit 1), '')`;
  const latestRole = sql<string>`coalesce((select cv.profile->>'role' from character_versions cv where cv.character_id = ${characters.id} order by (cv.id = ${characters.activeVersionId}) desc, cv.version_no desc limit 1), '')`;
  const term = query.q.replace(/[\\%_]/g, "\\$&");
  const where = and(eq(characters.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt), query.q
    ? or(ilike(characters.name, `%${term}%`), ilike(latestIdentity, `%${term}%`), ilike(latestRole, `%${term}%`)) : undefined);
  const totalRows = await db.select({ value: count() }).from(characters)
    .innerJoin(universes, eq(characters.universeId, universes.id)).where(where);
  const total = totalRows[0]?.value ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const useCursor = Boolean(query.cursor && !query.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, query.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * query.limit;

  const cursorWhere = useCursor && query.cursor ? sql`(${characters.createdAt}, ${characters.id}) > (
    select cursor_character.created_at, cursor_character.id from characters cursor_character
    where cursor_character.id = ${query.cursor} and cursor_character.universe_id = ${universeId}
    limit 1
  )` : undefined;
  const rows = await db.select({ id: characters.id }).from(characters).innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(where, cursorWhere)).orderBy(asc(characters.createdAt), asc(characters.id)).limit(query.limit + 1).offset(offset);
  const page = rows.slice(0, query.limit);
  return {
    ids: page.map((row) => row.id),
    total,
    page: currentPage,
    totalPages,
    limit: query.limit,
    nextCursor: rows.length > query.limit ? page.at(-1)?.id ?? null : null,
  };
}

function referenceVersion(value: { id: string; version: number; revision: number; approvedAt: Date | null }) {
  return { revision: value.revision, versionId: value.id, version: value.version, approvedAt: value.approvedAt };
}

function normalizePrimaryAndRefs<T extends { referenceImageIds?: string[] }>(
  imageId: string | null,
  container?: T,
): { imageId: string | null; container: T | undefined; allImageIds: string[] } {
  if (!container || container.referenceImageIds === undefined) {
    return { imageId, container, allImageIds: imageId ? [imageId] : [] };
  }
  const unique = [...new Set(container.referenceImageIds.filter(Boolean))].slice(0, 6);
  const nextContainer = { ...container } as T;
  if (unique.length > 0) nextContainer.referenceImageIds = unique;
  else delete nextContainer.referenceImageIds;
  return {
    imageId: unique[0] ?? null,
    container: nextContainer,
    allImageIds: unique,
  };
}

export async function createCharacter(
  ownerId: string,
  universeId: string,
  input: Omit<z.infer<typeof characterInput>, "label"> & { label?: string },
) {
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(characters).where(eq(characters.universeId, universeId));
    enforceCount(used, limits.characters);
    const normalized = normalizePrimaryAndRefs(input.imageId, input.profile);
    const nextInput = { ...input, imageId: normalized.imageId, profile: normalized.container };
    const [{ id }] = await tx.insert(characters).values({ universeId, name: input.name }).returning({ id: characters.id });
    await checkCharacter(tx, universeId, id, nextInput);
    const now = new Date();
    const [version] = await tx.insert(characterVersions).values({
      profile: nextInput.profile,
      label: input.label ?? "",
      characterId: id,
      version: 1,
      identity: input.identity,
      appearance: input.appearance,
      imageId: nextInput.imageId,
      approvedAt: now,
    }).returning();
    await tx.update(characters).set({ activeVersionId: version.id }).where(eq(characters.id, id));
    await writeSlots(tx, version.id, input.slots, input.slotNotes);
    await recordCharacterSnapshot(tx, {
      characterId: id,
      actorUserId: ownerId,
      changeType: "created",
      versionId: version.id,
    });
    return { id, name: input.name, ...referenceVersion(version), label: version.label, activeVersionId: version.id };
  }, true);
}

export async function createLocation(ownerId: string, universeId: string, input: z.infer<typeof locationInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(locations).where(eq(locations.universeId, universeId));
    enforceCount(used, limits.locations);
    const normalized = normalizePrimaryAndRefs(input.imageId, input.details);
    await assertImages(tx, projectOwnerId, universeId, normalized.allImageIds);
    await checkLinks(tx, universeId, { locations: [normalized.container?.parentLocationId], regionId: normalized.container?.regionId });
    const [{ id }] = await tx.insert(locations).values({ universeId, name: input.name }).returning({ id: locations.id });
    const [version] = await tx.insert(locationVersions).values({
      locationId: id, version: 1, details: normalized.container, description: input.description, imageId: normalized.imageId, approvedAt: new Date(),
    }).returning();
    await recordLocationSnapshot(tx, {
      locationId: id,
      actorUserId: ownerId,
      changeType: "created",
      versionId: version.id,
    });
    return { id, name: input.name, ...referenceVersion(version) };
  }, true);
}

async function assertImage(tx: Transaction, ownerId: string, universeId: string, id: string | null) {
  if (id === null) return;
  await assertImages(tx, ownerId, universeId, [id]);
}

async function assertImages(tx: Transaction, ownerId: string, universeId: string, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return;
  const rows = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
    eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId), inArray(storedImages.id, unique),
    isNotNull(storedImages.readyAt), isNotNull(storedImages.approvedAt),
    isNull(storedImages.archivedAt), eq(storedImages.assetType, "image"),
  ));
  if (rows.length !== unique.length) throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
}

export async function addCharacterVersion(
  ownerId: string,
  id: string,
  input: Omit<z.infer<typeof createCharacterVersionInput>, "activate"> & { activate?: boolean },
) {
  const [parent] = await getDatabase().select({ universeId: characters.universeId }).from(characters)
    .innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(eq(characters.id, id), universeAccessCondition(ownerId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, parent.universeId, async (tx, limits) => {
    const [{ used, maxNo }] = await tx
      .select({
        used: count(),
        maxNo: sql<number>`coalesce(max(${characterVersions.version}), 0)::int`,
      })
      .from(characterVersions)
      .where(eq(characterVersions.characterId, id));
    enforceCount(used, limits.versions);
    const normalized = normalizePrimaryAndRefs(input.imageId, input.profile);
    const nextInput = { ...input, imageId: normalized.imageId, profile: normalized.container };
    await checkCharacter(tx, parent.universeId, id, nextInput);
    const { slots, slotNotes, activate, ...fields } = nextInput;
    const now = new Date();
    const [version] = await tx.insert(characterVersions)
      .values({ ...fields, characterId: id, version: maxNo + 1, approvedAt: now }).returning();
    await writeSlots(tx, version.id, slots, slotNotes);
    if (activate !== false) {
      await tx.update(characters).set({ activeVersionId: version.id }).where(eq(characters.id, id));
    }
    return { ...referenceVersion(version), label: version.label, activated: activate !== false };
  }, true);
}

export async function addLocationVersion(ownerId: string, id: string, input: z.infer<typeof locationVersionInput>) {
  const [parent] = await getDatabase().select({ universeId: locations.universeId }).from(locations)
    .innerJoin(universes, eq(locations.universeId, universes.id))
    .where(and(eq(locations.id, id), universeAccessCondition(ownerId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, parent.universeId, async (tx, limits, projectOwnerId) => {
    const [{ used, maxNo }] = await tx.select({
      used: count(),
      maxNo: sql<number>`coalesce(max(${locationVersions.version}), 0)::int`,
    }).from(locationVersions).where(eq(locationVersions.locationId, id));
    enforceCount(used, limits.versions);
    const normalized = normalizePrimaryAndRefs(input.imageId, input.details);
    await assertImages(tx, projectOwnerId, parent.universeId, normalized.allImageIds);
    if (id === normalized.container?.parentLocationId) throw invalidReference();
    await checkLinks(tx, parent.universeId, { locations: [normalized.container?.parentLocationId], regionId: normalized.container?.regionId });
    const [version] = await tx.insert(locationVersions)
      .values({ ...input, imageId: normalized.imageId, details: normalized.container, locationId: id, version: maxNo + 1, approvedAt: new Date() }).returning();
    await recordLocationSnapshot(tx, {
      locationId: id,
      actorUserId: ownerId,
      changeType: "edited",
      versionId: version.id,
    });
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
        locations: [draft.details.parentLocationId],
        regionId: draft.details.regionId,
        media: { image: [draft.imageId, ...(draft.details.referenceImageIds ?? [])] },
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
  const [entry] = await getDatabase()
    .select({ universeId: characters.universeId, characterId: characters.id })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const project = await getUniverse(ownerId, entry.universeId);
  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    const [existing] = await tx.select({ id: characterVersions.id }).from(characterVersions)
      .where(eq(characterVersions.id, versionId));
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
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
    await recordCharacterSnapshot(tx, {
      characterId: entry.characterId,
      actorUserId: ownerId,
      changeType: "gallery_updated",
      summary: slot,
      versionId,
    });
    return { slot, assetId, notes: notes ?? "" };
  });
}

type CharacterDraft = z.infer<typeof characterVersionInput>;
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

async function writeSlots(
  tx: Transaction,
  versionId: string,
  slots: CharacterDraft["slots"],
  slotNotes?: CharacterDraft["slotNotes"],
) {
  if (!slots) return;
  const existing = await tx
    .select({ slot: characterReferenceSlots.slot, notes: characterReferenceSlots.notes })
    .from(characterReferenceSlots)
    .where(eq(characterReferenceSlots.versionId, versionId));
  const prevNotes = new Map(existing.map((row) => [row.slot, row.notes]));
  const rows = referenceSlots.flatMap((slot) => {
    const assetId = slots[slot];
    if (!assetId) return [];
    const notes = slotNotes?.[slot] ?? prevNotes.get(slot) ?? "";
    return [{ versionId, slot, assetId, notes }];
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
    const normalized = normalizePrimaryAndRefs(input.imageId, input.profile);
    const nextInput = { ...input, imageId: normalized.imageId, profile: normalized.container };
    await checkCharacter(tx, parent.project, parent.id, nextInput);
    const { revision, slots, slotNotes, ...fields } = nextInput;
    const now = new Date();
    const [updated] = await tx
      .update(characterVersions)
      .set({
        ...fields,
        approvedAt: sql`coalesce(${characterVersions.approvedAt}, ${now})`,
        revision: revision + 1,
      })
      .where(and(eq(characterVersions.id, versionId), eq(characterVersions.revision, revision)))
      .returning();
    if (!updated) throw conflict();
    await writeSlots(tx, versionId, slots, slotNotes);
    await recordCharacterSnapshot(tx, {
      characterId: parent.id,
      actorUserId: actorId,
      changeType: "profile_edited",
      versionId,
    });
    return { ...referenceVersion(updated), label: updated.label };
  });
}

export async function activateCharacterVersion(actorId: string, characterId: string, versionId: string) {
  const [entry] = await getDatabase()
    .select({ universeId: characters.universeId })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(
      and(
        eq(characters.id, characterId),
        eq(characterVersions.id, versionId),
        universeAccessCondition(actorId),
      ),
    );
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [charRow] = await tx
      .select({ id: characters.id })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.universeId, entry.universeId)))
      .for("update");
    const [verRow] = charRow
      ? await tx
          .select()
          .from(characterVersions)
          .where(and(eq(characterVersions.id, versionId), eq(characterVersions.characterId, characterId)))
          .for("update")
      : [];
    if (!charRow || !verRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const slotRows = await tx
      .select({ slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.versionId, versionId));
    const slotsMap = Object.fromEntries(slotRows.map((row) => [row.slot, row.assetId]));
    await checkCharacter(tx, entry.universeId, characterId, {
      profile: verRow.profile,
      slots: slotsMap,
      imageId: verRow.imageId,
    });

    const now = new Date();
    await tx
      .update(characterVersions)
      .set({ approvedAt: sql`coalesce(${characterVersions.approvedAt}, ${now})` })
      .where(eq(characterVersions.id, versionId));
    await tx
      .update(characters)
      .set({ activeVersionId: versionId })
      .where(eq(characters.id, characterId));
    return { characterId, activeVersionId: versionId };
  });
}

export async function renameCharacterVersion(actorId: string, versionId: string, label: string) {
  const [entry] = await getDatabase()
    .select({ universeId: characters.universeId })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(actorId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [updated] = await tx
      .update(characterVersions)
      .set({ label, revision: sql`${characterVersions.revision} + 1` })
      .where(eq(characterVersions.id, versionId))
      .returning();
    if (!updated) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { ...referenceVersion(updated), label: updated.label };
  });
}

export async function deleteCharacterVersion(actorId: string, versionId: string) {
  const [entry] = await getDatabase()
    .select({
      universeId: characters.universeId,
      characterId: characters.id,
      activeVersionId: characters.activeVersionId,
    })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(actorId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [currentChar] = await tx
      .select({ id: characters.id, activeVersionId: characters.activeVersionId })
      .from(characters)
      .where(and(eq(characters.id, entry.characterId), eq(characters.universeId, entry.universeId)))
      .for("update");
    const [targetVersion] = currentChar
      ? await tx
          .select({ id: characterVersions.id })
          .from(characterVersions)
          .where(and(eq(characterVersions.id, versionId), eq(characterVersions.characterId, entry.characterId)))
          .for("update")
      : [];
    if (!currentChar || !targetVersion) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ total }] = await tx
      .select({ total: count() })
      .from(characterVersions)
      .where(eq(characterVersions.characterId, entry.characterId));
    if (total <= 1) {
      throw new ApiError(409, "LAST_VERSION", "errors.conflict");
    }

    const [usedShot] = await tx
      .select({ id: shots.id })
      .from(shots)
      .where(
        or(
          eq(shots.characterVersionId, versionId),
          sql`coalesce(${shots.production}->'castVersionIds', '[]'::jsonb) @> to_jsonb(array[${versionId}]::text[])`,
        ),
      )
      .limit(1);
    if (usedShot) {
      throw new ApiError(409, "VERSION_IN_USE", "errors.conflict");
    }

    let nextActiveVersionId = currentChar.activeVersionId;
    if (currentChar.activeVersionId === versionId) {
      const [fallback] = await tx
        .select({ id: characterVersions.id })
        .from(characterVersions)
        .where(and(eq(characterVersions.characterId, entry.characterId), ne(characterVersions.id, versionId)))
        .orderBy(desc(characterVersions.version))
        .limit(1);
      nextActiveVersionId = fallback?.id ?? null;
      await tx
        .update(characters)
        .set({ activeVersionId: nextActiveVersionId })
        .where(eq(characters.id, entry.characterId));
    }

    await tx.delete(characterReferenceSlots).where(eq(characterReferenceSlots.versionId, versionId));
    await tx.delete(characterVersions).where(eq(characterVersions.id, versionId));
    return { deletedVersionId: versionId, activeVersionId: nextActiveVersionId };
  });
}

export async function deleteCharacter(actorId: string, characterId: string) {
  const [entry] = await getDatabase()
    .select({ id: characters.id, universeId: characters.universeId })
    .from(characters)
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characters.id, characterId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [locked] = await tx
      .select({ id: characters.id })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.universeId, entry.universeId)))
      .for("update");
    if (!locked) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const versions = await tx
      .select({ id: characterVersions.id })
      .from(characterVersions)
      .where(eq(characterVersions.characterId, characterId));
    const versionIds = versions.map((v) => v.id);

    if (versionIds.length > 0) {
      const [activeShot] = await tx
        .select({ id: shots.id })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            isNull(shots.deletedAt),
            isNull(scenes.deletedAt),
            isNull(stories.deletedAt),
            or(
              inArray(shots.characterVersionId, versionIds),
              sql`exists (
                select 1 from jsonb_array_elements_text(coalesce(${shots.production}->'castVersionIds', '[]'::jsonb)) as cid
                where cid = ANY(ARRAY[${sql.join(versionIds.map((vid) => sql`${vid}`), sql`, `)}]::text[])
              )`,
            ),
          ),
        )
        .limit(1);
      if (activeShot) {
        throw new ApiError(409, "CHARACTER_IN_USE", "errors.conflict");
      }

      // Clear NO ACTION FKs from soft-deleted shots before removing character versions.
      await tx
        .update(shots)
        .set({ characterVersionId: null })
        .where(inArray(shots.characterVersionId, versionIds));

      await tx.delete(characterReferenceSlots).where(inArray(characterReferenceSlots.versionId, versionIds));
      await tx.delete(characterVersions).where(eq(characterVersions.characterId, characterId));
    }

    await tx.delete(characters).where(eq(characters.id, characterId));
    return { id: characterId, deleted: true as const };
  });
}

export async function deleteLocation(actorId: string, locationId: string) {
  const [entry] = await getDatabase()
    .select({ id: locations.id, universeId: locations.universeId })
    .from(locations)
    .innerJoin(universes, eq(universes.id, locations.universeId))
    .where(and(eq(locations.id, locationId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [locked] = await tx
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.id, locationId), eq(locations.universeId, entry.universeId)))
      .for("update");
    if (!locked) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const versions = await tx
      .select({ id: locationVersions.id })
      .from(locationVersions)
      .where(eq(locationVersions.locationId, locationId));
    const versionIds = versions.map((v) => v.id);

    if (versionIds.length > 0) {
      const [activeScene] = await tx
        .select({ id: scenes.id })
        .from(scenes)
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            isNull(scenes.deletedAt),
            isNull(stories.deletedAt),
            inArray(scenes.locationVersionId, versionIds),
          ),
        )
        .limit(1);
      if (activeScene) {
        throw new ApiError(409, "LOCATION_IN_USE", "errors.conflict");
      }

      // Clear NO ACTION FKs from soft-deleted scenes before removing location versions.
      await tx
        .update(scenes)
        .set({ locationVersionId: null })
        .where(inArray(scenes.locationVersionId, versionIds));

      await tx.delete(locationVersions).where(eq(locationVersions.locationId, locationId));
    }

    await tx
      .delete(entityHistory)
      .where(and(eq(entityHistory.entityType, "location"), eq(entityHistory.entityId, locationId)));
    await tx.delete(locations).where(eq(locations.id, locationId));
    return { id: locationId, deleted: true as const };
  });
}

export type CharacterLookInput = {
  kind: string;
  name: string;
  imageId?: string | null;
  referenceImageIds?: string[];
  notes?: string;
};

export async function updateCharacterLooks(
  actorId: string,
  versionId: string,
  looks: CharacterLookInput[],
) {
  const [entry] = await getDatabase()
    .select({ universeId: characters.universeId, characterId: characters.id })
    .from(characterVersions)
    .innerJoin(characters, eq(characters.id, characterVersions.characterId))
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(actorId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const project = await getUniverse(actorId, entry.universeId);

  return editUniverseContent(actorId, entry.universeId, async (tx) => {
    const [existing] = await tx
      .select({ id: characterVersions.id, profile: characterVersions.profile })
      .from(characterVersions)
      .where(eq(characterVersions.id, versionId))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const imageIds = Array.from(
      new Set(
        looks.flatMap((item) => [
          ...(item.imageId ? [item.imageId] : []),
          ...(item.referenceImageIds ?? []),
        ]).filter((v): v is string => Boolean(v)),
      ),
    );
    for (const imgId of imageIds) {
      await assertImage(tx, project.ownerUserId, entry.universeId, imgId);
    }

    const sanitized = looks.slice(0, 48).map((item) => {
      const uniqueRefs = Array.from(new Set((item.referenceImageIds ?? []).filter(Boolean))).slice(0, 6);
      return {
        kind: item.kind,
        name: item.name.trim().slice(0, 120),
        imageId: item.imageId ?? null,
        ...(uniqueRefs.length > 0 ? { referenceImageIds: uniqueRefs } : {}),
        notes: (item.notes ?? "").trim().slice(0, 400),
      };
    });

    const nextProfile = {
      ...(existing.profile ?? {}),
      gallery: sanitized,
    };

    const [updated] = await tx
      .update(characterVersions)
      .set({
        profile: nextProfile,
        revision: sql`${characterVersions.revision} + 1`,
      })
      .where(eq(characterVersions.id, versionId))
      .returning({ id: characterVersions.id, revision: characterVersions.revision });

    if (!updated) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    await recordCharacterSnapshot(tx, {
      characterId: entry.characterId,
      actorUserId: actorId,
      changeType: "gallery_updated",
      summary: sanitized.at(-1)?.name || "custom",
      versionId,
    });

    return { versionId: updated.id, revision: updated.revision, looks: sanitized };
  });
}

export async function editLocationDraft(actorId: string, versionId: string, input: z.infer<typeof locationVersionInput> & { revision: number }) {
  const [parent] = await getDatabase().select({ id: locations.id, project: locations.universeId }).from(locationVersions)
    .innerJoin(locations, eq(locations.id, locationVersions.locationId))
    .innerJoin(universes, eq(universes.id, locations.universeId))
    .where(and(eq(locationVersions.id, versionId), universeAccessCondition(actorId)));
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(actorId, parent.project, async (tx) => {
    const normalized = normalizePrimaryAndRefs(input.imageId, input.details);
    if (parent.id === normalized.container?.parentLocationId) throw invalidReference();
    await checkLinks(tx, parent.project, {
      locations: [normalized.container?.parentLocationId],
      regionId: normalized.container?.regionId,
      media: { image: normalized.allImageIds },
    });
    const now = new Date();
    const [updated] = await tx.update(locationVersions).set({
      ...input,
      imageId: normalized.imageId,
      details: normalized.container,
      approvedAt: sql`coalesce(${locationVersions.approvedAt}, ${now})`,
      revision: input.revision + 1,
    }).where(and(
      eq(locationVersions.id, versionId), eq(locationVersions.revision, input.revision),
    )).returning();
    if (!updated) throw conflict();
    await recordLocationSnapshot(tx, {
      locationId: parent.id,
      actorUserId: actorId,
      changeType: "edited",
      versionId: updated.id,
    });
    return referenceVersion(updated);
  });
}
