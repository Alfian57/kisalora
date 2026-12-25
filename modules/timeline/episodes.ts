import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { stories, storyTimelines } from "@/db/schema";
import { getUniverse } from "@/modules/universe/service";
import { compositionSchema, durationMs } from "./composition";

export type EditorEpisodeSummary = {
  id: string;
  title: string;
  season: number | null;
  episode: number | null;
  language: string;
  clipCount: number;
  durationMs: number;
  hasTimeline: boolean;
  revision: number;
};

export async function listEditorEpisodes(actorId: string, universeId: string): Promise<EditorEpisodeSummary[]> {
  await getUniverse(actorId, universeId);
  const rows = await getDatabase()
    .select({
      id: stories.id,
      title: stories.title,
      season: stories.season,
      episode: stories.episode,
      language: stories.language,
      revision: storyTimelines.revision,
      composition: storyTimelines.composition,
    })
    .from(stories)
    .leftJoin(storyTimelines, eq(storyTimelines.storyId, stories.id))
    .where(and(eq(stories.universeId, universeId), isNull(stories.deletedAt)))
    .orderBy(asc(stories.season), asc(stories.episode), asc(stories.createdAt));

  return rows.map((row) => {
    const parsed = row.composition ? compositionSchema.safeParse(row.composition) : null;
    const comp = parsed?.success ? parsed.data : null;
    return {
      id: row.id,
      title: row.title,
      season: row.season,
      episode: row.episode,
      language: row.language,
      clipCount: comp?.clips.length ?? 0,
      durationMs: comp ? durationMs(comp) : 0,
      hasTimeline: Boolean(comp && comp.clips.length > 0),
      revision: row.revision ?? 0,
    };
  });
}
