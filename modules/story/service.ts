import "server-only";
import { and, count, eq, ilike, inArray, isNull, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { dialogueLines, scenes, shots, stories, storyTimelines, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { recordStorySnapshot } from "@/modules/history/entity-history";
import { listWorldRecords } from "@/modules/world/service";
import { listImages, exportMediaMetadata } from "@/modules/asset/service";
import { enforceCount } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse, universeAccessCondition } from "@/modules/universe/service";
import { assertApprovedReference, listReferences } from "./references";
import type { sceneInput, shotInput, storyInput } from "./schemas";

import { buildPrompt } from "./prompt";
import { castIds } from "./production";
import { checkEpisode, checkProduction } from "./links";

export async function listStories(ownerId: string, universeId: string) {
  return getDatabase().select({
    season: stories.season, episode: stories.episode, id: stories.id, title: stories.title, language: stories.language, synopsis: stories.synopsis,
  }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(eq(stories.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt), isNull(stories.deletedAt)))
    .orderBy(stories.season, stories.episode, stories.createdAt);
}

export const storyBrowseQuery = z.object({
  q: z.string().trim().max(120).optional(),
  season: z.coerce.number().int().min(0).max(9999).optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type StoryBrowseQuery = z.output<typeof storyBrowseQuery>;

export async function listStoryPage(ownerId: string, universeId: string, input: StoryBrowseQuery = storyBrowseQuery.parse({})) {
  const db = getDatabase();
  const limit = Math.min(Math.max(input.limit ?? 24, 1), 100);
  const term = input.q?.trim().replace(/[\\%_]/g, "\\$&");
  const base = and(eq(stories.universeId, universeId), universeAccessCondition(ownerId),
    isNull(universes.deletedAt), isNull(stories.deletedAt), input.season === undefined ? undefined
      : input.season === 0 ? isNull(stories.season) : eq(stories.season, input.season),
    term ? or(ilike(stories.title, `%${term}%`), ilike(stories.synopsis, `%${term}%`)) : undefined);
  const seasonKey = sql<number>`coalesce(${stories.season}, 0)`;
  const episodeKey = sql<number>`coalesce(${stories.episode}, 0)`;
  const [totalRow, seasonRows] = await Promise.all([
    db.select({ value: count() }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id)).where(base),
    db.select({ season: seasonKey, count: count(), maxEpisode: max(stories.episode) }).from(stories)
      .innerJoin(universes, eq(stories.universeId, universes.id))
      .where(and(eq(stories.universeId, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt), isNull(stories.deletedAt)))
      .groupBy(seasonKey),
  ]);
  const total = totalRow[0]?.value ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const useCursor = Boolean(input.cursor && !input.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, input.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * limit;

  const cursorSeason = input.season === undefined ? sql``
    : input.season === 0 ? sql`and cursor_story.season is null`
      : sql`and cursor_story.season = ${input.season}`;
  const cursorCondition = useCursor && input.cursor ? sql`(${seasonKey}, ${episodeKey}, ${stories.createdAt}, ${stories.id}) > (
    select coalesce(cursor_story.season, 0), coalesce(cursor_story.episode, 0), cursor_story.created_at, cursor_story.id
    from stories cursor_story
    where cursor_story.id = ${input.cursor} and cursor_story.universe_id = ${universeId}
      and cursor_story.deleted_at is null ${cursorSeason}
    limit 1
  )` : undefined;
  const rows = await db.select({
    season: stories.season, episode: stories.episode, id: stories.id, title: stories.title, language: stories.language, synopsis: stories.synopsis,
  }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(base, cursorCondition))
    .orderBy(seasonKey, episodeKey, stories.createdAt, stories.id).limit(limit + 1).offset(offset);
  const page = rows.slice(0, limit);
  return {
    stories: page,
    total,
    page: currentPage,
    totalPages,
    limit,
    seasons: seasonRows.map((row) => ({ season: row.season || null, count: row.count, maxEpisode: row.maxEpisode ?? 0 })),
    nextCursor: rows.length > limit ? page.at(-1)?.id ?? null : null,
  };
}

export async function getStory(ownerId: string, id: string) {
  const [row] = await getDatabase().select({ story: stories }).from(stories)
    .innerJoin(universes, eq(stories.universeId, universes.id)).where(and(
      eq(stories.id, id), universeAccessCondition(ownerId), isNull(universes.deletedAt), isNull(stories.deletedAt),
    ));
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return row.story;
}

export async function createStory(ownerId: string, universeId: string, input: z.infer<typeof storyInput>) {
  const { projectLanguage } = await getUniverse(ownerId, universeId);
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(stories)
      .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)));
    enforceCount(used, limits.stories);
    await checkEpisode(tx, universeId, input);
    const [story] = await tx.insert(stories).values({ ...input, universeId, language: projectLanguage }).returning();
    await recordStorySnapshot(tx, {
      storyId: story.id,
      actorUserId: ownerId,
      changeType: "created",
      summary: story.title,
    });
    return story;
  }, true);
}

