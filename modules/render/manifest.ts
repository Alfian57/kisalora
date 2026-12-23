import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  storedImages, stories, storyTimelines, type LegacyRenderManifest, type RenderManifest,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { compositionSchema, durationMs, sliceComposition, validateSources } from "@/modules/timeline/composition";
import type { LegacyRenderRequest, RenderRequest, TimelineRenderRequest } from "./contracts";

function invalid(): never {
  throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
}

function dimensions(aspectRatio: LegacyRenderRequest["aspectRatio"], height: number) {
  const [widthUnits, heightUnits] = aspectRatio.split(":").map(Number);
  // H.264 4:2:0 frames need an even width, including in portrait.
  return { width: 2 * Math.round(height * widthUnits / heightUnits / 2), height };
}

function legacyManifest(input: LegacyRenderRequest): LegacyRenderManifest {
  const duration = input.clips.reduce((total, clip) => total + clip.trimEndMs - clip.trimStartMs, 0);
  if (input.audio.some((track) => track.endMs > duration) || input.subtitles.some((line) => line.endMs > duration)) invalid();
  return {
    schemaVersion: 1, ...dimensions(input.aspectRatio, input.height), durationMs: duration,
    clips: input.clips, audio: input.audio, subtitles: input.subtitles,
  };
}

export function matchesRequest(
  job: { universeId: string; manifest: RenderManifest }, request: RenderRequest,
) {
  const saved = job.manifest;
  if ("retryJobId" in request) return request.retryJobId === saved.retryJobId;
  if (saved.retryJobId || job.universeId !== request.universeId) return false;
  if ("schemaVersion" in request) {
    return saved.schemaVersion === 2 && saved.storyId === request.storyId && saved.revision === request.revision
      && saved.height === request.height && isDeepStrictEqual(saved.range, request.range);
  }
  // PostgreSQL JSONB reorders keys. Compare values, independent of that order.
  return saved.schemaVersion === 1 && isDeepStrictEqual(saved, legacyManifest(request));
}

export async function snapshotManifest(tx: Transaction, input: TimelineRenderRequest | LegacyRenderRequest): Promise<RenderManifest> {
  if (!("schemaVersion" in input)) return legacyManifest(input);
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
  const visual = new Set(composition.tracks
    .filter((track) => (track.id.startsWith("V") || track.id.startsWith("T")) && !track.hidden)
    .map(({ id }) => id));
  if (!composition.clips.some((clip) => visual.has(clip.trackId) && clip.opacity > 0)) invalid();
  return {
    schemaVersion: 2, storyId: input.storyId, revision: input.revision, composition, range,
    durationMs: range.endMs - range.startMs, ...dimensions(composition.aspectRatio, input.height),
  };
}

export function renderSourceIds(manifest: RenderManifest) {
  const ids = manifest.schemaVersion === 1
    ? [...manifest.clips, ...manifest.audio].map((item) => item.assetId)
    : manifest.composition.clips.flatMap((clip) => clip.assetId ? [clip.assetId] : []);
  return [...new Set(ids)];
}

export async function validateRenderAssets(tx: Transaction, ownerId: string, universeId: string, manifest: RenderManifest) {
  const ids = renderSourceIds(manifest);
  const assets = await tx.select({
    id: storedImages.id, type: storedImages.assetType, durationMs: storedImages.durationMs,
  }).from(storedImages).where(and(
    inArray(storedImages.id, ids), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, universeId),
    isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt),
  )).for("share");
  if (assets.length !== ids.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (manifest.schemaVersion === 2) {
    if (!validateSources(manifest.composition, assets)) invalid();
    return;
  }
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  for (const clip of manifest.clips) {
    const asset = byId.get(clip.assetId);
    if (!asset || asset.type === "audio" || (asset.durationMs !== null && clip.trimEndMs > asset.durationMs)) invalid();
  }
  for (const track of manifest.audio) {
    const asset = byId.get(track.assetId);
    if (!asset || asset.type !== "audio" || asset.durationMs === null || track.endMs - track.startMs > asset.durationMs) invalid();
  }
}
