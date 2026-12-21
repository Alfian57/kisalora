import { z } from "zod";

export const trackIds = ["C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"] as const;
export const MAX_DURATION_MS = 4 * 60 * 60 * 1000;
export const MAX_CLIPS = 2000;
export const FPS = 30;
const time = z.number().int().min(0).max(MAX_DURATION_MS);
const fraction = z.number().min(0).max(1);
const position = z.number().min(-2).max(2);
const gain = z.number().min(0).max(2);
const trackSchema = z.strictObject({
  id: z.enum(trackIds), locked: z.boolean(), muted: z.boolean(), hidden: z.boolean(), gain,
});

const clipSchema = z.strictObject({
  id: z.uuid(), trackId: z.enum(trackIds), assetId: z.uuid().nullable(),
  shotId: z.uuid().nullable(), text: z.string().max(2000).refine((value) => !value.includes("\0") && value.isWellFormed() && value.split("\n").length <= 12),
  startMs: time, durationMs: time.positive(), sourceMs: time,
  fadeInMs: time, fadeOutMs: time, gain, muted: z.boolean(),
  startLevel: fraction.default(0), peakLevel: fraction.default(1), endLevel: fraction.default(0),
  x: position, y: position, scale: z.number().min(0.05).max(4),
  rotation: z.number().min(-360).max(360), opacity: fraction,
  crop: z.strictObject({ left: fraction, right: fraction, top: fraction, bottom: fraction }),
}).refine((clip) => {
  const caption = clip.trackId === "C1";
  return (caption ? clip.assetId === null && !!clip.text.trim() : !!clip.assetId && !clip.text)
    && clip.startMs + clip.durationMs <= MAX_DURATION_MS
    && clip.sourceMs + clip.durationMs <= MAX_DURATION_MS
    && clip.fadeInMs + clip.fadeOutMs <= clip.durationMs
    && clip.crop.left + clip.crop.right <= 0.95
    && clip.crop.top + clip.crop.bottom <= 0.95;
});

export const compositionSchema = z.strictObject({
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  tracks: z.array(trackSchema).length(trackIds.length),
  clips: z.array(clipSchema).max(MAX_CLIPS),
}).refine(({ tracks, clips }) => {
  if (new Set(tracks.map((track) => track.id)).size !== trackIds.length
    || new Set(clips.map((clip) => clip.id)).size !== clips.length) return false;
  // One clip per track at any instant. Cross-track overlaps form the composite.
  const ends = new Map<string, number>();
  for (const clip of [...clips].sort((a, b) => a.startMs - b.startMs)) {
    if ((ends.get(clip.trackId) ?? 0) > clip.startMs) return false;
    ends.set(clip.trackId, clip.startMs + clip.durationMs);
  }
  return true;
});

export type Composition = z.infer<typeof compositionSchema>;
export type Track = Composition["tracks"][number];
export type TrackId = Track["id"];
export type Clip = Composition["clips"][number];
export type TimeRange = { startMs: number; endMs: number };
export type Source = { id: string; type: "audio" | "video" | "image"; durationMs: number | null };

export function emptyComposition(): Composition {
  return {
    aspectRatio: "16:9", clips: [],
    tracks: trackIds.map((id) => ({ id, locked: false, hidden: false, muted: false, gain: 1 })),
  };
}

export function createClip(
  trackId: TrackId, startMs: number, durationMs: number, assetId: string | null, text = "",
): Clip {
  return {
    id: crypto.randomUUID(), assetId, trackId, text, shotId: null, startMs, durationMs, sourceMs: 0,
    gain: 1, muted: false, fadeInMs: 0, fadeOutMs: 0, startLevel: 0, peakLevel: 1, endLevel: 0,
    x: 0, y: 0, rotation: 0, opacity: 1, scale: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 },
  };
}

export function durationMs(composition: Composition) {
  return composition.clips.reduce((end, clip) => Math.max(end, clip.startMs + clip.durationMs), 0);
}

export function validateSources(composition: Composition, assets: readonly Source[]) {
  const sources = new Map(assets.map((asset) => [asset.id, asset]));
  return composition.clips.every((clip) => {
    if (clip.trackId === "C1") return !clip.assetId;
    const asset = sources.get(clip.assetId ?? "");
    return !!asset && (asset.type === "audio") === clip.trackId.startsWith("A")
      && (asset.type === "image" || (asset.durationMs !== null && clip.sourceMs + clip.durationMs <= asset.durationMs));
  });
}

