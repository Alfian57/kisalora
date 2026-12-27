import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { scenes, shots, stories, storyAcknowledgments, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { shotContinuity } from "./continuity";

async function projectForShot(actorId: string, shotId: string) {
  const [project] = await getDatabase().select({ id: universes.id, owner: universes.ownerUserId }).from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId)).innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(shots.id, shotId), universeAccessCondition(actorId), isNull(universes.deletedAt)));
  if (!project) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return project;
}

export async function readContinuity(actorId: string, shotId: string) {
  const project = await projectForShot(actorId, shotId);
  return getDatabase().transaction(async (tx) => {
    const { limits } = await readEffectivePlan(tx, project.owner, new Date(), project.id);
    const { stamp, warnings, prompt, shotDirection, continuityAnchor, previousTailFrameId, inheritedState, bridgeDiagnosis, defaultAspectRatio } = await shotContinuity(tx, project.owner, project.id, shotId, limits.advancedContinuity);
    return { stamp, warnings, prompt, shotDirection, continuityAnchor, previousTailFrameId, inheritedState, bridgeDiagnosis, defaultAspectRatio };
  });
}

export async function acknowledgeContinuity(actorId: string, shotId: string, warningIds: string[]) {
  const { id } = await projectForShot(actorId, shotId);
  return editUniverseContent(actorId, id, async (tx, limits, ownerId) => {
    const { warnings } = await shotContinuity(tx, ownerId, id, shotId, limits.advancedContinuity);
    if (warningIds.some((key) => !warnings.some((warning) => warning.id === key))) {
      throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    }
    await tx.insert(storyAcknowledgments).values(warningIds.map((warningId) => ({
      shotId, ownerId, warningId,
    }))).onConflictDoNothing();
    return { acknowledged: warningIds.length };
  });
}
