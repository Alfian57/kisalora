import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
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
  voiceProfiles,
  voiceProfileVersions,
  type EntityHistoryChangeType,
  type EntityHistoryType,
  type WorldDetails,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import type { LocationDetails, ShotProduction } from "@/modules/story/production";
import { compositionSchema, isTextTrack, sourceSpanMs, validateSources, type Composition } from "@/modules/timeline/composition";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";
import { normalizeWorldProfile } from "@/modules/world/world-profile";
import {
  hasEntityHistory,
  insertEntitySnapshot,
  recordLocationSnapshot,
  recordStorySnapshot,
  recordTimelineSnapshot,
  recordWorldRecordSnapshot,
  type LocationHistorySnapshot,
  type StoryDialogueSnapshot,
  type StoryHistorySnapshot,
  type StorySceneSnapshot,
  type StoryShotSnapshot,
  type TimelineHistorySnapshot,
  type WorldRecordHistorySnapshot,
} from "./snapshots";

export {
  hasEntityHistory,
  insertEntitySnapshot,
  recordLocationSnapshot,
  recordStorySnapshot,
  recordTimelineSnapshot,
  recordWorldRecordSnapshot,
  type LocationHistorySnapshot,
  type StoryDialogueSnapshot,
  type StoryHistorySnapshot,
  type StorySceneSnapshot,
  type StoryShotSnapshot,
  type TimelineHistorySnapshot,
  type WorldRecordHistorySnapshot,
};

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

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

async function validUniverseAssets(
  tx: Transaction,
  universeId: string,
  ownerUserId: string,
  candidateIds: string[],
  options: { assetType?: "image" | "audio"; requireApproved?: boolean } = {},
) {
  const unique = [...new Set(candidateIds.filter(Boolean))];
  if (!unique.length) return [];
  const { assetType, requireApproved = true } = options;
  return tx
    .select({
      id: storedImages.id,
      type: storedImages.assetType,
      durationMs: storedImages.durationMs,
    })
    .from(storedImages)
    .where(and(
      eq(storedImages.universeId, universeId),
      eq(storedImages.ownerUserId, ownerUserId),
      inArray(storedImages.id, unique),
      assetType ? eq(storedImages.assetType, assetType) : undefined,
      requireApproved ? isNotNull(storedImages.approvedAt) : undefined,
      isNotNull(storedImages.readyAt),
      isNull(storedImages.archivedAt),
    ));
}

async function validUniverseImageIds(
  tx: Transaction,
  universeId: string,
  ownerUserId: string,
  candidateIds: string[],
  assetType: "image" | "audio" = "image",
) {
  const rows = await validUniverseAssets(tx, universeId, ownerUserId, candidateIds, {
    assetType,
    requireApproved: true,
  });
  return new Set(rows.map((row) => row.id));
}

