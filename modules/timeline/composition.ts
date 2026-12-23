import { z } from "zod";
import { colorAdjustSchema, defaultColorAdjust } from "./color";
import {
  clipAnimationSchema, defaultAnimation, defaultTransition, keyframeSchema,
  sliceMotion, transitionSchema,
} from "./motion";
import { defaultTextStyle, textStyleSchema } from "./text";

export const trackIds = ["T2", "T1", "C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"] as const;
const legacyTrackIds = new Set(["C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"]);
export const MAX_DURATION_MS = 4 * 60 * 60 * 1000;
export const MAX_CLIPS = 2000;
export const FPS = 30;
const time = z.number().int().min(0).max(MAX_DURATION_MS);
const fraction = z.number().min(0).max(1);
const position = z.number().min(-2).max(2);
const gain = z.number().min(0).max(2);
export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const backgroundSchema = z.strictObject({
  mode: z.enum(["black", "color", "blur"]).default("black"),
  color: hexColor.default("#000000"),
  blur: z.number().int().min(4).max(60).default(24),
});
export type Background = z.infer<typeof backgroundSchema>;
export function defaultBackground(): Background {
  return { mode: "black", color: "#000000", blur: 24 };
}

export function isTextTrack(trackId: string): boolean {
  return trackId === "C1" || trackId.startsWith("T");
}

export function isTitleTrack(trackId: string): boolean {
  return trackId.startsWith("T");
}

export function sourceSpanMs(clip: { durationMs: number; speed: number }) {
  return Math.ceil(clip.durationMs * clip.speed);
}

const trackSchema = z.strictObject({
  id: z.enum(trackIds), locked: z.boolean(), muted: z.boolean(), hidden: z.boolean(), gain,
});

function normalizeLegacyTracks(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== legacyTrackIds.size) return value;
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || typeof (entry as { id?: unknown }).id !== "string") return value;
    const id = (entry as { id: string }).id;
    if (!legacyTrackIds.has(id) || seen.has(id)) return value;
    seen.add(id);
  }
  return [
    { id: "T2", locked: false, hidden: false, muted: false, gain: 1 },
    { id: "T1", locked: false, hidden: false, muted: false, gain: 1 },
    ...value,
  ];
}

const clipSchema = z.strictObject({
  id: z.uuid(), trackId: z.enum(trackIds), assetId: z.uuid().nullable(),
  shotId: z.uuid().nullable(), text: z.string().max(2000).refine((value) => !value.includes("\0") && value.isWellFormed() && value.split("\n").length <= 12),
  textStyle: textStyleSchema.default(defaultTextStyle),
  startMs: time, durationMs: time.positive(), sourceMs: time,
  speed: z.number().min(0.25).max(4).default(1),
  extractedAudio: z.boolean().default(false),
  fadeInMs: time, fadeOutMs: time, gain, muted: z.boolean(),
  startLevel: fraction.default(0), peakLevel: fraction.default(1), endLevel: fraction.default(0),
  x: position, y: position, scale: z.number().min(0.05).max(4),
  rotation: z.number().min(-360).max(360), opacity: fraction,
  color: colorAdjustSchema.default(defaultColorAdjust),
  animation: clipAnimationSchema.default(defaultAnimation),
  keyframes: z.array(keyframeSchema).max(64).default([]),
  transitionIn: transitionSchema.default(defaultTransition),
  crop: z.strictObject({ left: fraction, right: fraction, top: fraction, bottom: fraction }),
}).refine((clip) => {
  const textual = isTextTrack(clip.trackId);
  return (textual ? clip.assetId === null && !!clip.text.trim() : !!clip.assetId && !clip.text)
    && (!clip.extractedAudio || clip.trackId.startsWith("A"))
    && clip.startMs + clip.durationMs <= MAX_DURATION_MS
    && clip.sourceMs + sourceSpanMs(clip) <= MAX_DURATION_MS
    && clip.fadeInMs + clip.fadeOutMs <= clip.durationMs
    && clip.crop.left + clip.crop.right <= 0.95
    && clip.crop.top + clip.crop.bottom <= 0.95;
});

export const compositionSchema = z.strictObject({
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  background: backgroundSchema.default(defaultBackground),
  tracks: z.preprocess(normalizeLegacyTracks, z.array(trackSchema).length(trackIds.length)),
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
    aspectRatio: "16:9", background: defaultBackground(), clips: [],
    tracks: trackIds.map((id) => ({ id, locked: false, hidden: false, muted: false, gain: 1 })),
  };
}

export function createClip(
  trackId: TrackId, startMs: number, durationMs: number, assetId: string | null, text = "",
): Clip {
  return {
    id: crypto.randomUUID(), assetId, trackId, text, textStyle: defaultTextStyle(), shotId: null,
    startMs, durationMs, sourceMs: 0, speed: 1, extractedAudio: false,
    gain: 1, muted: false, fadeInMs: 0, fadeOutMs: 0, startLevel: 0, peakLevel: 1, endLevel: 0,
    x: 0, y: 0, rotation: 0, opacity: 1, scale: 1, color: defaultColorAdjust(),
    animation: defaultAnimation(), keyframes: [], transitionIn: defaultTransition(),
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
  };
}

export function durationMs(composition: Composition) {
  return composition.clips.reduce((end, clip) => Math.max(end, clip.startMs + clip.durationMs), 0);
}

export function validateSources(composition: Composition, assets: readonly Source[]) {
  const sources = new Map(assets.map((asset) => [asset.id, asset]));
  return composition.clips.every((clip) => {
    if (isTextTrack(clip.trackId)) return !clip.assetId && !clip.extractedAudio;
    const asset = sources.get(clip.assetId ?? "");
    if (!asset) return false;
    if (clip.trackId.startsWith("A")) {
      const validType = clip.extractedAudio ? asset.type === "video" : asset.type === "audio";
      return validType && asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs;
    }
    return !clip.extractedAudio && asset.type !== "audio"
      && (asset.type === "image" || (asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs));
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
  const motion = sliceMotion(clip, fromMs, toMs);
  return {
    ...clip, ...motion, startMs: clip.startMs + fromMs, sourceMs: clip.sourceMs + Math.round(fromMs * clip.speed), durationMs,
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
