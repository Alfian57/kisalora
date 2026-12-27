import "server-only";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Transaction } from "@/db/connect";
import { checkLinks } from "./links";
import { getDatabase } from "@/db/client";
import { dialogueLines, shots, scenes, stories, universes, voiceProfiles, voiceProfileVersions } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { recordStorySnapshot } from "@/modules/history/entity-history";
import { getStory } from "@/modules/story/service";
import { editUniverseContent, universeAccessCondition } from "@/modules/universe/service";
import type { dialogueInput, dialogueUpdate } from "./schemas";

const resultFields = {
  id: dialogueLines.id, audioId: dialogueLines.audioId, shotId: dialogueLines.shotId, speaker: dialogueLines.speaker,
  text: dialogueLines.text, spokenLanguage: dialogueLines.spokenLanguage,
  voiceProfileCode: dialogueLines.voiceProfileCode, voiceProfileVersion: dialogueLines.voiceProfileVersion,
  startMs: dialogueLines.startMs, endMs: dialogueLines.endMs, revision: dialogueLines.revision,
};

function missing() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function conflict() {
  return new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
}

async function checkLine(tx: Transaction, ownerId: string, storyId: string, input: z.infer<typeof dialogueInput>) {
  const { shotId } = input;
  const [row] = await tx.select({
    shotId: shots.id, durationMs: shots.durationMs, universeId: stories.universeId,
  }).from(shots).innerJoin(scenes, eq(scenes.id, shots.sceneId)).innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId)).where(and(
      eq(shots.id, shotId), eq(stories.id, storyId), universeAccessCondition(ownerId),
      isNull(shots.deletedAt), isNull(scenes.deletedAt), isNull(stories.deletedAt), isNull(universes.deletedAt),
    ));
  if (!row) throw missing();
  if (input.endMs > row.durationMs) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  await checkLinks(tx, row.universeId, { media: { audio: [input.audioId] } });
  const [profile] = await tx.select({ id: voiceProfiles.id }).from(voiceProfiles)
    .where(and(eq(voiceProfiles.universeId, row.universeId), eq(voiceProfiles.code, input.voiceProfileCode.toLowerCase())));
  if (!profile) return null;
  const [version] = await tx.select({ id: voiceProfileVersions.id }).from(voiceProfileVersions).where(and(
    eq(voiceProfileVersions.profileId, profile.id), eq(voiceProfileVersions.version, input.voiceProfileVersion),
    isNotNull(voiceProfileVersions.approvedAt),
  ));
  if (!version) throw new ApiError(409, "VOICE_VERSION_UNAVAILABLE", "errors.validation");
  return version.id;
}

export async function createDialogueLine(ownerId: string, storyId: string, input: z.infer<typeof dialogueInput>) {
  const story = await getStory(ownerId, storyId);
  return editUniverseContent(ownerId, story.universeId, async (tx) => {
    const voiceProfileVersionId = await checkLine(tx, ownerId, storyId, input);
    const [line] = await tx.insert(dialogueLines).values({ ...input, storyId, voiceProfileVersionId }).returning(resultFields);
    await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() }).where(eq(stories.id, storyId));
    await recordStorySnapshot(tx, {
      storyId,
      actorUserId: ownerId,
      changeType: "dialogue_edited",
      summary: line!.speaker,
    });
    return line!;
  }, true);
}

export async function listDialogueLines(ownerId: string, storyId: string) {
  await getStory(ownerId, storyId);
  return getDatabase().select(resultFields).from(dialogueLines)
    .innerJoin(shots, eq(shots.id, dialogueLines.shotId)).innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .where(and(eq(dialogueLines.storyId, storyId), isNull(shots.deletedAt), isNull(scenes.deletedAt)))
    .orderBy(dialogueLines.startMs, dialogueLines.id);
}

export async function updateDialogueLine(ownerId: string, lineId: string, input: z.infer<typeof dialogueUpdate>) {
  const [existing] = await getDatabase().select({
    line: dialogueLines, universeId: stories.universeId,
  }).from(dialogueLines).innerJoin(stories, eq(stories.id, dialogueLines.storyId)).innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(dialogueLines.id, lineId), universeAccessCondition(ownerId), isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!existing) throw missing();
  const { revision, ...changes } = input;
  const old = existing.line;
  if ((changes.audioId === undefined || changes.audioId === old.audioId) && (changes.text !== old.text || changes.spokenLanguage !== old.spokenLanguage
    || changes.voiceProfileCode !== old.voiceProfileCode || changes.voiceProfileVersion !== old.voiceProfileVersion)) {
    changes.audioId = null;
  }
  return editUniverseContent(ownerId, existing.universeId, async (tx) => {
    const voiceProfileVersionId = await checkLine(tx, ownerId, existing.line.storyId, changes);
    const [line] = await tx.update(dialogueLines).set({ ...changes, voiceProfileVersionId, revision: sql`${dialogueLines.revision} + 1`, updatedAt: new Date() })
      .where(and(eq(dialogueLines.id, lineId), eq(dialogueLines.revision, revision), eq(dialogueLines.storyId, existing.line.storyId)))
      .returning(resultFields);
    if (!line) throw conflict();
    await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() }).where(eq(stories.id, existing.line.storyId));
    await recordStorySnapshot(tx, {
      storyId: existing.line.storyId,
      actorUserId: ownerId,
      changeType: "dialogue_edited",
      summary: line.speaker,
    });
    return line;
  });
}

export async function deleteDialogueLine(ownerId: string, lineId: string) {
  const [existing] = await getDatabase().select({ line: dialogueLines, universeId: stories.universeId })
    .from(dialogueLines).innerJoin(stories, eq(stories.id, dialogueLines.storyId)).innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(dialogueLines.id, lineId), universeAccessCondition(ownerId), isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!existing) throw missing();
  return editUniverseContent(ownerId, existing.universeId, async (tx) => {
    const [removed] = await tx.delete(dialogueLines).where(eq(dialogueLines.id, lineId)).returning({ id: dialogueLines.id });
    if (!removed) throw missing();
    await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() }).where(eq(stories.id, existing.line.storyId));
    await recordStorySnapshot(tx, {
      storyId: existing.line.storyId,
      actorUserId: ownerId,
      changeType: "dialogue_edited",
      summary: existing.line.speaker,
    });
    return { id: removed.id, deleted: true };
  });
}