export async function createScene(ownerId: string, storyId: string, rawInput: z.input<typeof sceneInput>) {
  const input = {
    ...rawInput,
    summary: rawInput.summary ?? "",
    locationVersionId: rawInput.locationVersionId ?? null,
    cameraAngleMode: rawInput.cameraAngleMode ?? "auto",
    cameraAngle: rawInput.cameraAngle ?? null,
  };
  const { universeId } = await getStory(ownerId, storyId);
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [parent] = await tx.select({ id: stories.id }).from(stories)
      .where(and(eq(stories.id, storyId), isNull(stories.deletedAt)));
    if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const [{ used, position }] = await tx.select({
      used: sql<number>`count(*) FILTER (WHERE ${scenes.deletedAt} IS NULL)`.mapWith(Number),
      position: max(scenes.position),
    }).from(scenes).where(eq(scenes.storyId, storyId));
    enforceCount(used, limits.scenes);
    if (input.locationVersionId) {
      await assertApprovedReference(tx, universeId, "location", input.locationVersionId);
    }
    const [scene] = await tx.insert(scenes).values({ ...input, storyId, position: (position ?? 0) + 1 }).returning();
    await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() }).where(eq(stories.id, storyId));
    await recordStorySnapshot(tx, {
      storyId,
      actorUserId: ownerId,
      changeType: "scene_created",
      summary: scene.title,
    });
    return scene;
  }, true);
}

export async function createShot(ownerId: string, sceneId: string, input: z.infer<typeof shotInput>) {
  const [row] = await getDatabase().select({ universeId: stories.universeId }).from(scenes)
    .innerJoin(stories, eq(scenes.storyId, stories.id)).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(eq(scenes.id, sceneId), universeAccessCondition(ownerId), isNull(universes.deletedAt), isNull(stories.deletedAt), isNull(scenes.deletedAt)));
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, row.universeId, async (tx, limits) => {
    const [parent] = await tx.select({ id: scenes.id, storyId: scenes.storyId }).from(scenes)
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(scenes.id, sceneId), isNull(scenes.deletedAt), isNull(stories.deletedAt)));
    if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const [{ used, position }] = await tx.select({
      used: sql<number>`count(*) FILTER (WHERE ${shots.deletedAt} IS NULL)`.mapWith(Number),
      position: max(shots.position),
    }).from(shots).where(eq(shots.sceneId, sceneId));
    enforceCount(used, limits.shots);
    await checkProduction(tx, row.universeId, input);
    const [shot] = await tx.insert(shots).values({ ...input, sceneId, position: (position ?? 0) + 1 }).returning();
    await tx.update(scenes).set({ revision: sql`${scenes.revision} + 1` }).where(eq(scenes.id, sceneId));
    await recordStorySnapshot(tx, {
      storyId: parent.storyId,
      actorUserId: ownerId,
      changeType: "shot_created",
      summary: shot.title,
    });
    return shot;
  }, true);
}

