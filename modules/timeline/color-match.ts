import { execFile as execFileCallback } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { materializeAsset } from "@/modules/asset/storage";
import { extractImageVisualStats } from "@/modules/story/visual-consistency";
import { editUniverseContent } from "@/modules/universe/service";
import { defaultColorAdjust, type ColorAdjust, type FilterPreset } from "./color";
import { readTimeline, saveTimeline } from "./service";

const execFile = promisify(execFileCallback);

export type FrameColorStats = {
  meanR: number;
  meanG: number;
  meanB: number;
  luminance: number;
  contrast: number;
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Pure 0-credit Reference-Frame Color Transfer: computes brightness, contrast,
 * temperature (warm/cool sky & skin balance), and saturation deltas to align
 * a target clip's color look to a chosen neighbor reference frame.
 */
export function computeColorTransferAdjust(
  target: FrameColorStats,
  reference: FrameColorStats,
  existing?: ColorAdjust,
): ColorAdjust {
  const base = existing ?? defaultColorAdjust();
  const lumDelta = (reference.luminance - target.luminance) / 255;
  const brightness = round3(clamp(lumDelta * 0.9, -0.45, 0.45));

  const contrastDelta = (reference.contrast - target.contrast) / 110;
  const contrast = round3(clamp(contrastDelta * 0.75, -0.35, 0.35));

  // Warmth = (R - B) balance delta
  const targetWarmth = target.meanR - target.meanB;
  const refWarmth = reference.meanR - reference.meanB;
  const temperature = round3(clamp((refWarmth - targetWarmth) / 130, -0.65, 0.65));

  // Chroma spread approximation
  const targetChroma = Math.max(target.meanR, target.meanG, target.meanB) - Math.min(target.meanR, target.meanG, target.meanB);
  const refChroma = Math.max(reference.meanR, reference.meanG, reference.meanB) - Math.min(reference.meanR, reference.meanG, reference.meanB);
  const saturation = round3(clamp((refChroma - targetChroma) / 120, -0.35, 0.35));

  return {
    ...base,
    brightness,
    contrast,
    temperature,
    saturation,
  };
}

async function sampleClipStats(
  ownerUserId: string,
  universeId: string,
  assetId: string,
  assetType: "image" | "video",
  sampleAtSec = 0.5,
): Promise<FrameColorStats | null> {
  const mat = await materializeAsset(ownerUserId, universeId, assetType, assetId);
  try {
    if (assetType === "image") {
      const buf = await readFile(mat.path);
      return await extractImageVisualStats(buf);
    }
    const { stdout } = await execFile(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-ss",
        String(Math.max(0, sampleAtSec)),
        "-i",
        mat.path,
        "-frames:v",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "pipe:1",
      ],
      { encoding: "buffer", timeout: 15_000, maxBuffer: 4_000_000 },
    );
    if (!stdout || stdout.length === 0) return null;
    return await extractImageVisualStats(stdout);
  } catch {
    return null;
  } finally {
    await mat.cleanup();
  }
}

