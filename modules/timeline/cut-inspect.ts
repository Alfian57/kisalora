import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import sharp from "sharp";
import { getDatabase } from "@/db/client";
import { locationVersions, scenes, shots, storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { materializeAsset } from "@/modules/asset/storage";
import { checkAxisLineCrossed, checkShotReverseShotEyeline, analyzeSpatialShot, type ShotSpatialBlocking, type SpatialStageLayout } from "@/modules/story/spatial-math";
import { screenDirectionReversed } from "@/modules/story/video-guardrails";
import { compareImageStats, extractImageVisualStats } from "@/modules/story/visual-consistency";
import { universeAccessCondition } from "@/modules/universe/service";
import type { Clip } from "./composition";
import { readTimeline } from "./service";

const execFile = promisify(execFileCallback);

export type CutFrameSnapshot = {
  clipId: string;
  shotId: string | null;
  shotTitle: string | null;
  screenDirection: string;
  cameraAngle: string | null;
  assetType: "image" | "video" | null;
  thumbnailDataUrl: string | null;
};

export type CutBoundaryMetrics = {
  paletteScore: number | null;
  lightingScore: number | null;
  colorDriftWarning: boolean;
  lightingJumpWarning: boolean;
  axisLineCrossed: boolean;
  notes: string[];
};

export type NeighborCutInspection = {
  storyId: string;
  activeClipId: string;
  prev: CutFrameSnapshot | null;
  currentFirst: CutFrameSnapshot;
  currentLast: CutFrameSnapshot;
  next: CutFrameSnapshot | null;
  boundaryBefore: CutBoundaryMetrics | null;
  boundaryAfter: CutBoundaryMetrics | null;
};

async function extractClipFrameBuffer(
  ownerUserId: string,
  universeId: string,
  clip: Clip,
  assetType: "image" | "video",
  edge: "first" | "last",
  assetDurationMs?: number | null,
): Promise<Buffer | null> {
  if (!clip.assetId) return null;
  const mat = await materializeAsset(ownerUserId, universeId, assetType, clip.assetId);
  try {
    if (assetType === "image") {
      return await readFile(mat.path);
    }
    const maxSec = assetDurationMs && assetDurationMs > 200 ? (assetDurationMs - 100) / 1000 : null;
    const rawSec = edge === "first"
      ? clip.sourceMs / 1000
      : Math.max(0, (clip.sourceMs + clip.durationMs * clip.speed - 90) / 1000);
    const seekSec = maxSec !== null ? Math.min(maxSec, Math.max(0, rawSec)) : Math.max(0, rawSec);
    const { stdout } = await execFile(
      "ffmpeg",
      [
        "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-ss", seekSec.toFixed(3), "-i", mat.path,
        "-frames:v", "1", "-vf", "scale=480:-2",
        "-f", "image2pipe", "-vcodec", "png", "pipe:1",
      ],
      { encoding: "buffer", timeout: 15_000, maxBuffer: 2_000_000 },
    );
    return stdout.length > 0 ? stdout : null;
  } catch {
    return null;
  } finally {
    await mat.cleanup();
  }
}

async function toThumbDataUrl(buf: Buffer | null): Promise<string | null> {
  if (!buf) return null;
  try {
    const jpeg = await sharp(buf)
      .resize(320, 180, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 74 })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

async function computeBoundaryMetrics(
  leftBuf: Buffer | null,
  rightBuf: Buffer | null,
  leftDirection: string,
  rightDirection: string,
  spatialCheck?: {
    stage?: SpatialStageLayout | null;
    leftBlocking?: ShotSpatialBlocking | null;
    rightBlocking?: ShotSpatialBlocking | null;
  },
): Promise<CutBoundaryMetrics> {
  let paletteScore: number | null = null;
  let lightingScore: number | null = null;
  if (leftBuf && rightBuf) {
    try {
      const [lStats, rStats] = await Promise.all([
        extractImageVisualStats(leftBuf),
        extractImageVisualStats(rightBuf),
      ]);
      const cmp = compareImageStats(rStats, lStats);
      paletteScore = cmp.paletteScore;
      lightingScore = cmp.lightingScore;
    } catch {
      // Leave metrics null when frame buffer cannot be decoded
    }
  }
  const axisFromSpatial = spatialCheck?.stage
    ? checkAxisLineCrossed(spatialCheck.stage, spatialCheck.leftBlocking, spatialCheck.rightBlocking).crossed
    : false;
  const axisLineCrossed = screenDirectionReversed(leftDirection, rightDirection) || axisFromSpatial;
  const eyelineCheck = spatialCheck?.stage && spatialCheck.leftBlocking && spatialCheck.rightBlocking
    ? checkShotReverseShotEyeline(
        analyzeSpatialShot(spatialCheck.stage, spatialCheck.leftBlocking, ""),
        analyzeSpatialShot(spatialCheck.stage, spatialCheck.rightBlocking, ""),
      )
    : { mismatched: false };
  const colorDriftWarning = typeof paletteScore === "number" && paletteScore < 72;
  const lightingJumpWarning = typeof lightingScore === "number" && lightingScore < 72;
  const notes: string[] = [];
  if (colorDriftWarning) notes.push(`Color tone shift across cut (${paletteScore}/100) — run 0-cr Color Match.`);
  if (lightingJumpWarning) notes.push(`Exposure/contrast jump across cut (${lightingScore}/100).`);
  if (axisLineCrossed) notes.push(`180° axis reversal across cut (${leftDirection} -> ${rightDirection}).`);
  if (eyelineCheck.mismatched && eyelineCheck.detail) notes.push(eyelineCheck.detail);
  if (notes.length === 0) notes.push("Cut boundary color, luminance, eyeline, and screen direction are aligned.");

  return {
    paletteScore,
    lightingScore,
    colorDriftWarning,
    lightingJumpWarning,
    axisLineCrossed,
    notes,
  };
}

/**
 * 0-credit Side-by-Side Neighbor Cut Inspector:
 * Extracts boundary frames around an active V1 clip (Last N-1, First N, Last N, First N+1),
 * compares color/luminance continuity with Sharp, and checks 180° screen-direction continuity.
 */
export async function inspectNeighborCut(
  actorId: string,
  storyId: string,
  clipId: string,
): Promise<NeighborCutInspection> {
  const db = getDatabase();
  const [storyRow] = await db
    .select({ universeId: stories.universeId, ownerUserId: universes.ownerUserId })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(stories.id, storyId),
        universeAccessCondition(actorId),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const timeline = await readTimeline(actorId, storyId);
  const v1Clips = timeline.composition.clips
    .filter((c) => c.trackId === "V1" && Boolean(c.assetId))
    .sort((a, b) => a.startMs - b.startMs);

  const activeIndex = v1Clips.findIndex((c) => c.id === clipId);
  if (activeIndex < 0) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }

  const prevClip = activeIndex > 0 ? v1Clips[activeIndex - 1]! : null;
  const activeClip = v1Clips[activeIndex]!;
  const nextClip = activeIndex < v1Clips.length - 1 ? v1Clips[activeIndex + 1]! : null;

  const targetClips = [prevClip, activeClip, nextClip].filter((c): c is Clip => Boolean(c));
  const assetIds = [...new Set(targetClips.map((c) => c.assetId!).filter(Boolean))];
  const shotIds = [...new Set(targetClips.map((c) => c.shotId).filter((id): id is string => Boolean(id)))];

  const [assetRows, shotRows] = await Promise.all([
    assetIds.length
      ? db
          .select({ id: storedImages.id, assetType: storedImages.assetType, durationMs: storedImages.durationMs })
          .from(storedImages)
          .where(
            and(
              inArray(storedImages.id, assetIds),
              eq(storedImages.universeId, storyRow.universeId),
              eq(storedImages.ownerUserId, storyRow.ownerUserId),
              isNotNull(storedImages.readyAt),
              isNull(storedImages.archivedAt),
            ),
          )
      : Promise.resolve([]),
    shotIds.length
      ? db
          .select({
            id: shots.id,
            title: shots.title,
            production: shots.production,
            locationVersionId: scenes.locationVersionId,
          })
          .from(shots)
          .innerJoin(scenes, eq(scenes.id, shots.sceneId))
          .where(and(eq(scenes.storyId, storyId), inArray(shots.id, shotIds), isNull(shots.deletedAt)))
      : Promise.resolve([]),
  ]);

  const locVersionIds = [...new Set(shotRows.map((s) => s.locationVersionId).filter((id): id is string => Boolean(id)))];
  const locRows = locVersionIds.length
    ? await db
        .select({ id: locationVersions.id, details: locationVersions.details })
        .from(locationVersions)
        .where(inArray(locationVersions.id, locVersionIds))
    : [];
  const stageByLocId = new Map(locRows.map((l) => [l.id, l.details?.spatialStage ?? null]));

  const assetById = new Map(assetRows.map((a) => [a.id, a]));
  const shotById = new Map(shotRows.map((s) => [s.id, s]));

  const grab = async (clip: Clip | null, edge: "first" | "last") => {
    if (!clip?.assetId) return null;
    const asset = assetById.get(clip.assetId);
    if (!asset || (asset.assetType !== "image" && asset.assetType !== "video")) return null;
    return extractClipFrameBuffer(
      storyRow.ownerUserId,
      storyRow.universeId,
      clip,
      asset.assetType,
      edge,
      asset.durationMs,
    );
  };

  const [prevLastBuf, curFirstBuf, curLastBuf, nextFirstBuf] = await Promise.all([
    grab(prevClip, "last"),
    grab(activeClip, "first"),
    grab(activeClip, "last"),
    grab(nextClip, "first"),
  ]);

  const buildSnapshot = async (clip: Clip, buf: Buffer | null): Promise<CutFrameSnapshot> => {
    const shot = clip.shotId ? shotById.get(clip.shotId) : undefined;
    const asset = clip.assetId ? assetById.get(clip.assetId) : undefined;
    const assetType = asset?.assetType === "image" || asset?.assetType === "video" ? asset.assetType : null;
    return {
      clipId: clip.id,
      shotId: clip.shotId ?? null,
      shotTitle: shot?.title ?? null,
      screenDirection: shot?.production?.screenDirection ?? "neutral",
      cameraAngle: shot?.production?.cameraAngle ?? null,
      assetType,
      thumbnailDataUrl: await toThumbDataUrl(buf),
    };
  };

  const [prevSnap, curFirstSnap, curLastSnap, nextSnap] = await Promise.all([
    prevClip ? buildSnapshot(prevClip, prevLastBuf) : Promise.resolve(null),
    buildSnapshot(activeClip, curFirstBuf),
    buildSnapshot(activeClip, curLastBuf),
    nextClip ? buildSnapshot(nextClip, nextFirstBuf) : Promise.resolve(null),
  ]);

  const getSpatialPair = (leftClip: Clip | null, rightClip: Clip | null) => {
    const leftShot = leftClip?.shotId ? shotById.get(leftClip.shotId) : undefined;
    const rightShot = rightClip?.shotId ? shotById.get(rightClip.shotId) : undefined;
    if (!leftShot || !rightShot || !leftShot.locationVersionId || leftShot.locationVersionId !== rightShot.locationVersionId) {
      return undefined;
    }
    return {
      stage: stageByLocId.get(leftShot.locationVersionId) ?? null,
      leftBlocking: leftShot.production?.spatialBlocking ?? null,
      rightBlocking: rightShot.production?.spatialBlocking ?? null,
    };
  };

  const [boundaryBefore, boundaryAfter] = await Promise.all([
    prevSnap
      ? computeBoundaryMetrics(
          prevLastBuf,
          curFirstBuf,
          prevSnap.screenDirection,
          curFirstSnap.screenDirection,
          getSpatialPair(prevClip, activeClip),
        )
      : Promise.resolve(null),
    nextSnap
      ? computeBoundaryMetrics(
          curLastBuf,
          nextFirstBuf,
          curLastSnap.screenDirection,
          nextSnap.screenDirection,
          getSpatialPair(activeClip, nextClip),
        )
      : Promise.resolve(null),
  ]);

  return {
    storyId,
    activeClipId: activeClip.id,
    prev: prevSnap,
    currentFirst: curFirstSnap,
    currentLast: curLastSnap,
    next: nextSnap,
    boundaryBefore,
    boundaryAfter,
  };
}
