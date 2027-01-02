import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  dialogueLines,
  entityHistory,
  generationJobs,
  generationQuotes,
  locations,
  locationVersions,
  portfolioEntries,
  renderJobs,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  timelineCheckpoints,
  trailerGenerations,
  universes,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { deleteAssetObject } from "./storage";

export async function isAssetReferenced(
  tx: Transaction,
  universeId: string,
  assetId: string,
): Promise<boolean> {
  const clipRef = JSON.stringify([{ assetId }]);
  const jsonId = JSON.stringify(assetId);
  const [
    [timelineUsed],
    [charImg],
    [charSlot],
    [locImg],
    [dialAudio],
    [worldRef],
    [activeRender],
    [activeGen],
    [shotJson],
    [charJson],
    [locJson],
    [worldJson],
    [universeStyle],
    [portfolioGallery],
    [trailerBeat],
  ] = await Promise.all([
    tx.select({ id: stories.id }).from(stories).where(and(
      eq(stories.universeId, universeId), isNull(stories.deletedAt),
      sql`(exists (select 1 from ${storyTimelines} where ${storyTimelines.storyId} = ${stories.id}
        and ${storyTimelines.composition}->'clips' @> ${clipRef}::jsonb)
        or exists (select 1 from ${timelineCheckpoints} where ${timelineCheckpoints.storyId} = ${stories.id}
        and ${timelineCheckpoints.composition}->'clips' @> ${clipRef}::jsonb))`,
    )).limit(1),
    tx.select({ id: characterVersions.id }).from(characterVersions).where(eq(characterVersions.imageId, assetId)).limit(1),
    tx.select({ versionId: characterReferenceSlots.versionId }).from(characterReferenceSlots).where(eq(characterReferenceSlots.assetId, assetId)).limit(1),
    tx.select({ id: locationVersions.id }).from(locationVersions).where(eq(locationVersions.imageId, assetId)).limit(1),
    tx.select({ id: dialogueLines.id }).from(dialogueLines).where(eq(dialogueLines.audioId, assetId)).limit(1),
    tx.select({ id: worldRecordVersions.id }).from(worldRecordVersions).where(eq(worldRecordVersions.referenceId, assetId)).limit(1),
    tx.select({ id: renderJobs.id }).from(renderJobs).where(and(
      eq(renderJobs.outputAssetId, assetId),
      inArray(renderJobs.status, ["QUEUED", "PROCESSING"]),
    )).limit(1),
    tx.select({ id: generationJobs.id }).from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(and(
        inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"]),
        or(
          eq(generationQuotes.referenceId, assetId),
          eq(generationQuotes.endReferenceId, assetId),
          eq(generationQuotes.audioReferenceId, assetId),
          eq(generationQuotes.videoReferenceId, assetId),
          sql`${generationQuotes.referenceIds} @> ${JSON.stringify([assetId])}::jsonb`,
          sql`${generationQuotes.parameters}->>'inpaintMaskAssetId' = ${assetId}`,
          sql`coalesce(${generationQuotes.parameters}->'videoReferenceIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb`,
          sql`coalesce(${generationQuotes.parameters}->'audioReferenceIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb`,
        ),
      )).limit(1),
    tx.select({ id: shots.id }).from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(
        eq(stories.universeId, universeId),
        isNull(stories.deletedAt),
        isNull(scenes.deletedAt),
        isNull(shots.deletedAt),
        sql`(
          ${shots.production}->>'pictureId' = ${assetId}
          OR ${shots.production}->>'videoId' = ${assetId}
          OR ${shots.production}->>'previewPictureId' = ${assetId}
          OR ${shots.production}->>'previewVideoId' = ${assetId}
          OR coalesce(${shots.production}->'takeIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb
          OR coalesce(${shots.production}->'videoReferenceIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb
        )`,
      )).limit(1),
    tx.select({ id: characterVersions.id }).from(characterVersions)
      .innerJoin(characters, eq(characters.id, characterVersions.characterId))
      .where(and(
        eq(characters.universeId, universeId),
        sql`(
          ${characterVersions.profile}->>'videoIdAssetId' = ${assetId}
          OR coalesce(${characterVersions.profile}->'referenceImageIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb
          OR ${characterVersions.profile}::text LIKE ${`%${jsonId.slice(1, -1)}%`}
        )`,
      )).limit(1),
    tx.select({ id: locationVersions.id }).from(locationVersions)
      .innerJoin(locations, eq(locations.id, locationVersions.locationId))
      .where(and(
        eq(locations.universeId, universeId),
        sql`coalesce(${locationVersions.details}->'referenceImageIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb`,
      )).limit(1),
    tx.select({ id: worldRecordVersions.id }).from(worldRecordVersions)
      .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
      .where(and(
        eq(worldRecords.universeId, universeId),
        sql`(
          ${worldRecordVersions.details}->>'mechanicsVideoId' = ${assetId}
          OR coalesce(${worldRecordVersions.details}->'referenceImageIds', '[]'::jsonb) @> ${JSON.stringify([assetId])}::jsonb
        )`,
      )).limit(1),
    tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, universeId),
      sql`${universes.creativeConfig}->>'masterStyleAssetId' = ${assetId}`,
    )).limit(1),
    tx.select({ id: portfolioEntries.id }).from(portfolioEntries).where(and(
      eq(portfolioEntries.universeId, universeId),
      or(
        eq(portfolioEntries.coverAssetId, assetId),
        eq(portfolioEntries.showcaseVideoAssetId, assetId),
        sql`${portfolioEntries.galleryAssetIds} @> ${JSON.stringify([assetId])}::jsonb`,
      ),
    )).limit(1),
    tx.select({ id: trailerGenerations.id }).from(trailerGenerations).where(and(
      eq(trailerGenerations.universeId, universeId),
      sql`${trailerGenerations.beatSheet} @> ${JSON.stringify([{ assetId }])}::jsonb`,
    )).limit(1),
  ]);
  return Boolean(
    timelineUsed || charImg || charSlot || locImg || dialAudio || worldRef || activeRender || activeGen
    || shotJson || charJson || locJson || worldJson || universeStyle || portfolioGallery || trailerBeat,
  );
}

