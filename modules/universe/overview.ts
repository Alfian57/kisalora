import "server-only";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { stories, storyTimelines, universes, storedImages } from "@/db/schema";
import { universeAccessCondition } from "./service";

export function projectOptions(actorId: string) {
  return getDatabase().select({ id: universes.id, name: universes.name }).from(universes)
    .where(and(universeAccessCondition(actorId), isNull(universes.deletedAt), isNull(universes.archivedAt)))
    .orderBy(asc(universes.name));
}

export function coverOptions(actorId: string, universeId: string) {
  return getDatabase().select({ id: storedImages.id, title: storedImages.title, name: storedImages.originalName })
    .from(storedImages).innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(and(eq(universes.id, universeId), eq(universes.ownerUserId, actorId), isNull(universes.deletedAt),
      isNull(storedImages.archivedAt), isNotNull(storedImages.readyAt), eq(storedImages.assetType, "image")))
    .orderBy(desc(storedImages.createdAt));
}

export function episodeSummaries(actorId: string, universeId: string) {
  return getDatabase().select({
    id: stories.id, title: stories.title, synopsis: stories.synopsis, season: stories.season,
    episode: stories.episode, language: stories.language, timelineRevision: storyTimelines.revision,
    scenes: sql<number>`(select count(*)::int from scenes sc where sc.story_id=${stories.id} and sc.deleted_at is null)`,
    shots: sql<number>`(select count(*)::int from shots sh join scenes sc on sh.scene_id=sc.id
      where sc.story_id=${stories.id} and sh.deleted_at is null and sc.deleted_at is null)`,
    coverId: sql<string | null>`(select a.id from shots sh join scenes sc on sh.scene_id=sc.id
      join stored_images a on a.id::text = sh.production->>'pictureId'
      where sc.story_id=${stories.id} and sh.deleted_at is null and sc.deleted_at is null
        and a.universe_id=${universes.id} and a.asset_type='image' and a.ready_at is not null and a.archived_at is null
      order by sc.position,sh.position limit 1)`,
  }).from(stories).innerJoin(universes, eq(universes.id, stories.universeId))
    .leftJoin(storyTimelines, eq(storyTimelines.storyId, stories.id))
    .where(and(eq(stories.universeId, universeId), universeAccessCondition(actorId),
      isNull(universes.deletedAt), isNull(stories.deletedAt)))
    .orderBy(stories.season, stories.episode, desc(stories.createdAt));
}
