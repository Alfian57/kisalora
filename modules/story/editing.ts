import "server-only";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import { dialogueLines, scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import { assertApprovedReference } from "./references";
import type { reorderInput, sceneUpdate, shotUpdate, storyUpdate } from "./schemas";
import { checkEpisode, checkProduction } from "./links";
import { getStory } from "./service";

const missing = () => new ApiError(404, "NOT_FOUND", "errors.notFound");
const conflict = () => new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");

async function scopedScene(ownerId: string, sceneId: string) {
  const [row] = await getDatabase().select({ universeId: stories.universeId }).from(scenes)
    .innerJoin(stories, eq(stories.id, scenes.storyId)).innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(scenes.id, sceneId), universeAccessCondition(ownerId), isNull(scenes.deletedAt),
      isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!row) throw missing();
  return row;
}

async function scopedShot(ownerId: string, id: string) {
  const [shot] = await getDatabase().select({ sceneId: shots.sceneId }).from(shots)
    .where(and(eq(shots.id, id), isNull(shots.deletedAt)));
  if (!shot) throw missing();
  const row = await scopedScene(ownerId, shot.sceneId);
  return { ...row, sceneId: shot.sceneId };
}

export async function editStory(ownerId: string, id: string, input: z.infer<typeof storyUpdate> | { revision: number }) {
  const { universeId } = await getStory(ownerId, id);
  const { revision, ...fields } = input;
  return editUniverseContent(ownerId, universeId, async (tx) => {
    if ("title" in input) await checkEpisode(tx, universeId, input, id);
    const [result] = await tx.update(stories).set({
      ...fields, ...("title" in input ? {} : { deletedAt: new Date() }),
      revision: revision + 1, updatedAt: new Date(),
    }).where(and(eq(stories.id, id), eq(stories.revision, revision), isNull(stories.deletedAt))).returning({ id: stories.id });
    if (!result) throw conflict();
    return result;
  });
}

export async function editScene(ownerId: string, id: string, input: z.infer<typeof sceneUpdate> | { revision: number }) {
  const { universeId } = await scopedScene(ownerId, id);
  const { revision, ...fields } = input;
  return editUniverseContent(ownerId, universeId, async (tx) => {
    const [parent] = await tx.select({ id: stories.id }).from(scenes).innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(scenes.id, id), isNull(stories.deletedAt)));
    if (!parent) throw missing();
    if ("locationVersionId" in input && input.locationVersionId) {
      await assertApprovedReference(tx, universeId, "location", input.locationVersionId);
    }
    const [result] = await tx.update(scenes).set({
      ...fields, ...("title" in input ? {} : { deletedAt: new Date() }), revision: revision + 1,
    }).where(and(eq(scenes.id, id), eq(scenes.revision, revision), isNull(scenes.deletedAt))).returning({ id: scenes.id });
    if (!result) throw conflict();
    await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() }).where(eq(stories.id, parent.id));
    return result;
  });
}

export async function editShot(ownerId: string, id: string, input: z.infer<typeof shotUpdate> | { revision: number }) {
  const { universeId, sceneId } = await scopedShot(ownerId, id);
  const { revision, ...fields } = input;
  return editUniverseContent(ownerId, universeId, async (tx) => {
    const [parent] = await tx.select({ id: scenes.id }).from(scenes).innerJoin(stories, eq(stories.id, scenes.storyId))
      .where(and(eq(scenes.id, sceneId), isNull(scenes.deletedAt), isNull(stories.deletedAt)));
    if (!parent) throw missing();
    if ("characterVersionId" in input) {
      const [current] = await tx.select({ production: shots.production }).from(shots)
        .where(and(eq(shots.id, id), eq(shots.revision, revision), isNull(shots.deletedAt)));
      if (!current) throw conflict();
      await checkProduction(tx, universeId, { ...input, production: input.production ?? current.production });
      const [outside] = await tx.select({ id: dialogueLines.id }).from(dialogueLines)
        .where(and(eq(dialogueLines.shotId, id), gt(dialogueLines.endMs, input.durationMs))).limit(1);
      if (outside) throw new ApiError(422, "DIALOGUE_OUT_OF_RANGE", "errors.validation");
    }
    const [result] = await tx.update(shots).set({
      ...fields, ...("title" in input ? {} : { deletedAt: new Date() }), revision: revision + 1,
    }).where(and(eq(shots.id, id), eq(shots.revision, revision), isNull(shots.deletedAt))).returning({ id: shots.id });
    if (!result) throw conflict();
    await tx.update(scenes).set({ revision: sql`${scenes.revision} + 1` }).where(eq(scenes.id, parent.id));
    return result;
  });
}

function orderedPositions(
  rows: { id: string; position: number }[], ids: string[],
) {
  const positions = rows.map(({ position }) => position).sort((a, b) => a - b);
  const existing = new Set(rows.map(({ id }) => id));
  if (rows.length !== ids.length || ids.some((id) => !existing.has(id))) throw conflict();
  return ids.map((id, index) => sql`(${id}::uuid, ${positions[index]}::integer)`);
}

export async function reorderScenes(ownerId: string, storyId: string, { ids, revision }: z.infer<typeof reorderInput>) {
  const { universeId } = await getStory(ownerId, storyId);
  return editUniverseContent(ownerId, universeId, async (tx) => {
    const [story] = await tx.update(stories).set({ revision: revision + 1, updatedAt: new Date() })
      .where(and(eq(stories.id, storyId), eq(stories.revision, revision), isNull(stories.deletedAt))).returning({ id: stories.id });
    if (!story) throw conflict();
    const scope = and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt));
    const rows = await tx.select({ id: scenes.id, position: scenes.position }).from(scenes).where(scope);
    const values = orderedPositions(rows, ids);
    await tx.update(scenes).set({ position: sql`-${scenes.position}` }).where(scope);
    await tx.execute(sql`UPDATE scenes SET position = ordered.position FROM (VALUES ${sql.join(values, sql`, `)})
      AS ordered(id, position) WHERE scenes.id = ordered.id`);
    return { revision: revision + 1 };
  });
}

export async function reorderShots(ownerId: string, sceneId: string, { ids, revision }: z.infer<typeof reorderInput>) {
  const { universeId } = await scopedScene(ownerId, sceneId);
  return editUniverseContent(ownerId, universeId, async (tx) => {
    const [scene] = await tx.update(scenes).set({ revision: revision + 1 })
      .where(and(eq(scenes.id, sceneId), eq(scenes.revision, revision), isNull(scenes.deletedAt), sql`EXISTS (
        SELECT 1 FROM stories WHERE stories.id = ${scenes.storyId} AND stories.deleted_at IS NULL
      )`)).returning({ id: scenes.id });
    if (!scene) throw conflict();
    const scope = and(eq(shots.sceneId, sceneId), isNull(shots.deletedAt));
    const rows = await tx.select({ id: shots.id, position: shots.position }).from(shots).where(scope);
    const values = orderedPositions(rows, ids);
    await tx.update(shots).set({ position: sql`-${shots.position}` }).where(scope);
    await tx.execute(sql`UPDATE shots SET position = ordered.position FROM (VALUES ${sql.join(values, sql`, `)})
      AS ordered(id, position) WHERE shots.id = ordered.id`);
    return { revision: revision + 1 };
  });
}