export async function readStoryboard(ownerId: string, storyId: string) {
  const story = await getStory(ownerId, storyId);
  const db = getDatabase();
  const ownedScenes = await db.select().from(scenes).where(and(eq(scenes.storyId, story.id), isNull(scenes.deletedAt))).orderBy(scenes.position);
  const sceneIds = ownedScenes.map(({ id }) => id);
  const ownedShots = sceneIds.length
    ? await db.select().from(shots).where(and(inArray(shots.sceneId, sceneIds), isNull(shots.deletedAt))).orderBy(shots.position)
    : [];
  const dialogue = ownedShots.length
    ? await db.select().from(dialogueLines).where(and(
      eq(dialogueLines.storyId, story.id), inArray(dialogueLines.shotId, ownedShots.map(({ id }) => id)),
    )).orderBy(dialogueLines.startMs, dialogueLines.id)
    : [];
  const shotsByScene = Map.groupBy(ownedShots, ({ sceneId }) => sceneId);
  const dialogueByShot = Map.groupBy(dialogue, ({ shotId }) => shotId);
  return { ...story, scenes: ownedScenes.map((scene) => ({
    ...scene,
    shots: (shotsByScene.get(scene.id) ?? []).map((shot) => ({ ...shot, dialogue: dialogueByShot.get(shot.id) ?? [] })),
  })) };
}

export async function exportUniverse(ownerId: string, universeId: string) {
  const [universe, refs, storyList, images, world, media] = await Promise.all([
    getUniverse(ownerId, universeId), listReferences(ownerId, universeId),
    listStories(ownerId, universeId), listImages(ownerId, universeId), listWorldRecords(ownerId, universeId), exportMediaMetadata(ownerId, universeId),
  ]);
  const locationsByVersion = new Map(refs.locations.map((location) => [location.versionId, location]));
  const charactersByVersion = new Map(refs.characters.map((character) => [character.versionId, character]));
  const versions = new Map(world.flatMap((record) => record.versions.map((version) => [version.id, version] as const)));
  const style = world.filter((row) => !row.archivedAt && row.kind === "style" && row.activeVersion).at(-1);
  const activeStyle = style?.versions.find((version) => version.version === style.activeVersion);
  const storyboards = await Promise.all(storyList.map(({ id }) => readStoryboard(ownerId, id)));
  const timelineRows = storyList.length ? await getDatabase().select({
    storyId: storyTimelines.storyId, revision: storyTimelines.revision, composition: storyTimelines.composition,
  }).from(storyTimelines).innerJoin(stories, eq(stories.id, storyTimelines.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(inArray(storyTimelines.storyId, storyList.map(({ id }) => id)),
      eq(universes.id, universeId), universeAccessCondition(ownerId), isNull(universes.deletedAt), isNull(stories.deletedAt))) : [];
  const timelines = new Map(timelineRows.map(({ storyId, ...timeline }) => [storyId, timeline]));

  return {
    schemaVersion: 1,
    universe: { id: universe.id, name: universe.name, description: universe.description,
      projectLanguage: universe.projectLanguage, coverAssetId: universe.coverAssetId },
    references: refs,
    world,
    images, media,
    stories: storyboards.map((story) => ({
      ...story,
      timeline: timelines.get(story.id) ?? null,
      scenes: story.scenes.map((scene) => {
        const location = scene.locationVersionId ? locationsByVersion.get(scene.locationVersionId) : undefined;
        return {
          ...scene,
          shots: scene.shots.map((shot) => {
            const cast = castIds(shot).flatMap((id) => charactersByVersion.get(id) ?? []);
            const props = (shot.production.props ?? []).flatMap(({ versionId }) => versions.get(versionId) ?? []);
            return {
              ...shot,
              prompt: buildPrompt(shot, scene, story, cast, location, props, activeStyle, {
                name: universe.name,
                genre: universe.genre,
                visualStyleDirective: universe.creativeConfig?.visualStyleDirective,
              }),
            };
          }),
        };
      }),
    })),
  };
}
