import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  storedImages, stories, storyTimelines, type LayeredRenderManifest, type RenderManifest,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  compositionSchema, durationMs, FPS, hasVisibleRange, sliceComposition, validateSources,
  type TimelineAspectRatio,
} from "@/modules/timeline/composition";
import type { RenderRequest, TimelineRenderRequest } from "./contracts";

function invalid(): never {
  throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
}

export function dimensions(aspectRatio: TimelineAspectRatio, quality: number) {
  const [widthUnits, heightUnits] = aspectRatio.split(":").map(Number);
  // Short-side quality tier so portrait 9:16 exports crisp 720x1280 / 1080x1920 instead of 406x720.
  // H.264 4:2:0 frames always require even width and even height.
  if (widthUnits < heightUnits) {
    return { width: quality, height: 2 * Math.round(quality * heightUnits / widthUnits / 2) };
  }
  return { width: 2 * Math.round(quality * widthUnits / heightUnits / 2), height: quality };
}

export function matchesRequest(
  job: { universeId: string; manifest: RenderManifest }, request: RenderRequest,
) {
  const saved = job.manifest;
  if ("retryJobId" in request) return request.retryJobId === saved.retryJobId;
  if (saved.retryJobId || job.universeId !== request.universeId) return false;
  const savedQuality = saved.qualityHeight ?? Math.min(saved.width, saved.height);
  const savedPreset = saved.masterAudioPreset ?? "raw";
  const reqPreset = request.masterAudioPreset ?? "raw";
  return saved.schemaVersion === 2 && saved.storyId === request.storyId && saved.revision === request.revision
    && savedQuality === request.height && savedPreset === reqPreset
    && Boolean(saved.antiBandingExport) === Boolean(request.antiBandingExport)
    && isDeepStrictEqual(saved.range, request.range);
}

export async function snapshotManifest(tx: Transaction, input: TimelineRenderRequest): Promise<LayeredRenderManifest> {
  const [row] = await tx.select({ timeline: storyTimelines }).from(storyTimelines)
    .innerJoin(stories, eq(stories.id, storyTimelines.storyId))
    .where(and(eq(stories.universeId, input.universeId), eq(stories.id, input.storyId), isNull(stories.deletedAt)))
    .for("share");
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (row.timeline.revision !== input.revision) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  const saved = compositionSchema.safeParse(row.timeline.composition);
  const { range } = input;
  if (!saved.success || range.endMs > durationMs(saved.data)) invalid();
  const composition = sliceComposition(saved.data, range);
  if (!hasVisibleRange(composition, { startMs: 0, endMs: range.endMs - range.startMs })) invalid();
  return {
    schemaVersion: 2,
    storyId: input.storyId,
    revision: input.revision,
    fps: composition.fps ?? FPS,
    composition,
    range,
    durationMs: range.endMs - range.startMs,
    qualityHeight: input.height,
    ...(input.masterAudioPreset && input.masterAudioPreset !== "raw" ? { masterAudioPreset: input.masterAudioPreset } : {}),
    ...(input.embedAiProvenance ? { provenanceComment: `Kisalora AI Studio · story:${input.storyId} · rev:${input.revision} · contains_ai_generated_media:true` } : {}),
    ...(input.antiBandingExport ? { antiBandingExport: true } : {}),
    ...dimensions(composition.aspectRatio, input.height),
  };
}

export function renderSourceIds(manifest: RenderManifest) {
  const ids = manifest.composition.clips.flatMap((clip) => clip.assetId ? [clip.assetId] : []);
  return [...new Set(ids)];
}

export async function validateRenderAssets(tx: Transaction, ownerId: string, universeId: string, manifest: RenderManifest) {
  const ids = renderSourceIds(manifest);
  if (!ids.length) {
    if (!validateSources(manifest.composition, [])) invalid();
    return;
  }
  const assets = await tx.select({
    id: storedImages.id, type: storedImages.assetType, durationMs: storedImages.durationMs,
  }).from(storedImages).where(and(
    inArray(storedImages.id, ids), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
    isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
  )).for("share");
  if (assets.length !== ids.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (!validateSources(manifest.composition, assets)) invalid();
}