export async function applyTimelineColorMatch(
  actorId: string,
  storyId: string,
  input: {
    revision: number;
    mode: "match_reference" | "global_lut";
    referenceClipId?: string;
    targetClipIds?: string[];
    filter?: FilterPreset;
    filterStrength?: number;
  },
) {
  const db = getDatabase();
  const [storyMeta] = await db
    .select({ universeId: stories.universeId })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);
  if (!storyMeta) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  // Fail-fast authorization: reject reviewers, strangers, archived universes, and plans without sequencer before Sharp/FFmpeg.
  const ownerUserId = await editUniverseContent(actorId, storyMeta.universeId, async (_tx, limits, ownerId) => {
    if (!limits.sequencer) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    return ownerId;
  }, false);
  const storyRow = { universeId: storyMeta.universeId, ownerUserId };

  const timeline = await readTimeline(actorId, storyId);
  if (timeline.revision !== input.revision) {
    throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  }

  const comp = timeline.composition;
  let matchedCount = 0;

  if (input.mode === "global_lut") {
    const preset: FilterPreset = input.filter ?? "cinematic";
    const strength = clamp(input.filterStrength ?? 0.85, 0, 1);
    const targetSet = input.targetClipIds?.length ? new Set(input.targetClipIds) : null;
    const nextClips = comp.clips.map((clip) => {
      if (!clip.trackId.startsWith("V") || !clip.assetId) return clip;
      if (targetSet && !targetSet.has(clip.id)) return clip;
      matchedCount += 1;
      return {
        ...clip,
        color: {
          ...clip.color,
          filter: preset,
          filterStrength: strength,
        },
      };
    });
    const nextComposition = { ...comp, clips: nextClips };
    const saved = await saveTimeline(actorId, storyId, {
      revision: input.revision,
      composition: nextComposition,
    });
    return { revision: saved.revision, composition: nextComposition, mode: "global_lut" as const, matchedCount, filter: preset };
  }

  // Reference-Frame Color Match (0 credits via Sharp + FFmpeg)
  const visualClips = comp.clips.filter((c) => c.trackId.startsWith("V") && Boolean(c.assetId));
  const refClip = input.referenceClipId
    ? visualClips.find((c) => c.id === input.referenceClipId)
    : visualClips[0];
  if (!refClip?.assetId) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const assetIds = [...new Set(visualClips.map((c) => c.assetId!))];
  const assetRows = await db
    .select({ id: storedImages.id, assetType: storedImages.assetType })
    .from(storedImages)
    .where(
      and(
        inArray(storedImages.id, assetIds),
        eq(storedImages.universeId, storyRow.universeId),
        eq(storedImages.ownerUserId, storyRow.ownerUserId),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    );
  const typeByAsset = new Map(assetRows.map((a) => [a.id, a.assetType]));
  const refType = typeByAsset.get(refClip.assetId);
  if (refType !== "image" && refType !== "video") {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const refStats = await sampleClipStats(
    storyRow.ownerUserId,
    storyRow.universeId,
    refClip.assetId,
    refType,
    (refClip.sourceMs + Math.min(1000, refClip.durationMs / 2)) / 1000,
  );
  if (!refStats) {
    throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
  }

  const targetSet = input.targetClipIds?.length ? new Set(input.targetClipIds) : null;
  const statsCache = new Map<string, FrameColorStats | null>();
  const nextClips = [];

  for (const clip of comp.clips) {
    if (
      !clip.trackId.startsWith("V")
      || !clip.assetId
      || clip.id === refClip.id
      || (targetSet && !targetSet.has(clip.id))
    ) {
      nextClips.push(clip);
      continue;
    }
    const tType = typeByAsset.get(clip.assetId);
    if (tType !== "image" && tType !== "video") {
      nextClips.push(clip);
      continue;
    }
    const cacheKey = `${clip.assetId}:${Math.round(clip.sourceMs / 500)}`;
    let tStats = statsCache.get(cacheKey);
    if (tStats === undefined) {
      tStats = await sampleClipStats(
        storyRow.ownerUserId,
        storyRow.universeId,
        clip.assetId,
        tType,
        (clip.sourceMs + Math.min(1000, clip.durationMs / 2)) / 1000,
      );
      statsCache.set(cacheKey, tStats);
    }
    if (!tStats) {
      nextClips.push(clip);
      continue;
    }
    matchedCount += 1;
    nextClips.push({
      ...clip,
      color: computeColorTransferAdjust(tStats, refStats, clip.color),
    });
  }

  const nextComposition = { ...comp, clips: nextClips };
  const saved = await saveTimeline(actorId, storyId, {
    revision: input.revision,
    composition: nextComposition,
  });
  return {
    revision: saved.revision,
    composition: nextComposition,
    mode: "match_reference" as const,
    referenceClipId: refClip.id,
    matchedCount,
  };
}
