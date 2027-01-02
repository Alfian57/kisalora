import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { rm } from "node:fs/promises";
import { promisify } from "node:util";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  dialogueLines,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode } from "@/lib/config";
import { createScratchFilePath, materializeAsset } from "@/modules/asset/storage";
import { transcribeElevenLabsScribe } from "@/modules/generation/providers/elevenlabs";
import { assertProviderEnabled } from "@/modules/generation/provider-availability";
import type { CaptionWord } from "@/modules/timeline/auto-caption";
import { syncCaptionsFromDialogue, type EditorScene } from "@/modules/timeline/assembly";
import { editUniverseContent, getUniverseRole, universeAccessCondition } from "@/modules/universe/service";
import {
  reconcileScriptedAgainstSpoken,
  type ReconciledLineDiff,
} from "./dialogue-reconcile-core";

const execFile = promisify(execFileCallback);

export type DialogueReconcileReport = {
  shotId: string;
  videoAssetId: string;
  provider: "elevenlabs" | "mock";
  transcript: string;
  changedLines: number;
  applied: boolean;
  captionsSynced: boolean;
  diffs: ReconciledLineDiff[];
};

/**
 * Post-Gen Spoken Dialogue Auto-Reconcile:
 * Transcribes the actual spoken words in the shot's generated video via ElevenLabs Scribe
 * (or deterministic mock in mock mode), diffs against `dialogue_lines`, and optionally
 * reconciles `dialogue_lines` + C1 timeline captions so subtitles match spoken reality 100%.
 */
