import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { editUniverseContent } from "@/modules/universe/service";
import { applyAutoReframeComposition, type FocalPointHint } from "./auto-reframe-core";
import type { TimelineAspectRatio } from "./composition";
import { readTimeline, saveTimeline } from "./service";

/**
 * Server runner for 0-credit Smart Auto-Reframe (16:9 <-> 9:16 / 1:1 / 4:5).
 * Reads `keyframeQaSummary.faceBox2d` and `spatialBlocking.actors` to keep subjects centered.
 */
export async function runTimelineAutoReframe(
  actorId: string,
  storyId: string,
  input: {
    revision: number;
    targetAspect: TimelineAspectRatio;
  },
) {
  const db = getDatabase();
  const [storyMeta] = await db
    .select({ universeId: stories.universeId })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);
  if (!storyMeta) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  await editUniverseContent(actorId, storyMeta.universeId, async (_tx, limits) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }, false);

  const timeline = await readTimeline(actorId, storyId);
  if (timeline.revision !== input.revision) {
    throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  }

  const shotIds = [...new Set(timeline.composition.clips.map((c) => c.shotId).filter((id): id is string => Boolean(id)))];
  const focalByShotId = new Map<string, FocalPointHint>();

  if (shotIds.length > 0) {
    const shotRows = await db
      .select({ id: shots.id, production: shots.production })
      .from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .where(and(eq(scenes.storyId, storyId), inArray(shots.id, shotIds), isNull(shots.deletedAt)));

    for (const row of shotRows) {
      const box = row.production?.keyframeQaSummary?.faceBox2d;
      if (box && box.length === 4) {
        const [ymin, xmin, ymax, xmax] = box;
        focalByShotId.set(row.id, {
          focalX: Math.max(0.1, Math.min(0.9, (xmin + xmax) / 2000)),
          focalY: Math.max(0.1, Math.min(0.9, (ymin + ymax) / 2000)),
        });
        continue;
      }
      const actor = row.production?.spatialBlocking?.actors?.[0];
      if (actor?.frameRegion) {
        focalByShotId.set(row.id, {
          focalX: actor.frameRegion === "frame-left" ? 0.32 : actor.frameRegion === "frame-right" ? 0.68 : 0.5,
          focalY: 0.42,
        });
      }
    }
  }

  const { composition: nextComposition, reframedCount } = applyAutoReframeComposition(
    timeline.composition,
    input.targetAspect,
    focalByShotId,
  );

  const saved = await saveTimeline(actorId, storyId, {
    revision: input.revision,
    composition: nextComposition,
  });

  return {
    revision: saved.revision,
    composition: nextComposition,
    targetAspect: input.targetAspect,
    reframedCount,
  };
}
