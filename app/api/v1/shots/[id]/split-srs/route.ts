import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { dialogueLines, scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { castIds } from "@/modules/story/production";
import { editUniverseContent } from "@/modules/universe/service";

const splitSrsInput = z.strictObject({});

/**
 * 0-Credit 1-Click Split Multi-Speaker Shot -> Single-Speaker Shot-Reverse-Shot (SRS) Beats:
 * Eliminates native multi-speaker voice bleed and lip-sync confusion by breaking a multi-speaker
 * dialogue shot into alternating frontal/3-4 medium close-ups with mirrored screen directions
 * and re-timed dialogue lines per speaker.
 */
export function POST(
  request: Request,
  context: RouteContext<"/api/v1/shots/[id]/split-srs">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `shot:split-srs:${actorId}`,
      max: 20,
      windowSeconds: 300,
    });
    const shotId = z.uuid().parse((await context.params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    if (hasJson) {
      splitSrsInput.parse(await readJson(request, 4_000));
    }
    const db = getDatabase();

    const [row] = await db
      .select({
        shot: shots,
        scene: scenes,
        story: stories,
      })
      .from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .innerJoin(universes, eq(universes.id, stories.universeId))
      .where(
        and(
          eq(shots.id, shotId),
          isNull(shots.deletedAt),
          isNull(scenes.deletedAt),
          isNull(stories.deletedAt),
          isNull(universes.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    return editUniverseContent(actorId, row.story.universeId, async (tx) => {
      const lines = await tx
        .select()
        .from(dialogueLines)
        .where(eq(dialogueLines.shotId, shotId))
        .orderBy(asc(dialogueLines.startMs));

      const uniqueSpeakers = [...new Set(lines.map((l) => l.speaker.trim()).filter(Boolean))];
      const allCast = castIds(row.shot);

      if (uniqueSpeakers.length < 2 && allCast.length < 2) {
        throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
      }

      const groups: Array<{
        speaker: string;
        characterVersionId: string | null;
        lines: typeof lines;
      }> = uniqueSpeakers.length >= 2
        ? uniqueSpeakers.slice(0, 4).map((speaker, idx) => ({
            speaker,
            characterVersionId: allCast[idx] ?? row.shot.characterVersionId ?? null,
            lines: lines.filter((l) => l.speaker.trim() === speaker),
          }))
        : allCast.slice(0, 2).map((charVerId, idx) => ({
            speaker: `Speaker ${idx + 1}`,
            characterVersionId: charVerId,
            lines: idx === 0 ? lines : [],
          }));

      const extraCount = groups.length - 1;
      const now = new Date();
      // Shift subsequent shots in the same scene to make room for the new SRS beats
      await tx
        .update(shots)
        .set({ position: sql`${shots.position} + ${extraCount}` })
        .where(and(eq(shots.sceneId, row.scene.id), gt(shots.position, row.shot.position), isNull(shots.deletedAt)));

      const baseDir = row.shot.production.screenDirection === "right-to-left" ? "right-to-left" : "left-to-right";
      const altDir = baseDir === "left-to-right" ? "right-to-left" : "left-to-right";
      const baseDuration = Math.max(3000, Math.round(row.shot.durationMs / groups.length));

      // Update original shot as Beat #1 (Speaker 1 single)
      const firstGroup = groups[0]!;
      const firstDur = firstGroup.lines.length
        ? Math.min(12_000, Math.max(3000, (firstGroup.lines.at(-1)!.endMs - firstGroup.lines[0]!.startMs) + 800))
        : baseDuration;
      await tx
        .update(shots)
        .set({
          title: `${row.shot.title} · SRS 1 (${firstGroup.speaker})`.slice(0, 120),
          characterVersionId: firstGroup.characterVersionId,
          durationMs: firstDur,
          production: {
            ...row.shot.production,
            cameraAngleMode: "manual",
            cameraAngle: "medium_close_up",
            screenDirection: baseDir,
            castVersionIds: [],
          },
          revision: row.shot.revision + 1,
        })
        .where(eq(shots.id, shotId));

      const createdShotIds: string[] = [];
      for (let i = 1; i < groups.length; i += 1) {
        const g = groups[i]!;
        const span = g.lines.length
          ? Math.min(12_000, Math.max(3000, (g.lines.at(-1)!.endMs - g.lines[0]!.startMs) + 800))
          : baseDuration;
        const [inserted] = await tx
          .insert(shots)
          .values({
            sceneId: row.scene.id,
            position: row.shot.position + i,
            title: `${row.shot.title} · SRS ${i + 1} (${g.speaker})`.slice(0, 120),
            action: `${g.speaker} speaks in reverse-angle single matching prior eyeline: ${row.shot.action}`.slice(0, 2000),
            visualPrompt: row.shot.visualPrompt,
            camera: "3/4 medium close-up reverse single",
            characterVersionId: g.characterVersionId,
            durationMs: span,
            production: {
              ...row.shot.production,
              status: "draft",
              pictureId: null,
              videoId: null,
              takeIds: [],
              cameraAngleMode: "manual",
              cameraAngle: "medium_close_up",
              screenDirection: i % 2 === 1 ? altDir : baseDir,
              castVersionIds: [],
            },
            continuityMeta: row.shot.continuityMeta,
          })
          .returning({ id: shots.id });
        createdShotIds.push(inserted!.id);

        const offsetBase = g.lines[0]?.startMs ?? 0;
        for (const line of g.lines) {
          const nextStart = Math.max(0, line.startMs - offsetBase);
          const nextEnd = Math.min(span, Math.max(nextStart + 300, line.endMs - offsetBase));
          await tx
            .update(dialogueLines)
            .set({
              shotId: inserted!.id,
              startMs: nextStart,
              endMs: nextEnd,
              revision: line.revision + 1,
              updatedAt: now,
            })
            .where(eq(dialogueLines.id, line.id));
        }
      }

      await tx
        .update(stories)
        .set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
        .where(eq(stories.id, row.story.id));

      return {
        originalShotId: shotId,
        createdShotIds,
        totalBeats: groups.length,
      };
    });
  }, 201);
}
