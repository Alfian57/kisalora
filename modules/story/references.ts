import "server-only";
import { and, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import { characters, characterVersions, characterReferenceSlots, locations, locationVersions, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { enforceCount, type Transaction } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import type { characterInput, characterVersionInput, locationInput, locationVersionInput } from "./schemas";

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
      ...referenceVersion(version),
      identity: version.identity,
      appearance: version.appearance,
      slots: byVersion.get(version.id) ?? [],
      imageId: version.imageId,
    })),
    locations: locationRows.map(({ location, version }) => ({
      id: location.id,
      name: location.name,
      ...referenceVersion(version),
      description: version.description,
      imageId: version.imageId,
    })),
  };
}

function referenceVersion(value: { id: string; version: number; approvedAt: Date | null }) {
  return { versionId: value.id, version: value.version, approvedAt: value.approvedAt };
}

export async function createCharacter(ownerId: string, universeId: string, input: z.infer<typeof characterInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(characters).where(eq(characters.universeId, universeId));
    enforceCount(used, limits.characters);
    await assertImage(tx, projectOwnerId, universeId, input.imageId);
    const [{ id }] = await tx.insert(characters).values({ universeId, name: input.name }).returning({ id: characters.id });
    const [version] = await tx.insert(characterVersions).values({
      characterId: id, version: 1, identity: input.identity, appearance: input.appearance, imageId: input.imageId,
    }).returning();
    return { id, name: input.name, ...referenceVersion(version) };
  }, true);
}

export async function createLocation(ownerId: string, universeId: string, input: z.infer<typeof locationInput>) {
  return editUniverseContent(ownerId, universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(locations).where(eq(locations.universeId, universeId));
    enforceCount(used, limits.locations);
    await assertImage(tx, projectOwnerId, universeId, input.imageId);
    const [{ id }] = await tx.insert(locations).values({ universeId, name: input.name }).returning({ id: locations.id });
    const [version] = await tx.insert(locationVersions).values({
      locationId: id, version: 1, description: input.description, imageId: input.imageId,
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
  return editUniverseContent(ownerId, parent.universeId, async (tx, limits, projectOwnerId) => {
    const [{ used }] = await tx.select({ used: count() }).from(characterVersions).where(eq(characterVersions.characterId, id));
    enforceCount(used, limits.versions);
    await assertImage(tx, projectOwnerId, parent.universeId, input.imageId);
    const [version] = await tx.insert(characterVersions)
      .values({ ...input, characterId: id, version: used + 1 }).returning();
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
    const [version] = await tx.insert(locationVersions)
      .values({ ...input, locationId: id, version: used + 1 }).returning();
    return referenceVersion(version);
  }, true);
}

export async function approveCharacter(ownerId: string, versionId: string) {
  const [entry] = await getDatabase().select({ universeId: characters.universeId }).from(characterVersions)
    .innerJoin(characters, eq(characterVersions.characterId, characters.id))
    .innerJoin(universes, eq(characters.universeId, universes.id))
    .where(and(eq(characterVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    await tx.update(characterVersions).set({ approvedAt: new Date() })
      .where(and(eq(characterVersions.id, versionId), isNull(characterVersions.approvedAt)));
    return { id: versionId, approved: true };
  });
}

export async function approveLocation(ownerId: string, versionId: string) {
  const [entry] = await getDatabase().select({ universeId: locations.universeId }).from(locationVersions)
    .innerJoin(locations, eq(locationVersions.locationId, locations.id))
    .innerJoin(universes, eq(locations.universeId, universes.id))
    .where(and(eq(locationVersions.id, versionId), universeAccessCondition(ownerId)));
  if (!entry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(ownerId, entry.universeId, async (tx) => {
    await tx.update(locationVersions).set({ approvedAt: new Date() })
      .where(and(eq(locationVersions.id, versionId), isNull(locationVersions.approvedAt)));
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
  ownerId: string, versionId: string, slot: typeof characterReferenceSlots.$inferInsert.slot, assetId: string | null,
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
      await tx.insert(characterReferenceSlots).values({ versionId, slot, assetId }).onConflictDoUpdate({
        target: [characterReferenceSlots.versionId, characterReferenceSlots.slot], set: { assetId },
      });
    } else {
      await tx.delete(characterReferenceSlots).where(and(eq(characterReferenceSlots.versionId, versionId), eq(characterReferenceSlots.slot, slot)));
    }
    return { slot, assetId };
  });
}
