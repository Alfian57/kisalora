import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { scenes, shots, storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { materializeAsset } from "@/modules/asset/storage";
import { universeAccessCondition } from "@/modules/universe/service";
import type { Clip, Composition } from "./composition";
import { readTimeline, saveTimeline } from "./service";

const execFile = promisify(execFileCallback);

export type RoughCutOptions = {
  trimContactShotLead?: boolean;
  trimDeadSpace?: boolean;
  tightenV1Gaps?: boolean;
  duckBgmUnderDialogue?: boolean;
  applyActionSpeedRamp?: boolean;
  contactShotIds?: ReadonlySet<string>;
  leadingSilenceByClipId?: ReadonlyMap<string, number>;
};

export type RoughCutSummary = {
  contactShotsTrimmed: number;
  silenceTrimmedClips: number;
  gapsClosed: number;
  bgmClipsDucked: number;
  speedRampsApplied: number;
};

/**
 * Pure 0-credit Automated Rough-Cut engine:
 * - Trims 2000ms spatial-anchor lead-in on 2-Second Contact Shot clips
 * - Trims detected leading silence dead space
 * - Ripples V1 clips cleanly to eliminate unintended blank gaps
 * - Ducks BGM (A3/A4) smoothly to 0.25 gain whenever dialogue (A1/A2) plays
 * - Optionally applies subtle dynamic speed ramps on short action beats
 */
export function applyRoughCutTransforms(
  composition: Composition,
  options: RoughCutOptions,
): { composition: Composition; summary: RoughCutSummary } {
  const summary: RoughCutSummary = {
    contactShotsTrimmed: 0,
    silenceTrimmedClips: 0,
    gapsClosed: 0,
    bgmClipsDucked: 0,
    speedRampsApplied: 0,
  };

  let clips: Clip[] = composition.clips.map((c) => ({ ...c }));

  // 1. Trim 2-second Contact Shot lead-in + detected leading silence
  clips = clips.map((clip) => {
    if (clip.trackId === "V1" && options.trimContactShotLead && clip.shotId && options.contactShotIds?.has(clip.shotId)) {
      if (clip.sourceMs < 2000 && clip.durationMs > 2500) {
        const trimBy = 2000 - clip.sourceMs;
        summary.contactShotsTrimmed += 1;
        return {
          ...clip,
          sourceMs: 2000,
          durationMs: Math.max(500, clip.durationMs - trimBy),
        };
      }
    }
    const leadSilence = options.trimDeadSpace ? (options.leadingSilenceByClipId?.get(clip.id) ?? 0) : 0;
    if (leadSilence >= 250 && clip.durationMs - leadSilence >= 800) {
      const clampedTrim = Math.min(leadSilence, 1500);
      summary.silenceTrimmedClips += 1;
      return {
        ...clip,
        sourceMs: clip.sourceMs + clampedTrim,
        durationMs: clip.durationMs - clampedTrim,
      };
    }
    return clip;
  });

  // 2. Ripple V1 clips to close blank dead-air gaps
  if (options.tightenV1Gaps !== false) {
    const v1 = clips
      .filter((c) => c.trackId === "V1")
      .sort((a, b) => a.startMs - b.startMs);
    const shiftById = new Map<string, number>();
    let cursor = 0;
    for (const clip of v1) {
      if (clip.startMs > cursor) {
        summary.gapsClosed += 1;
      }
      shiftById.set(clip.id, cursor);
      cursor += clip.durationMs;
    }
    clips = clips.map((clip) => {
      const nextStart = shiftById.get(clip.id);
      return nextStart !== undefined ? { ...clip, startMs: nextStart } : clip;
    });
  }

  // 3. Optional kinetic speed ramp on short action beats (V1 clips 2.2s..4.5s)
  if (options.applyActionSpeedRamp) {
    clips = clips.map((clip) => {
      if (clip.trackId === "V1" && clip.assetId && clip.durationMs >= 2200 && clip.durationMs <= 4500 && clip.speedCurve.preset === "none") {
        summary.speedRampsApplied += 1;
        return {
          ...clip,
          speedCurve: {
            preset: "montage" as const,
            points: [
              { t: 0, speed: 1.0 },
              { t: 0.5, speed: 1.35 },
              { t: 1, speed: 1.0 },
            ],
          },
        };
      }
      return clip;
    });
  }

  // 4. Auto-duck BGM tracks (A3/A4) underneath Dialogue tracks (A1/A2)
  if (options.duckBgmUnderDialogue !== false) {
    const dialogueRanges = clips
      .filter((c) => (c.trackId === "A1" || c.trackId === "A2") && !c.muted && Boolean(c.assetId))
      .map((c) => ({ startMs: c.startMs, endMs: c.startMs + c.durationMs }))
      .sort((a, b) => a.startMs - b.startMs);

    if (dialogueRanges.length > 0) {
      clips = clips.map((clip) => {
        if ((clip.trackId !== "A3" && clip.trackId !== "A4") || clip.muted || !clip.assetId) {
          return clip;
        }
        const cStart = clip.startMs;
        const cEnd = clip.startMs + clip.durationMs;
        const overlaps = dialogueRanges.filter((d) => d.endMs > cStart && d.startMs < cEnd);
        if (overlaps.length === 0) return clip;

        const keyframes: Clip["keyframes"] = [];
        const ramp = 180;
        for (const ov of overlaps.slice(0, 12)) {
          const localStart = Math.max(0, ov.startMs - cStart);
          const localEnd = Math.min(clip.durationMs, ov.endMs - cStart);
          if (localStart > ramp) {
            keyframes.push({ id: crypto.randomUUID(), timeMs: localStart - ramp, gain: 1, easing: "linear" });
          }
          keyframes.push({ id: crypto.randomUUID(), timeMs: localStart, gain: 0.25, easing: "linear" });
          keyframes.push({ id: crypto.randomUUID(), timeMs: localEnd, gain: 0.25, easing: "linear" });
          if (localEnd + ramp < clip.durationMs) {
            keyframes.push({ id: crypto.randomUUID(), timeMs: localEnd + ramp, gain: 1, easing: "linear" });
          }
        }
        summary.bgmClipsDucked += 1;
        return {
          ...clip,
          keyframes: keyframes.slice(0, 64),
        };
      });
    }
  }

  return {
    composition: { ...composition, clips },
    summary,
  };
}

async function detectLeadingSilenceMs(filePath: string): Promise<number> {
  try {
    const { stderr } = await execFile(
      "ffmpeg",
      [
        "-nostdin",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        filePath,
        "-t",
        "3",
        "-af",
        "silencedetect=noise=-35dB:d=0.25",
        "-f",
        "null",
        "-",
      ],
      { timeout: 10_000, maxBuffer: 128_000 },
    );
    const startMatch = stderr.match(/silence_start:\s*([0-9.]+)/);
    const endMatch = stderr.match(/silence_end:\s*([0-9.]+)/);
    if (startMatch && endMatch && Number(startMatch[1]) <= 0.1) {
      return Math.max(0, Math.round(Number(endMatch[1]) * 1000) - 80);
    }
    return 0;
  } catch {
    return 0;
  }
}

export async function runAutomatedRoughCut(
  actorId: string,
  storyId: string,
  input: {
    revision: number;
    trimContactShotLead?: boolean;
    trimDeadSpace?: boolean;
    tightenV1Gaps?: boolean;
    duckBgmUnderDialogue?: boolean;
    applyActionSpeedRamp?: boolean;
  },
) {
  const db = getDatabase();
  const [storyRow] = await db
    .select({ universeId: stories.universeId, ownerUserId: universes.ownerUserId })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt), universeAccessCondition(actorId)))
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const timeline = await readTimeline(actorId, storyId);
  if (timeline.revision !== input.revision) {
    throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  }

  const shotIds = [...new Set(timeline.composition.clips.map((c) => c.shotId).filter((id): id is string => Boolean(id)))];
  const contactShotIds = new Set<string>();
  if (shotIds.length > 0) {
    const shotRows = await db
      .select({ id: shots.id, production: shots.production })
      .from(shots)
      .innerJoin(scenes, eq(scenes.id, shots.sceneId))
      .where(and(eq(scenes.storyId, storyId), inArray(shots.id, shotIds)));
    for (const s of shotRows) {
      if (s.production?.contactShotLead) contactShotIds.add(s.id);
    }
  }

  const leadingSilenceByClipId = new Map<string, number>();
  if (input.trimDeadSpace) {
    const audioClips = timeline.composition.clips
      .filter((c) => (c.trackId === "A1" || c.trackId === "A2") && Boolean(c.assetId))
      .slice(0, 12);
    const audioIds = [...new Set(audioClips.map((c) => c.assetId!))];
    if (audioIds.length > 0) {
      const assetRows = await db
        .select({ id: storedImages.id, assetType: storedImages.assetType })
        .from(storedImages)
        .where(and(inArray(storedImages.id, audioIds), eq(storedImages.universeId, storyRow.universeId)));
      const typeMap = new Map(assetRows.map((a) => [a.id, a.assetType]));
      for (const clip of audioClips) {
        const assetType = typeMap.get(clip.assetId!);
        if (assetType !== "audio" && assetType !== "video") continue;
        const mat = await materializeAsset(storyRow.ownerUserId, storyRow.universeId, assetType, clip.assetId!);
        try {
          const ms = await detectLeadingSilenceMs(mat.path);
          if (ms > 0) leadingSilenceByClipId.set(clip.id, ms);
        } finally {
          await mat.cleanup();
        }
      }
    }
  }

  const { composition: nextComposition, summary } = applyRoughCutTransforms(timeline.composition, {
    trimContactShotLead: input.trimContactShotLead ?? true,
    trimDeadSpace: input.trimDeadSpace ?? true,
    tightenV1Gaps: input.tightenV1Gaps ?? true,
    duckBgmUnderDialogue: input.duckBgmUnderDialogue ?? true,
    applyActionSpeedRamp: input.applyActionSpeedRamp ?? false,
    contactShotIds,
    leadingSilenceByClipId,
  });

  const saved = await saveTimeline(actorId, storyId, {
    revision: input.revision,
    composition: nextComposition,
  });

  return {
    revision: saved.revision,
    composition: nextComposition,
    summary,
  };
}
