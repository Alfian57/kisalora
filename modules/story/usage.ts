import "server-only";
import { and, eq, isNull, isNotNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { dialogueLines, generationJobs, generationQuotes, scenes, shots, stories, storedImages, storyTimelines, universes } from "@/db/schema";
import { universeAccessCondition } from "@/modules/universe/service";
import { castIds } from "./production";

export async function productionUsage(actorId: string, universeId: string) {
  const db = getDatabase();
  const access = and(eq(stories.universeId, universeId), universeAccessCondition(actorId), isNull(universes.deletedAt),
    isNull(stories.deletedAt), isNull(scenes.deletedAt));
  const rows = await db.select({
    storyId: stories.id, story: stories.title, sceneId: scenes.id, scene: scenes.title, location: scenes.locationVersionId,
    shotId: shots.id, shot: shots.title, characterVersionId: shots.characterVersionId, production: shots.production,
    durationMs: shots.durationMs,
  }).from(stories).innerJoin(universes, eq(universes.id, stories.universeId))
    .innerJoin(scenes, eq(scenes.storyId, stories.id)).leftJoin(shots, and(eq(shots.sceneId, scenes.id), isNull(shots.deletedAt)))
    .where(access).orderBy(stories.season, stories.episode, scenes.position, shots.position);
  const audio = await db.select({ id: dialogueLines.audioId, shotId: shots.id }).from(dialogueLines)
    .innerJoin(shots, eq(shots.id, dialogueLines.shotId)).innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, scenes.storyId)).innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(access, isNull(shots.deletedAt), isNotNull(dialogueLines.audioId)));
  const tracks = Map.groupBy(audio, (line) => line.shotId);
  return rows.map(({ production, characterVersionId, ...row }) => ({
    ...row, pictureId: production?.pictureId, cast: castIds({ characterVersionId, production: production ?? {} }),
    props: production?.props?.map((item) => item.versionId) ?? [],
    media: [production?.pictureId, production?.videoId, ...production?.takeIds ?? [],
      ...(row.shotId ? tracks.get(row.shotId)?.map((track) => track.id) ?? [] : [])].filter((id): id is string => !!id),
    status: production?.status ?? "draft",
  }));
}

export async function generatedTakes(actorId: string, universeId: string, shotId: string) {
  return getDatabase().select({
    assetId: storedImages.id, status: generationJobs.status, jobId: generationJobs.id, code: generationQuotes.modelCode,
    provider: generationQuotes.providerMode, credits: generationQuotes.credits,
  }).from(generationQuotes).innerJoin(generationJobs, eq(generationJobs.quoteId, generationQuotes.id))
    .innerJoin(universes, eq(universes.id, generationJobs.universeId))
    .leftJoin(storedImages, and(eq(storedImages.generationJobId, generationJobs.id), isNotNull(storedImages.readyAt)))
    .where(and(eq(generationQuotes.shotId, shotId), eq(universes.id, universeId), universeAccessCondition(actorId),
      isNull(universes.deletedAt))).orderBy(generationJobs.createdAt);
}

export async function mediaTimelineUsage(actorId: string, universeId: string, assetId: string) {
  return getDatabase().select({ id: stories.id, title: stories.title }).from(storyTimelines)
    .innerJoin(stories, eq(stories.id, storyTimelines.storyId)).innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(universes.id, universeId), universeAccessCondition(actorId), isNull(universes.deletedAt),
      isNull(stories.deletedAt), sql`${storyTimelines.composition} -> 'clips' @> ${JSON.stringify([{ assetId: assetId.toLowerCase() }])}::jsonb`))
    .orderBy(stories.season, stories.episode, stories.title);
}