export async function reconcileShotSpokenDialogue(
  actorId: string,
  shotId: string,
  options?: { applyToScript?: boolean; providerProcessingAccepted?: boolean },
): Promise<DialogueReconcileReport> {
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

  const role = await getUniverseRole(actorId, row.story.universeId);
  if (role !== "owner" && role !== "editor") {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }

  const videoAssetId = row.shot.production.videoId ?? row.shot.production.previewVideoId ?? null;
  if (!videoAssetId) throw new ApiError(409, "NO_SHOT_VIDEO", "errors.validation");

  const [videoAsset] = await db
    .select({ id: storedImages.id, durationMs: storedImages.durationMs })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, videoAssetId),
        eq(storedImages.ownerUserId, row.ownerUserId),
        eq(storedImages.universeId, row.story.universeId),
        eq(storedImages.assetType, "video"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!videoAsset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const lines = await db
    .select()
    .from(dialogueLines)
    .where(eq(dialogueLines.shotId, shotId))
    .orderBy(asc(dialogueLines.startMs), asc(dialogueLines.id));

  const providerMode = getGenerationProviderMode();
  let transcript = "";
  let words: CaptionWord[] = [];
  let usedProvider: "elevenlabs" | "mock" = "mock";

  if (providerMode === "live" && options?.providerProcessingAccepted === true) {
    await assertProviderEnabled(db, "elevenlabs");
    const mat = await materializeAsset(row.ownerUserId, row.story.universeId, "video", videoAsset.id);
    const mp3Path = await createScratchFilePath(`reconcile-${shotId}.mp3`);
    try {
      await execFile(
        "ffmpeg",
        [
          "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-y",
          "-i", mat.path, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k",
          mp3Path,
        ],
        { timeout: 30_000, maxBuffer: 256_000 },
      );
      const res = await transcribeElevenLabsScribe(db, {
        audioPath: mp3Path,
        mime: "audio/mpeg",
        language: row.story.language || "auto",
      });
      transcript = res.text;
      words = res.words;
      usedProvider = "elevenlabs";
    } finally {
      await rm(mp3Path, { force: true }).catch(() => undefined);
      await mat.cleanup();
    }
  } else {
    // Deterministic mock transcription matching shot dialogue lines cleanly
    transcript = lines.map((l) => l.text).join(" ").trim() || "Spoken shot dialogue transcript.";
    let cursor = lines[0]?.startMs ?? 200;
    words = transcript.split(/\s+/).filter(Boolean).map((w) => {
      const startMs = cursor;
      const endMs = startMs + 280;
      cursor = endMs + 40;
      return { text: w, startMs, endMs };
    });
  }

  const shotDurationMs = Math.max(1000, videoAsset.durationMs ?? row.shot.durationMs);
  const { changedLines, diffs } = reconcileScriptedAgainstSpoken(
    lines.map((l) => ({
      id: l.id,
      speaker: l.speaker,
      text: l.text,
      startMs: l.startMs,
      endMs: l.endMs,
    })),
    transcript,
    words,
    shotDurationMs,
  );

  let applied = false;
  let captionsSynced = false;

  if (options?.applyToScript && diffs.length > 0) {
    await editUniverseContent(actorId, row.story.universeId, async (tx) => {
      const now = new Date();
      for (const d of diffs) {
        if (d.matched) continue;
        await tx
          .update(dialogueLines)
          .set({
            text: d.spoken.slice(0, 2000),
            startMs: d.startMs,
            endMs: Math.min(row.shot.durationMs, Math.max(d.startMs + 200, d.endMs)),
            revision: sql`${dialogueLines.revision} + 1`,
            updatedAt: now,
          })
          .where(eq(dialogueLines.id, d.lineId));
        applied = true;
      }
      if (applied) {
        await tx
          .update(stories)
          .set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
          .where(eq(stories.id, row.story.id));

        const [timeline] = await tx
          .select()
          .from(storyTimelines)
          .where(eq(storyTimelines.storyId, row.story.id))
          .limit(1);
        if (timeline) {
          const [storyScenes, storyShots, updatedLines] = await Promise.all([
            tx
              .select({ id: scenes.id, title: scenes.title, position: scenes.position })
              .from(scenes)
              .where(and(eq(scenes.storyId, row.story.id), isNull(scenes.deletedAt)))
              .orderBy(asc(scenes.position)),
            tx
              .select({
                id: shots.id,
                sceneId: shots.sceneId,
                title: shots.title,
                durationMs: shots.durationMs,
                production: shots.production,
                position: shots.position,
              })
              .from(shots)
              .innerJoin(scenes, eq(scenes.id, shots.sceneId))
              .where(and(eq(scenes.storyId, row.story.id), isNull(shots.deletedAt), isNull(scenes.deletedAt)))
              .orderBy(asc(shots.position)),
            tx
              .select()
              .from(dialogueLines)
              .where(eq(dialogueLines.storyId, row.story.id))
              .orderBy(asc(dialogueLines.startMs)),
          ]);
          const linesByShot = new Map<string, typeof updatedLines>();
          for (const line of updatedLines) {
            const list = linesByShot.get(line.shotId) ?? [];
            list.push(line);
            linesByShot.set(line.shotId, list);
          }
          const editorScenes: EditorScene[] = storyScenes.map((sc) => ({
            id: sc.id,
            title: sc.title,
            shots: storyShots
              .filter((sh) => sh.sceneId === sc.id)
              .map((sh) => ({
                id: sh.id,
                title: sh.title,
                durationMs: sh.durationMs,
                videoId: sh.production?.videoId ?? null,
                pictureId: sh.production?.pictureId ?? null,
                approved: sh.production?.status === "approved",
                dialogue: (linesByShot.get(sh.id) ?? []).map((l) => ({
                  speaker: l.speaker,
                  text: l.text,
                  audioId: l.audioId ?? null,
                  startMs: l.startMs,
                  endMs: l.endMs,
                })),
              })),
          }));
          const synced = syncCaptionsFromDialogue(timeline.composition, editorScenes);
          await tx
            .update(storyTimelines)
            .set({
              composition: synced.composition,
              revision: timeline.revision + 1,
              updatedBy: actorId,
              updatedAt: now,
            })
            .where(eq(storyTimelines.storyId, row.story.id));
          captionsSynced = true;
        }
      }
    });
  }

  return {
    shotId,
    videoAssetId: videoAsset.id,
    provider: usedProvider,
    transcript,
    changedLines,
    applied,
    captionsSynced,
    diffs,
  };
}
