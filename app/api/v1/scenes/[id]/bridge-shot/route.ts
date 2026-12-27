import { shotScreenDirection } from "@/modules/story/video-guardrails";
import { and, count, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  universes,
  type SceneCutGrammar,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { recordStorySnapshot } from "@/modules/history/entity-history";
import { enforceCount } from "@/modules/plans/entitlements";
import {
  analyzeSceneTransition,
  computeInheritedSceneState,
} from "@/modules/story/continuity-bridge";
import { universeId } from "@/modules/universe/schemas";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";

const cutGrammarEnum = z.enum(["continuous", "j-cut", "l-cut", "dissolve", "fade-black", "match-cut", "time-skip"]);

const bridgeActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("insert_bridge_shot"),
    title: z.string().trim().min(1).max(120).optional(),
    shotAction: z.string().trim().min(5).max(2000).optional(),
    visualPrompt: z.string().trim().max(2400).optional(),
    camera: z.string().trim().max(160).optional(),
    durationMs: z.number().int().min(1000).max(10_000).optional(),
  }),
  z.strictObject({
    action: z.literal("weave_arrival"),
    arrivalNote: z.string().trim().min(5).max(1200).optional(),
  }),
  z.strictObject({
    action: z.literal("apply_cut_grammar"),
    cutGrammar: cutGrammarEnum,
    audioPreLapMs: z.number().int().min(0).max(2500).optional(),
    transitionNote: z.string().trim().max(500).optional(),
  }),
]);

const cutGrammarTransitionLabel: Record<SceneCutGrammar, string> = {
  continuous: "Continuous spatial match cut",
  "j-cut": "J-Cut audio pre-lap bridging smoothly into the new room",
  "l-cut": "L-Cut ambient sound carry-over into the next scene",
  dissolve: "Cross dissolve smoothly blending scene transition",
  "fade-black": "Fade to black signaling a clear scene break",
  "match-cut": "Visual match cut aligning motion & framing across scenes",
  "time-skip": "Time-skip dissolve indicating passage of time",
};

