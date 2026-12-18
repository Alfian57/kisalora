import "server-only";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { getDatabase } from "@/db/client";
import { scenes, shots, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/http";
import { listImages } from "@/modules/asset/service";
import { enforceCount } from "@/modules/plans/entitlements";
import { editUniverseContent, getUniverse } from "@/modules/universe/service";
import { assertApprovedReference, listReferences } from "./references";
import type { sceneInput, shotInput, storyInput } from "./schemas";

export async function listStories(ownerId: string, universeId: string) {
  return getDatabase().select({
    id: stories.id, title: stories.title, language: stories.language, synopsis: stories.synopsis,
  }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(eq(stories.universeId, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
    .orderBy(stories.createdAt);
}

async function getStory(ownerId: string, id: string) {
  const [row] = await getDatabase().select({ story: stories }).from(stories)
    .innerJoin(universes, eq(stories.universeId, universes.id)).where(and(
      eq(stories.id, id), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt),
    ));
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return row.story;
}

export async function createStory(ownerId: string, universeId: string, input: z.infer<typeof storyInput>) {
  const { projectLanguage } = await getUniverse(ownerId, universeId);
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(stories).where(eq(stories.universeId, universeId));
    enforceCount(used, limits.stories);
    const [story] = await tx.insert(stories).values({ ...input, universeId, language: projectLanguage }).returning();
    return story;
  }, true);
}

export async function createScene(ownerId: string, storyId: string, input: z.infer<typeof sceneInput>) {
  const { universeId } = await getStory(ownerId, storyId);
  return editUniverseContent(ownerId, universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(scenes).where(eq(scenes.storyId, storyId));
    enforceCount(used, limits.scenes);
    if (input.locationVersionId) {
      await assertApprovedReference(tx, universeId, "location", input.locationVersionId);
    }
    const [scene] = await tx.insert(scenes).values({ ...input, storyId, position: used + 1 }).returning();
    return scene;
  }, true);
}

export async function createShot(ownerId: string, sceneId: string, input: z.infer<typeof shotInput>) {
  const [row] = await getDatabase().select({ universeId: stories.universeId }).from(scenes)
    .innerJoin(stories, eq(scenes.storyId, stories.id)).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(eq(scenes.id, sceneId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return editUniverseContent(ownerId, row.universeId, async (tx, limits) => {
    const [{ used }] = await tx.select({ used: count() }).from(shots).where(eq(shots.sceneId, sceneId));
    enforceCount(used, limits.shots);
    if (input.characterVersionId) {
      await assertApprovedReference(tx, row.universeId, "character", input.characterVersionId);
    }
    const [shot] = await tx.insert(shots).values({ ...input, sceneId, position: used + 1 }).returning();
    return shot;
  }, true);
}

export async function readStoryboard(ownerId: string, storyId: string) {
  const story = await getStory(ownerId, storyId);
  const db = getDatabase();
  const ownedScenes = await db.select().from(scenes).where(eq(scenes.storyId, story.id)).orderBy(scenes.position);
  const sceneIds = ownedScenes.map(({ id }) => id);
  const ownedShots = sceneIds.length
    ? await db.select().from(shots).where(inArray(shots.sceneId, sceneIds)).orderBy(shots.position)
    : [];
  const shotsByScene = Map.groupBy(ownedShots, ({ sceneId }) => sceneId);
  return { ...story, scenes: ownedScenes.map((scene) => ({ ...scene, shots: shotsByScene.get(scene.id) ?? [] })) };
}

export async function exportUniverse(ownerId: string, universeId: string) {
  const [universe, refs, storyList, images] = await Promise.all([
    getUniverse(ownerId, universeId), listReferences(ownerId, universeId),
    listStories(ownerId, universeId), listImages(ownerId, universeId),
  ]);
  const locationsByVersion = new Map(refs.locations.map((location) => [location.versionId, location]));
  const charactersByVersion = new Map(refs.characters.map((character) => [character.versionId, character]));
  const storyboards = await Promise.all(storyList.map(({ id }) => readStoryboard(ownerId, id)));

  return {
    schemaVersion: 1,
    universe: { id: universe.id, name: universe.name, description: universe.description, projectLanguage: universe.projectLanguage },
    references: refs,
    images,
    stories: storyboards.map((story) => ({
      ...story,
      scenes: story.scenes.map((scene) => {
        const location = scene.locationVersionId ? locationsByVersion.get(scene.locationVersionId) : undefined;
        return {
          ...scene,
          shots: scene.shots.map((shot) => {
            const character = shot.characterVersionId ? charactersByVersion.get(shot.characterVersionId) : undefined;
            return {
              ...shot,
              prompt: [location?.description, character?.identity, character?.appearance, scene.summary, shot.action, shot.camera]
                .filter(Boolean).join("\n\n"),
            };
          }),
        };
      }),
    })),
  };
}