export async function restoreWorldRecordHistory(actorId: string, recordId: string, historyId: string) {
  const universeId = await assertEntityAccess(actorId, "world_record", recordId);
  return editUniverseContent(actorId, universeId, async (tx, _limits, ownerId) => {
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
    const validImgs = await validUniverseImageIds(tx, universeId, ownerId, [
      ...(snap.referenceId ? [snap.referenceId] : []),
      ...(rawRefIds ?? []),
    ], "image");
    const validRefIds = rawRefIds?.filter((id) => validImgs.has(id));
    const refId = (snap.referenceId && validImgs.has(snap.referenceId) ? snap.referenceId : null) ?? validRefIds?.[0] ?? null;
    const nextDetails: WorldDetails = { ...(snap.details ?? {}) };
    if (validRefIds !== undefined) {
      if (validRefIds.length > 0) nextDetails.referenceImageIds = validRefIds;
      else delete nextDetails.referenceImageIds;
    }
    const [activeStories, activeWorldRecords] = await Promise.all([
      tx.select({ id: stories.id }).from(stories).where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt))),
      tx.select({ id: worldRecords.id }).from(worldRecords).where(and(eq(worldRecords.universeId, universeId), isNull(worldRecords.archivedAt))),
    ]);
    const activeStorySet = new Set(activeStories.map((s) => s.id));
    const activeWorldSet = new Set(activeWorldRecords.map((r) => r.id));
    if (nextDetails.storyId && !activeStorySet.has(nextDetails.storyId)) nextDetails.storyId = null;
    if (nextDetails.relatedRecordId && !activeWorldSet.has(nextDetails.relatedRecordId)) nextDetails.relatedRecordId = null;
    if (Array.isArray(nextDetails.history)) {
      nextDetails.history = nextDetails.history.filter((entry) => activeStorySet.has(entry.storyId));
    }
    const normalizedWorldProfile = normalizeWorldProfile(snap.profile, record.kind);
    normalizedWorldProfile.linkedStoryIds = normalizedWorldProfile.linkedStoryIds.filter((id) => activeStorySet.has(id));
    normalizedWorldProfile.relations = normalizedWorldProfile.relations.filter((rel) => activeWorldSet.has(rel.recordId));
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
        profile: normalizedWorldProfile,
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
  return editUniverseContent(actorId, universeId, async (tx, _limits, ownerId) => {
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
    const validImgs = await validUniverseImageIds(tx, universeId, ownerId, [
      ...(snap.imageId ? [snap.imageId] : []),
      ...(rawRefIds ?? []),
    ], "image");
    const validRefIds = rawRefIds?.filter((id) => validImgs.has(id));
    const imageId = (snap.imageId && validImgs.has(snap.imageId) ? snap.imageId : null) ?? validRefIds?.[0] ?? null;
    const nextDetails: LocationDetails = { ...(snap.details ?? {}) };
    if (validRefIds !== undefined) {
      if (validRefIds.length > 0) nextDetails.referenceImageIds = validRefIds;
      else delete nextDetails.referenceImageIds;
    }
    if (nextDetails.regionId) {
      const [validRegion] = await tx
        .select({ id: worldRecords.id })
        .from(worldRecords)
        .where(
          and(
            eq(worldRecords.id, nextDetails.regionId),
            eq(worldRecords.universeId, universeId),
            eq(worldRecords.kind, "region"),
            isNull(worldRecords.archivedAt),
          ),
        )
        .limit(1);
      if (!validRegion) delete nextDetails.regionId;
    }
    const activeStoryRowsForLoc = await tx.select({ id: stories.id }).from(stories)
      .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)));
    const activeStorySetForLoc = new Set(activeStoryRowsForLoc.map((s) => s.id));
    const normalizedLocProfile = normalizePlaceProfile(snap.placeProfile);
    normalizedLocProfile.linkedStoryIds = normalizedLocProfile.linkedStoryIds.filter((id) => activeStorySetForLoc.has(id));
    const now = new Date();

    await tx
      .update(locations)
      .set({
        name: snap.name || loc.name,
        placeProfile: normalizedLocProfile,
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
  return editUniverseContent(actorId, universeId, async (tx, _limits, ownerId) => {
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
    const [dialogueRevision] = await tx.select({
      maximum: sql<number>`coalesce(max(${dialogueLines.revision}), 0)`.mapWith(Number),
    }).from(dialogueLines).where(eq(dialogueLines.storyId, storyId));
    const restoredRevision = Math.max(story.revision, dialogueRevision?.maximum ?? 0) + 1;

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
        revision: restoredRevision,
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

    const candidateCharIds = snapScenes.flatMap((s) => s.shots.flatMap((sh) => [
      ...(sh.characterVersionId ? [sh.characterVersionId] : []),
      ...(Array.isArray(sh.production?.castVersionIds) ? sh.production.castVersionIds : []),
    ])).filter((v): v is string => Boolean(v));
    const validCharIds = new Set(
      candidateCharIds.length
        ? (await tx.select({ id: characterVersions.id }).from(characterVersions)
            .innerJoin(characters, eq(characters.id, characterVersions.characterId))
            .where(and(eq(characters.universeId, universeId), inArray(characterVersions.id, candidateCharIds))))
            .map((r) => r.id)
        : [],
    );

    const candidatePropVerIds = snapScenes.flatMap((s) =>
      s.shots.flatMap((sh) => (Array.isArray(sh.production?.props) ? sh.production.props.map((p) => p.versionId) : [])),
    ).filter((v): v is string => Boolean(v));
    const validPropVerIds = new Set(
      candidatePropVerIds.length
        ? (await tx.select({ id: worldRecordVersions.id }).from(worldRecordVersions)
            .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
            .where(and(
              eq(worldRecords.universeId, universeId),
              isNull(worldRecords.archivedAt),
              inArray(worldRecordVersions.id, candidatePropVerIds),
            )))
            .map((r) => r.id)
        : [],
    );

    const candidateMediaIds = snapScenes.flatMap((s) =>
      s.shots.flatMap((sh) => [
        sh.production?.pictureId,
        sh.production?.videoId,
        ...(Array.isArray(sh.production?.takeIds) ? sh.production.takeIds : []),
      ]),
    ).filter((v): v is string => Boolean(v));
    const validMediaRows = await validUniverseAssets(tx, universeId, ownerId, candidateMediaIds, { requireApproved: true });
    const validMediaIds = new Set(validMediaRows.map((r) => r.id));

    const candidateAudioIds = snapScenes.flatMap((s) =>
      s.shots.flatMap((sh) => sh.dialogue.map((d) => d.audioId)),
    ).filter((v): v is string => Boolean(v));
    const validAudioIds = await validUniverseImageIds(tx, universeId, ownerId, candidateAudioIds, "audio");

    const requestedVoiceIds = snapScenes.flatMap((scene) => scene.shots.flatMap((shot) =>
      shot.dialogue.flatMap((line) => line.voiceProfileVersionId ?? [])));
    const validVoiceIds = new Set(requestedVoiceIds.length ? (await tx.select({ id: voiceProfileVersions.id })
      .from(voiceProfileVersions).innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
      .where(and(eq(voiceProfiles.universeId, universeId), inArray(voiceProfileVersions.id, requestedVoiceIds))))
      .map((row) => row.id) : []);
    // Delete all dialogue lines for the story upfront so lines moved between shots never collide on PK
    await tx.delete(dialogueLines).where(eq(dialogueLines.storyId, storyId));

    const existingScenes = await tx.select({ id: scenes.id, position: scenes.position }).from(scenes)
      .where(eq(scenes.storyId, storyId));
    const existingSceneMap = new Set(existingScenes.map((row) => row.id));
    const snapSceneIds = new Set(snapScenes.map((row) => row.id));

    // Shift all existing scene positions to collision-free positive high offsets to avoid unique(story_id, position) collisions
    if (existingScenes.length > 0) {
      const sceneOffset = Math.max(0, ...existingScenes.map((row) => row.position)) + snapScenes.length + 10_000;
      await tx.execute(sql`
        WITH ranked AS (
          SELECT id, row_number() OVER (ORDER BY position, id) AS rn
          FROM scenes
          WHERE story_id = ${storyId}
        )
        UPDATE scenes
        SET position = ranked.rn + ${sceneOffset}
        FROM ranked
        WHERE scenes.id = ranked.id
      `);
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
        const shotOffset = snapShots.length + existingShots.length + 10_000;
        await tx.execute(sql`
          WITH ranked AS (
            SELECT id, row_number() OVER (ORDER BY position, id) AS rn
            FROM shots
            WHERE scene_id = ${sc.id}
          )
          UPDATE shots
          SET position = ranked.rn + ${shotOffset} + COALESCE((SELECT GREATEST(MAX(position), 0) FROM shots WHERE scene_id = ${sc.id}), 0)
          FROM ranked
          WHERE shots.id = ranked.id
        `);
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
        const rawProd = (sh.production ?? {}) as ShotProduction;
        const sanitizedPictureId = rawProd.pictureId && validMediaIds.has(rawProd.pictureId) ? rawProd.pictureId : null;
        const sanitizedVideoId = rawProd.videoId && validMediaIds.has(rawProd.videoId) ? rawProd.videoId : null;
        const sanitizedProd: ShotProduction = {
          ...rawProd,
          pictureId: sanitizedPictureId,
          videoId: sanitizedVideoId,
          ...(Array.isArray(rawProd.takeIds) ? { takeIds: rawProd.takeIds.filter((id) => validMediaIds.has(id)) } : {}),
          ...(Array.isArray(rawProd.castVersionIds) ? { castVersionIds: rawProd.castVersionIds.filter((id) => validCharIds.has(id)) } : {}),
          ...(Array.isArray(rawProd.props) ? { props: rawProd.props.filter((p) => validPropVerIds.has(p.versionId)) } : {}),
          status: rawProd.status === "approved" && !sanitizedPictureId && !sanitizedVideoId ? "draft" : rawProd.status,
        };
        const [tail] = sanitizedVideoId ? await tx.select({ id: storedImages.id }).from(storedImages).where(and(
          eq(storedImages.parentAssetId, sanitizedVideoId), eq(storedImages.universeId, universeId),
          eq(storedImages.renderSource, "extract"), isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt),
        )).orderBy(desc(storedImages.createdAt)).limit(1) : [];
        if (existingShotSet.has(sh.id)) {
          await tx.update(shots).set({
            position: shotPos,
            title: sh.title || "Shot",
            action: sh.action ?? "",
            camera: sh.camera ?? "",
            durationMs,
            characterVersionId: charVerId,
            production: sanitizedProd,
            tailFrameAssetId: tail?.id ?? null,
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
            production: sanitizedProd,
            tailFrameAssetId: tail?.id ?? null,
          });
        }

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
              voiceProfileVersionId: line.voiceProfileVersionId && validVoiceIds.has(line.voiceProfileVersionId) ? line.voiceProfileVersionId : null,
              audioId: line.audioId && validAudioIds.has(line.audioId) ? line.audioId : null,
              revision: restoredRevision,
              startMs: Math.min(durationMs - 1, Math.max(0, Number(line.startMs) || 0)),
              endMs: Math.min(durationMs, Math.max(Math.min(durationMs - 1, Math.max(0, Number(line.startMs) || 0)) + 1, Number(line.endMs) || 1000)),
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
  return editUniverseContent(actorId, universeId, async (tx, limits, ownerId) => {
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
    const assets = await validUniverseAssets(tx, universeId, ownerId, candidateAssetIds, {
      requireApproved: false,
    });
    const sourceMap = new Map(assets.map((asset) => [asset.id, asset]));
    const candidateShotIds = [...new Set(parsed.clips.flatMap((c) => c.shotId ? [c.shotId] : []))];
    const validShotIds = candidateShotIds.length
      ? new Set(
          (await tx
            .select({ id: shots.id })
            .from(shots)
            .innerJoin(scenes, eq(scenes.id, shots.sceneId))
            .where(and(eq(scenes.storyId, storyId), inArray(shots.id, candidateShotIds))))
            .map((row) => row.id),
        )
      : new Set<string>();
    const cleaned: Composition = {
      ...parsed,
      clips: parsed.clips.filter((clip) => {
        if (clip.shotId && !validShotIds.has(clip.shotId)) return false;
        if (isTextTrack(clip.trackId) || clip.isAdjustmentLayer) return !clip.assetId && !clip.extractedAudio;
        const asset = clip.assetId ? sourceMap.get(clip.assetId) : undefined;
        if (!asset) return false;
        if (clip.trackId.startsWith("A")) {
          const validType = clip.extractedAudio ? asset.type === "video" : asset.type === "audio";
          return validType && asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs;
        }
        return !clip.extractedAudio && asset.type !== "audio"
          && (asset.type === "image" || (asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs));
      }),
    };
    if (!validateSources(cleaned, assets)) {
      throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
    }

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