export async function POST(
  request: Request,
  context: RouteContext<"/api/v1/scenes/[id]/bridge-shot">,
) {
  return accountMutation(request, async (actorId) => {
    const sceneId = universeId.parse((await context.params).id);
    const body = bridgeActionSchema.parse(await readJson(request));
    const db = getDatabase();

    const [target] = await db
      .select({
        scene: scenes,
        universeId: stories.universeId,
      })
      .from(scenes)
      .innerJoin(stories, eq(stories.id, scenes.storyId))
      .innerJoin(universes, eq(universes.id, stories.universeId))
      .where(and(
        eq(scenes.id, sceneId),
        universeAccessCondition(actorId),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ))
      .limit(1);
    if (!target) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    return editUniverseContent(actorId, target.universeId, async (tx, limits) => {
      const [scene] = await tx
        .select()
        .from(scenes)
        .where(and(eq(scenes.id, sceneId), isNull(scenes.deletedAt)))
        .limit(1);
      if (!scene) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

      const [prevScene] = await tx
        .select()
        .from(scenes)
        .where(and(eq(scenes.storyId, scene.storyId), lt(scenes.position, scene.position), isNull(scenes.deletedAt)))
        .orderBy(desc(scenes.position))
        .limit(1);

      const [sceneShots, prevLastShots] = await Promise.all([
        tx
          .select()
          .from(shots)
          .where(and(eq(shots.sceneId, scene.id), isNull(shots.deletedAt)))
          .orderBy(shots.position),
        prevScene
          ? tx
              .select()
              .from(shots)
              .where(and(eq(shots.sceneId, prevScene.id), isNull(shots.deletedAt)))
              .orderBy(desc(shots.position))
              .limit(1)
          : Promise.resolve([]),
      ]);

      const [prevLocRows, nextLocRows] = await Promise.all([
        prevScene?.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name, description: locationVersions.description })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, prevScene.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
        scene.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name, description: locationVersions.description })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, scene.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
      ]);
      const prevLoc = prevLocRows[0];
      const nextLoc = nextLocRows[0];

      let locationConnectionNote: string | null = null;
      if (prevLoc && nextLoc && prevLoc.locationId !== nextLoc.locationId) {
        const [conn] = await tx
          .select({ label: locationConnections.label, travelTime: locationConnections.travelTime, description: locationConnections.description })
          .from(locationConnections)
          .where(and(
            eq(locationConnections.universeId, target.universeId),
            or(
              and(eq(locationConnections.sourceLocationId, prevLoc.locationId), eq(locationConnections.targetLocationId, nextLoc.locationId)),
              and(eq(locationConnections.sourceLocationId, nextLoc.locationId), eq(locationConnections.targetLocationId, prevLoc.locationId), eq(locationConnections.direction, "mutual")),
            ),
          ))
          .limit(1);
        if (conn) {
          locationConnectionNote = [conn.label, conn.travelTime, conn.description].filter(Boolean).join(" · ");
        }
      }

      const prevLast = prevLastShots[0] ?? null;
      const nextFirst = sceneShots[0] ?? null;
      const diagnosis = prevScene
        ? analyzeSceneTransition(
            {
              id: prevScene.id,
              position: prevScene.position,
              title: prevScene.title,
              summary: prevScene.summary,
              transition: prevScene.transition,
              locationVersionId: prevScene.locationVersionId,
              locationId: prevLoc?.locationId ?? null,
              locationName: prevLoc?.name ?? null,
              locationDescription: prevLoc?.description ?? null,
              before: prevScene.before,
              after: prevScene.after,
              continuitySnapshot: prevScene.continuitySnapshot ?? {},
              lastShot: prevLast
                ? {
                    id: prevLast.id,
                    title: prevLast.title,
                    action: prevLast.action,
                    camera: prevLast.camera,
                    characterVersionId: prevLast.characterVersionId,
                    pictureId: prevLast.production.pictureId ?? null,
                    videoId: prevLast.production.videoId ?? null,
                    tailFrameAssetId: prevLast.tailFrameAssetId ?? null,
                    screenDirection: shotScreenDirection(prevLast),
                  }
                : null,
            },
            {
              id: scene.id,
              position: scene.position,
              title: scene.title,
              summary: scene.summary,
              transition: scene.transition,
              locationVersionId: scene.locationVersionId,
              locationId: nextLoc?.locationId ?? null,
              locationName: nextLoc?.name ?? null,
              locationDescription: nextLoc?.description ?? null,
              before: scene.before,
              after: scene.after,
              continuitySnapshot: scene.continuitySnapshot ?? {},
              firstShot: nextFirst
                ? {
                    id: nextFirst.id,
                    title: nextFirst.title,
                    action: nextFirst.action,
                    camera: nextFirst.camera,
                    characterVersionId: nextFirst.characterVersionId,
                    pictureId: nextFirst.production.pictureId ?? null,
                    videoId: nextFirst.production.videoId ?? null,
                    screenDirection: shotScreenDirection(nextFirst),
                  }
                : null,
            },
            { locationConnectionNote },
          )
        : null;

      if (body.action === "insert_bridge_shot") {
        const [{ used }] = await tx
          .select({ used: count() })
          .from(shots)
          .where(and(eq(shots.sceneId, scene.id), isNull(shots.deletedAt)));
        enforceCount(used, limits.shots);

        // Shift existing positions down cleanly (offset +10000 first to avoid unique index collision if any)
        const existingOrdered = await tx
          .select({ id: shots.id, position: shots.position })
          .from(shots)
          .where(eq(shots.sceneId, scene.id))
          .orderBy(desc(shots.position));
        for (const item of existingOrdered) {
          await tx
            .update(shots)
            .set({ position: item.position + 1 })
            .where(eq(shots.id, item.id));
        }

        const blueprint = diagnosis?.suggestedBridgeShot;
        const [createdShot] = await tx
          .insert(shots)
          .values({
            sceneId: scene.id,
            position: 1,
            title: body.title ?? blueprint?.title ?? `Bridge into ${scene.title}`.slice(0, 120),
            action: body.shotAction ?? blueprint?.action ?? `Connective arrival shot smoothly entering ${scene.title}.`,
            visualPrompt: body.visualPrompt ?? blueprint?.visualPrompt ?? "",
            camera: body.camera ?? blueprint?.camera ?? "Medium tracking push-in toward entrance threshold",
            durationMs: body.durationMs ?? blueprint?.durationMs ?? 5000,
            characterVersionId: blueprint?.characterVersionId ?? nextFirst?.characterVersionId ?? prevLast?.characterVersionId ?? null,
            continuityMeta: {
              isBridgeShot: true,
              relayFromShotId: prevLast?.id ?? null,
              continuityWeave: diagnosis?.suggestedArrivalWeave,
            },
            production: { status: "draft" },
          })
          .returning();

        const inheritedBefore = computeInheritedSceneState(prevScene?.after, scene.before).effectiveBefore;
        await tx
          .update(scenes)
          .set({
            before: inheritedBefore,
            revision: sql`${scenes.revision} + 1`,
            continuitySnapshot: {
              ...(scene.continuitySnapshot ?? {}),
              bridgeArrivalNote: diagnosis?.suggestedArrivalWeave ?? scene.continuitySnapshot?.bridgeArrivalNote,
            },
          })
          .where(eq(scenes.id, scene.id));

        await recordStorySnapshot(tx, {
          storyId: scene.storyId,
          actorUserId: actorId,
          changeType: "shot_created",
          summary: `Bridge shot: ${createdShot.title}`.slice(0, 120),
        });

        return { action: body.action, sceneId: scene.id, shot: createdShot };
      }

      if (body.action === "weave_arrival") {
        const arrivalNote = body.arrivalNote ?? diagnosis?.suggestedArrivalWeave ?? `Smoothly continuing from the previous scene into ${scene.title}.`;
        const inheritedBefore = computeInheritedSceneState(prevScene?.after, scene.before).effectiveBefore;
        await tx
          .update(scenes)
          .set({
            before: inheritedBefore,
            revision: sql`${scenes.revision} + 1`,
            continuitySnapshot: {
              ...(scene.continuitySnapshot ?? {}),
              bridgeArrivalNote: arrivalNote,
            },
          })
          .where(eq(scenes.id, scene.id));

        if (nextFirst) {
          await tx
            .update(shots)
            .set({
              continuityMeta: {
                ...(nextFirst.continuityMeta ?? {}),
                continuityWeave: arrivalNote,
                relayFromShotId: prevLast?.id ?? nextFirst.continuityMeta?.relayFromShotId ?? null,
              },
              revision: sql`${shots.revision} + 1`,
            })
            .where(eq(shots.id, nextFirst.id));
        }

        await recordStorySnapshot(tx, {
          storyId: scene.storyId,
          actorUserId: actorId,
          changeType: "scene_edited",
          summary: `Continuity weave on ${scene.title}`.slice(0, 120),
        });

        return { action: body.action, sceneId: scene.id, arrivalNote, updatedShotId: nextFirst?.id ?? null };
      }

      const preLap = body.audioPreLapMs ?? (body.cutGrammar === "j-cut" || body.cutGrammar === "l-cut" ? 800 : 0);
      const nextTransition = body.transitionNote ?? cutGrammarTransitionLabel[body.cutGrammar];
      await tx
        .update(scenes)
        .set({
          transition: nextTransition,
          revision: sql`${scenes.revision} + 1`,
          continuitySnapshot: {
            ...(scene.continuitySnapshot ?? {}),
            cutGrammar: body.cutGrammar,
            audioPreLapMs: preLap,
          },
        })
        .where(eq(scenes.id, scene.id));

      await recordStorySnapshot(tx, {
        storyId: scene.storyId,
        actorUserId: actorId,
        changeType: "scene_edited",
        summary: `Cut grammar (${body.cutGrammar}) on ${scene.title}`.slice(0, 120),
      });

      return {
        action: body.action,
        sceneId: scene.id,
        cutGrammar: body.cutGrammar,
        audioPreLapMs: preLap,
        transition: nextTransition,
      };
    }, true);
  }, 200);
}