export function envelope(clip: Clip, elapsedMs: number): number {
  const { startLevel, peakLevel, endLevel, fadeInMs, fadeOutMs, durationMs } = clip;
  if (fadeInMs && elapsedMs < fadeInMs) {
    return startLevel + (peakLevel - startLevel) * Math.max(0, elapsedMs) / fadeInMs;
  }
  const remaining = durationMs - elapsedMs;
  if (fadeOutMs && remaining < fadeOutMs) {
    return endLevel + (peakLevel - endLevel) * Math.max(0, remaining) / fadeOutMs;
  }
  return peakLevel;
}

// Crop the existing gain/opacity curve as well as the source. A range can start
// or end inside a fade, or lie entirely inside one of its slopes.
export function sliceClip(clip: Clip, fromMs: number, toMs: number): Clip {
  const durationMs = toMs - fromMs;
  const fadeInMs = Math.max(0, Math.min(durationMs, clip.fadeInMs - fromMs));
  const fadeOutMs = Math.max(0, Math.min(durationMs, toMs - (clip.durationMs - clip.fadeOutMs)));
  return {
    ...clip, startMs: clip.startMs + fromMs, sourceMs: clip.sourceMs + fromMs, durationMs,
    fadeInMs, fadeOutMs, startLevel: fadeInMs ? envelope(clip, fromMs) : 0,
    peakLevel: envelope(clip, fromMs + fadeInMs), endLevel: fadeOutMs ? envelope(clip, toMs) : 0,
  };
}

export function sliceComposition(composition: Composition, range: TimeRange): Composition {
  const { startMs, endMs } = range;
  const clips = composition.clips.flatMap((clip) => {
    const from = Math.max(0, startMs - clip.startMs);
    const to = Math.min(clip.durationMs, endMs - clip.startMs);
    if (from >= to) return [];
    const sliced = sliceClip(clip, from, to);
    return [{ ...sliced, startMs: sliced.startMs - startMs }];
  });
  return { ...composition, clips };
}

// Crop in source space. Fit the surviving rectangle to the frame, then apply
// zoom and rotate around its center, positioned in signed frame fractions.
export function geometry(clip: Clip, sourceWidth: number, sourceHeight: number, width: number, height: number) {
  const cropX = Math.min(sourceWidth - 1, Math.round(clip.crop.left * sourceWidth));
  const cropY = Math.min(sourceHeight - 1, Math.round(clip.crop.top * sourceHeight));
  const cropWidth = Math.max(1, sourceWidth - cropX - Math.round(clip.crop.right * sourceWidth));
  const cropHeight = Math.max(1, sourceHeight - cropY - Math.round(clip.crop.bottom * sourceHeight));
  const scale = Math.min(width / cropWidth, height / cropHeight) * clip.scale;
  return {
    cropX, cropY, cropWidth, cropHeight,
    scaledWidth: Math.max(1, Math.round(cropWidth * scale)),
    scaledHeight: Math.max(1, Math.round(cropHeight * scale)),
    centerX: Math.round(width * (0.5 + clip.x)), centerY: Math.round(height * (0.5 + clip.y)),
  };
}

// Deterministic wrapping for both browser and worker without loading a font on
// the server. Preserve explicit line breaks and scale down long dialogue.
export function captionLayout(text: string, width: number, height: number) {
  let fontSize = Math.round(height * 0.047);
  let lines: string[];
  let lineHeight: number;
  do {
    const limit = Math.max(1, Math.floor(width * 0.88 / (fontSize * 0.61)));
    lines = [];
    for (const paragraph of text.trim().split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        if (line && line.length + word.length + 1 > limit) {
          lines.push(line);
          line = "";
        }
        for (const char of (line ? " " : "") + word) {
          if (line.length >= limit) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      }
      if (line) lines.push(line);
    }
    lineHeight = Math.round(fontSize * 1.2);
    if (lines.length * lineHeight <= height * 0.55 || fontSize <= 8) break;
    fontSize = Math.floor(fontSize * 0.9);
  } while (true);
  const firstBaseline = Math.round(height * 0.92) - (lines.length - 1) * lineHeight;
  return { lines, fontSize, lineHeight, firstBaseline };
}
