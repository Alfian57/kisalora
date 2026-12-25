import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  characterHistory,
  characterReferenceSlots,
  characters,
  characterVersions,
  referenceSlots,
  storedImages,
  stories,
  universes,
  user,
  type CharacterHistoryChangeType,
} from "@/db/schema";
import { ApiError } from "@/lib/http";
import { recordCharacterSnapshot } from "@/modules/history/snapshots";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { normalizeCharacterPersona, type NormalizedCharacterPersona } from "./persona";
import type { CharacterProfile } from "./production";

export { recordCharacterSnapshot };

export type CharacterHistoryEntry = {
  id: string;
  characterId: string;
  versionNumber: number;
  changeType: CharacterHistoryChangeType;
  summary: string;
  actorName: string | null;
  createdAt: string;
  snapshot: {
    identity: string;
    appearance: string;
    imageId: string | null;
    profile: CharacterProfile;
    persona: NormalizedCharacterPersona;
    slots: Array<{ slot: (typeof referenceSlots)[number]; assetId: string; notes: string }>;
  };
};

const validSlotSet = new Set<string>(referenceSlots);

export async function listCharacterHistory(actorId: string, characterId: string): Promise<CharacterHistoryEntry[]> {
  const db = getDatabase();
  const [access] = await db
    .select({ id: characters.id })
    .from(characters)
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characters.id, characterId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!access) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const rows = await db
    .select({
      entry: characterHistory,
      actorName: user.name,
    })
    .from(characterHistory)
    .leftJoin(user, eq(user.id, characterHistory.actorUserId))
    .where(eq(characterHistory.characterId, characterId))
    .orderBy(desc(characterHistory.versionNumber))
    .limit(60);

  return rows.map(({ entry, actorName }) => ({
    id: entry.id,
    characterId: entry.characterId,
    versionNumber: entry.versionNumber,
    changeType: entry.changeType,
    summary: entry.summary,
    actorName,
    createdAt: entry.createdAt.toISOString(),
    snapshot: {
      identity: entry.snapshot.identity ?? "",
      appearance: entry.snapshot.appearance ?? "",
      imageId: entry.snapshot.imageId ?? null,
      profile: entry.snapshot.profile ?? {},
      persona: normalizeCharacterPersona(entry.snapshot.persona),
      slots: (entry.snapshot.slots ?? [])
        .filter((s): s is { slot: (typeof referenceSlots)[number]; assetId: string; notes: string } =>
          validSlotSet.has(s.slot) && Boolean(s.assetId),
        )
        .map((s) => ({
          slot: s.slot,
          assetId: s.assetId,
          notes: s.notes ?? "",
        })),
    },
  }));
}