export async function purgeArchivedAssetTx(
  tx: Transaction,
  target: { id: string; universeId: string; ownerUserId: string },
): Promise<boolean> {
  if (await isAssetReferenced(tx, target.universeId, target.id)) return false;

  // Clear non-blocking provenance & historical FKs before removing stored_images row.
  await tx.update(storedImages).set({ parentAssetId: null }).where(eq(storedImages.parentAssetId, target.id));
  await tx.update(generationQuotes).set({ referenceId: null }).where(eq(generationQuotes.referenceId, target.id));
  await tx
    .delete(renderJobs)
    .where(and(eq(renderJobs.outputAssetId, target.id), inArray(renderJobs.status, ["COMPLETED", "FAILED"])));
  await tx
    .delete(entityHistory)
    .where(and(eq(entityHistory.entityType, "asset"), eq(entityHistory.entityId, target.id)));

  const deleted = await tx
    .delete(storedImages)
    .where(and(
      eq(storedImages.id, target.id),
      eq(storedImages.ownerUserId, target.ownerUserId),
      eq(storedImages.universeId, target.universeId),
      isNotNull(storedImages.archivedAt),
    ))
    .returning({ id: storedImages.id });
  return deleted.length > 0;
}

export async function purgeArchivedAssetInternal(
  db: Database,
  row: { id: string; ownerUserId: string; universeId: string; assetType: "image" | "audio" | "video" },
): Promise<boolean> {
  const purged = await db.transaction((tx) =>
    purgeArchivedAssetTx(tx, {
      id: row.id,
      universeId: row.universeId,
      ownerUserId: row.ownerUserId,
    }),
  );
  if (purged) {
    await deleteAssetObject(row.ownerUserId, row.universeId, row.assetType, row.id).catch(() => undefined);
  }
  return purged;
}
