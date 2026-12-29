import "server-only";
import { and, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import type { Transaction } from "@/db/connect";
import { generationJobs, scenes, shots, storedImages, stories, storyTimelines, timelineCheckpoints, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { recordTimelineSnapshot } from "@/modules/history/entity-history";
import { enforceCount } from "@/modules/plans/entitlements";
import type { PlanLimits } from "@/modules/plans/catalog";
import { getStory } from "@/modules/story/service";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { compositionSchema, emptyComposition, validateSources, type Composition } from "./composition";
import { captionResultSchema } from "@/modules/generation/caption-contracts";
import { replaceCaptionsInRange } from "./editing";
import type { checkpointInput, Snapshot } from "./contracts";

const fields = { revision: storyTimelines.revision, composition: storyTimelines.composition };
const checkpointFields = {
  id: timelineCheckpoints.id, name: timelineCheckpoints.name,
  revision: timelineCheckpoints.revision, createdAt: timelineCheckpoints.createdAt,
};
const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

export async function readTimeline(actorId: string, storyId: string) {
  const [row] = await getDatabase().select({ timeline: fields }).from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .leftJoin(storyTimelines, eq(storyTimelines.storyId, stories.id))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt), universeAccessCondition(actorId)));
  if (!row) throw missing();
  const checkpoints = await getDatabase().select(checkpointFields).from(timelineCheckpoints)
    .where(eq(timelineCheckpoints.storyId, storyId)).orderBy(desc(timelineCheckpoints.createdAt));
  if (!row.timeline) return { revision: 0, composition: emptyComposition(), checkpoints };
  return {
    revision: row.timeline.revision,
    composition: compositionSchema.parse(row.timeline.composition),
    checkpoints,
  };
}

type EditContext = {
  tx: Transaction; limits: PlanLimits; ownerId: string; universeId: string; current: Snapshot;
};

async function edit<T>(actorId: string, storyId: string, revision: number | null,
  operation: (context: EditContext) => Promise<T>) {
  const { universeId } = await getStory(actorId, storyId);
  return editUniverseContent(actorId, universeId, async (tx, limits, ownerId) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    // The parent lock serializes first writes, replacements and checkpoint operations.
    const [parent] = await tx.select({ id: stories.id }).from(stories).where(and(
      eq(stories.id, storyId), eq(stories.universeId, universeId), isNull(stories.deletedAt),
    )).for("update");
    if (!parent) throw missing();
    const [current = { revision: 0, composition: emptyComposition() }] = await tx.select(fields)
      .from(storyTimelines).where(eq(storyTimelines.storyId, storyId));
    if (revision !== null && revision !== current.revision) {
      throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    }
    return operation({ tx, limits, ownerId, universeId, current });
  }, revision !== null);
}

async function persist({ tx, universeId, ownerId, current }: EditContext,
  storyId: string, actorId: string, rawComposition: Composition) {
  const composition = compositionSchema.parse(rawComposition);
  const ids = [...new Set(composition.clips.flatMap(({ assetId }) => assetId ? [assetId] : []))];
  const assets = ids.length ? await tx.select({
    id: storedImages.id, type: storedImages.assetType, durationMs: storedImages.durationMs,
  }).from(storedImages).where(and(
    inArray(storedImages.id, ids), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
    isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
  )) : [];
  if (assets.length !== ids.length) throw missing();
  if (!validateSources(composition, assets)) throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
  const shotIds = [...new Set(composition.clips.flatMap(({ shotId }) => shotId ? [shotId] : []))];
  if (shotIds.length) {
    // Keep provenance of footage already in the edit after a storyboard shot is retired.
    const owned = await tx.select({ id: shots.id }).from(shots).innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .where(and(eq(scenes.storyId, storyId), inArray(shots.id, shotIds)));
    if (owned.length !== shotIds.length) throw missing();
  }
  const values = { composition, revision: current.revision + 1, updatedBy: actorId, updatedAt: new Date() };
  await tx.update(stories).set({ updatedAt: values.updatedAt }).where(eq(stories.id, storyId));
  const [saved] = await tx.insert(storyTimelines).values({ ...values, storyId })
    .onConflictDoUpdate({ target: storyTimelines.storyId, set: values }).returning(fields);
  await recordTimelineSnapshot(tx, {
    universeId,
    storyId,
    composition,
    actorUserId: actorId,
    changeType: "timeline_saved",
    coalesceWindowMs: 30_000,
  });
  return saved;
}

export function saveTimeline(actorId: string, storyId: string, input: Snapshot) {
  return edit(actorId, storyId, input.revision, (context) => persist(context, storyId, actorId, input.composition));
}

export function createCheckpoint(actorId: string, storyId: string, input: z.output<typeof checkpointInput>) {
  return edit(actorId, storyId, input.revision, async ({ tx, limits, current }) => {
    const [{ used }] = await tx.select({ used: count() }).from(timelineCheckpoints)
      .where(eq(timelineCheckpoints.storyId, storyId));
    enforceCount(used, limits.versions);
    const [checkpoint] = await tx.insert(timelineCheckpoints)
      .values({ ...current, storyId, name: input.name, createdBy: actorId }).returning(checkpointFields);
    return checkpoint;
  });
}

export function restoreCheckpoint(actorId: string, storyId: string, id: string, revision: number) {
  return edit(actorId, storyId, revision, async (context) => {
    const [checkpoint] = await context.tx.select({ composition: timelineCheckpoints.composition }).from(timelineCheckpoints)
      .where(and(eq(timelineCheckpoints.id, id), eq(timelineCheckpoints.storyId, storyId)));
    if (!checkpoint) throw missing();
    return persist(context, storyId, actorId, compositionSchema.parse(checkpoint.composition));
  });
}

export function deleteCheckpoint(actorId: string, storyId: string, id: string) {
  return edit(actorId, storyId, null, async ({ tx }) => {
    const [deleted] = await tx.delete(timelineCheckpoints)
      .where(and(eq(timelineCheckpoints.id, id), eq(timelineCheckpoints.storyId, storyId)))
      .returning({ id: timelineCheckpoints.id });
    if (!deleted) throw missing();
    return deleted;
  });
}

export function applyGeneratedCaptions(actorId: string, storyId: string, jobId: string, revision: number) {
  return edit(actorId, storyId, null, async (context) => {
    const [job] = await context.tx.select({ result: generationJobs.result }).from(generationJobs)
      .where(and(eq(generationJobs.id, jobId), eq(generationJobs.ownerUserId, actorId),
        eq(generationJobs.universeId, context.universeId), eq(generationJobs.status, "COMPLETED"))).for("update");
    const parsed = captionResultSchema.safeParse(job?.result);
    if (!parsed.success || parsed.data.storyId !== storyId) throw missing();
    const result = parsed.data;
    if (result.appliedRevision !== undefined) return context.current;
    if (result.revision !== context.current.revision || revision !== context.current.revision) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    const composition = replaceCaptionsInRange(context.current.composition, result.captions, result.range, result.replaceExisting);
    if (composition === context.current.composition) throw new ApiError(409, "TRACK_LOCKED", "errors.conflict");
    const saved = await persist(context, storyId, actorId, composition);
    await context.tx.update(generationJobs).set({ result: { ...result, appliedRevision: saved.revision } })
      .where(eq(generationJobs.id, jobId));
    return saved;
  });
}