export async function restoreCharacterHistory(actorId: string, characterId: string, historyId: string) {
  const db = getDatabase();
  const [charAccess] = await db
    .select({
      id: characters.id,
      universeId: characters.universeId,
      activeVersionId: characters.activeVersionId,
    })
    .from(characters)
    .innerJoin(universes, eq(universes.id, characters.universeId))
    .where(and(eq(characters.id, characterId), universeAccessCondition(actorId), isNull(universes.deletedAt)))
    .limit(1);
  if (!charAccess) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return editUniverseContent(actorId, charAccess.universeId, async (tx, _limits, ownerId) => {
    const [target] = await tx
      .select()
      .from(characterHistory)
      .where(and(eq(characterHistory.id, historyId), eq(characterHistory.characterId, characterId)))
      .limit(1);
    if (!target) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [currentChar] = await tx
      .select({ activeVersionId: characters.activeVersionId })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.universeId, charAccess.universeId)))
      .for("update");
    const targetVersionId = currentChar?.activeVersionId ?? null;
    const [activeVer] = targetVersionId
      ? await tx
          .select()
          .from(characterVersions)
          .where(and(eq(characterVersions.id, targetVersionId), eq(characterVersions.characterId, characterId)))
          .limit(1)
      : await tx
          .select()
          .from(characterVersions)
          .where(eq(characterVersions.characterId, characterId))
          .orderBy(desc(characterVersions.version))
          .limit(1);

    if (!activeVer) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const snap = target.snapshot;
    const rawProfileRefIds = Array.isArray(snap.profile?.referenceImageIds)
      ? snap.profile.referenceImageIds.filter((id): id is string => typeof id === "string" && Boolean(id))
      : undefined;
    const candidateImageIds = Array.from(
      new Set([
        ...(snap.imageId ? [snap.imageId] : []),
        ...(rawProfileRefIds ?? []),
        ...(snap.profile?.gallery ?? []).flatMap((look) => [
          ...(look.imageId ? [look.imageId] : []),
          ...(look.referenceImageIds ?? []),
        ]),
        ...(snap.slots ?? []).map((s) => s.assetId).filter(Boolean),
      ]),
    );
    const validImageSet = new Set<string>();
    if (candidateImageIds.length > 0) {
      const validImgs = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.universeId, charAccess.universeId),
            eq(storedImages.ownerUserId, ownerId),
            eq(storedImages.assetType, "image"),
            inArray(storedImages.id, candidateImageIds),
            isNotNull(storedImages.approvedAt),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        );
      for (const row of validImgs) validImageSet.add(row.id);
    }

    const validProfileRefIds = rawProfileRefIds?.filter((id) => validImageSet.has(id));
    const restoredImageId = (snap.imageId && validImageSet.has(snap.imageId) ? snap.imageId : null)
      ?? validProfileRefIds?.[0]
      ?? null;
    const nextProfile: CharacterProfile = { ...(snap.profile ?? {}) };
    if (validProfileRefIds !== undefined) {
      if (validProfileRefIds.length > 0) nextProfile.referenceImageIds = validProfileRefIds;
      else delete nextProfile.referenceImageIds;
    }
    if (nextProfile.gallery) {
      nextProfile.gallery = nextProfile.gallery.map((look) => {
        const filteredRefs = look.referenceImageIds?.filter((id) => validImageSet.has(id));
        return {
          ...look,
          imageId: look.imageId && validImageSet.has(look.imageId) ? look.imageId : null,
          ...(filteredRefs && filteredRefs.length > 0 ? { referenceImageIds: filteredRefs } : { referenceImageIds: undefined }),
        };
      });
    }
    const activeStoryRows = await tx
      .select({ id: stories.id })
      .from(stories)
      .where(and(eq(stories.universeId, charAccess.universeId), isNull(stories.deletedAt)));
    const activeStoryIds = new Set(activeStoryRows.map((row) => row.id));
    if (Array.isArray(nextProfile.states)) {
      nextProfile.states = nextProfile.states.filter((state) => activeStoryIds.has(state.storyId));
    }
    const nextPersona = normalizeCharacterPersona(snap.persona);
    nextPersona.arcs = nextPersona.arcs.filter((arc) => activeStoryIds.has(arc.storyId));

    const now = new Date();
    await tx
      .update(characterVersions)
      .set({
        identity: snap.identity || activeVer.identity,
        appearance: snap.appearance ?? "",
        imageId: restoredImageId,
        profile: nextProfile,
        approvedAt: sql`coalesce(${characterVersions.approvedAt}, ${now})`,
        revision: sql`${characterVersions.revision} + 1`,
      })
      .where(eq(characterVersions.id, activeVer.id));

    await tx.delete(characterReferenceSlots).where(eq(characterReferenceSlots.versionId, activeVer.id));
    const restoredSlots = (snap.slots ?? []).filter(
      (s): s is { slot: (typeof referenceSlots)[number]; assetId: string; notes: string } =>
        validSlotSet.has(s.slot) && validImageSet.has(s.assetId),
    );
    if (restoredSlots.length > 0) {
      await tx.insert(characterReferenceSlots).values(
        restoredSlots.map((s) => ({
          versionId: activeVer.id,
          slot: s.slot,
          assetId: s.assetId,
          notes: s.notes ?? "",
        })),
      );
    }

    await tx
      .update(characters)
      .set({
        activeVersionId: activeVer.id,
        persona: nextPersona,
        personaRevision: sql`${characters.personaRevision} + 1`,
      })
      .where(eq(characters.id, characterId));

    const recorded = await recordCharacterSnapshot(tx, {
      characterId,
      actorUserId: actorId,
      changeType: "restored",
      summary: `#${target.versionNumber}`,
      versionId: activeVer.id,
    });

    return {
      restoredFromVersionNumber: target.versionNumber,
      newVersionNumber: recorded?.versionNumber ?? target.versionNumber + 1,
      activeVersionId: activeVer.id,
    };
  });
}
