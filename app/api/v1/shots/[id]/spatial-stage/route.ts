import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { locations, locationVersions, scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  analyzeSpatialShot,
  checkAxisLineCrossed,
  shotSpatialBlockingSchema,
  spatialStageSchema,
} from "@/modules/story/spatial-math";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";

const saveSpatialStageInput = z.strictObject({
  spatialStage: spatialStageSchema.optional(),
  spatialBlocking: shotSpatialBlockingSchema.optional(),
});

async function loadShotSpatialContext(actorId: string, shotId: string) {
  const db = getDatabase();
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
      ownerUserId: universes.ownerUserId,
    })
    .from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(shots.id, shotId),
        universeAccessCondition(actorId),
        isNull(shots.deletedAt),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const [[loc], [priorShot]] = await Promise.all([
    row.scene.locationVersionId
      ? db
          .select({
            versionId: locationVersions.id,
            name: locations.name,
            details: locationVersions.details,
            revision: locationVersions.revision,
          })
          .from(locationVersions)
          .innerJoin(locations, eq(locations.id, locationVersions.locationId))
          .where(eq(locationVersions.id, row.scene.locationVersionId))
          .limit(1)
      : Promise.resolve([]),
    db
      .select({ id: shots.id, title: shots.title, production: shots.production })
      .from(shots)
      .where(and(eq(shots.sceneId, row.scene.id), lt(shots.position, row.shot.position), isNull(shots.deletedAt)))
      .orderBy(desc(shots.position))
      .limit(1),
  ]);

  const stage = loc?.details?.spatialStage ?? null;
  const blocking = row.shot.production.spatialBlocking ?? null;
  const analysis = stage && blocking
    ? analyzeSpatialShot(stage, blocking, `${row.shot.visualPrompt} ${row.shot.action}`)
    : null;
  const axisCheck = checkAxisLineCrossed(stage, priorShot?.production?.spatialBlocking, blocking);

  return {
    db,
    row,
    loc: loc ?? null,
    stage,
    blocking,
    priorShotBlocking: priorShot?.production?.spatialBlocking ?? null,
    analysis,
    axisCheck,
  };
}

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const shotId = z.uuid().parse((await params).id);
    const ctx = await loadShotSpatialContext(actorId, shotId);
    return {
      shotId,
      locationVersionId: ctx.loc?.versionId ?? null,
      locationName: ctx.loc?.name ?? null,
      spatialStage: ctx.stage,
      spatialBlocking: ctx.blocking,
      priorShotBlocking: ctx.priorShotBlocking,
      analysis: ctx.analysis,
      axisCheck: ctx.axisCheck,
    };
  });
}

export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    const shotId = z.uuid().parse((await params).id);
    const body = saveSpatialStageInput.parse(await readJson(request, 128_000));
    const ctx = await loadShotSpatialContext(actorId, shotId);

    await editUniverseContent(actorId, ctx.row.story.universeId, async (tx) => {
      if (body.spatialStage && ctx.loc) {
        await tx
          .update(locationVersions)
          .set({
            details: { ...(ctx.loc.details ?? {}), spatialStage: body.spatialStage },
            revision: ctx.loc.revision + 1,
          })
          .where(eq(locationVersions.id, ctx.loc.versionId));
      }

      if (body.spatialBlocking) {
        await tx
          .update(shots)
          .set({
            production: { ...(ctx.row.shot.production ?? {}), spatialBlocking: body.spatialBlocking },
            revision: ctx.row.shot.revision + 1,
          })
          .where(eq(shots.id, shotId));
      }
    });

    const nextStage = body.spatialStage ?? ctx.stage;
    const nextBlocking = body.spatialBlocking ?? ctx.blocking;
    const analysis = nextStage && nextBlocking
      ? analyzeSpatialShot(nextStage, nextBlocking, `${ctx.row.shot.visualPrompt} ${ctx.row.shot.action}`)
      : null;
    const axisCheck = checkAxisLineCrossed(nextStage, ctx.priorShotBlocking, nextBlocking);

    return {
      shotId,
      locationVersionId: ctx.loc?.versionId ?? null,
      spatialStage: nextStage,
      spatialBlocking: nextBlocking,
      analysis,
      axisCheck,
    };
  });
}
