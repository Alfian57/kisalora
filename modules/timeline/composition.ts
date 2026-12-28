import { z } from "zod";
import { applyFadeCurve, audioFxSchema, defaultAudioFx } from "./audio";
import { colorAdjustSchema, defaultColorAdjust } from "./color";
import { videoEffectSchema } from "./effects";
import {
  clipAnimationSchema, defaultAnimation, defaultTransition, keyframeSchema,
  interpolateField, sliceMotion, transitionSchema,
} from "./motion";
import {
  chromaKeySchema, defaultChromaKey, defaultMask, maskSchema, shapeStyleSchema,
} from "./shapes";
import { averageSpeedOfCurve, defaultSpeedCurve, hasActiveSpeedCurve, sliceSpeedCurve, sourceOffsetFromSpeedCurve, speedCurveSchema } from "./speed";
import { captionWordSchema, defaultTextStyle, textStyleSchema } from "./text";

export const trackIds = ["T2", "T1", "C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"] as const;
const legacyTrackIds = new Set(["C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"]);
export const aspectRatios = ["16:9", "9:16", "1:1", "4:5", "4:3", "21:9"] as const;
export type TimelineAspectRatio = (typeof aspectRatios)[number];
export const blendModes = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "add",
  "difference",
  "hardLight",
] as const;
export type BlendMode = (typeof blendModes)[number];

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

export const markerSchema = z.strictObject({
  id: z.uuid(),
  timeMs: time,
  label: z.string().trim().max(80).default(""),
  color: hexColor.default("#d6b56e"),
});
export type TimelineMarker = z.infer<typeof markerSchema>;

export const loopRangeSchema = z.strictObject({
  startMs: time,
  endMs: time,
}).refine((r) => r.endMs > r.startMs);

export function isTextTrack(trackId: string): boolean {
  return trackId === "C1" || trackId.startsWith("T");
}

export function isTitleTrack(trackId: string): boolean {
  return trackId.startsWith("T");
}

export function sourceSpanMs(clip: {
  durationMs: number;
  speed: number;
  freezeAtSourceMs?: number | null;
  speedCurve?: z.infer<typeof speedCurveSchema>;
}) {
  if (clip.freezeAtSourceMs !== undefined && clip.freezeAtSourceMs !== null) {
    return 0;
  }
  const effectiveSpeed = hasActiveSpeedCurve(clip.speedCurve)
    ? averageSpeedOfCurve(clip.speedCurve)
    : clip.speed;
  return Math.ceil(clip.durationMs * effectiveSpeed);
}

const trackSchema = z.strictObject({
  id: z.enum(trackIds),
  locked: z.boolean(),
  muted: z.boolean(),
  hidden: z.boolean(),
  solo: z.boolean().default(false),
  gain,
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
    { id: "T2", locked: false, hidden: false, muted: false, solo: false, gain: 1 },
    { id: "T1", locked: false, hidden: false, muted: false, solo: false, gain: 1 },
    ...value,
  ];
}

export const clipSchema = z.strictObject({
  id: z.uuid(),
  trackId: z.enum(trackIds),
  assetId: z.uuid().nullable(),
  shotId: z.uuid().nullable(),
  text: z.string().max(2000).refine(
    (value) => !value.includes("\0") && value.isWellFormed() && value.split("\n").length <= 12,
  ),
  textStyle: textStyleSchema.default(defaultTextStyle),
  captionWords: z.array(captionWordSchema).max(200).default([]),
  startMs: time,
  durationMs: time.positive(),
  sourceMs: time,
  speed: z.number().min(0.25).max(4).default(1),
  speedCurve: speedCurveSchema.default(defaultSpeedCurve),
  freezeAtSourceMs: time.nullable().default(null),
  reversed: z.boolean().default(false),
  extractedAudio: z.boolean().default(false),
  fpsEffect: z.enum(["normal", "on_twos"]).default("normal"),
  fadeInMs: time,
  fadeOutMs: time,
  gain,
  muted: z.boolean(),
  startLevel: fraction.default(0),
  peakLevel: fraction.default(1),
  endLevel: fraction.default(0),
  x: position,
  y: position,
  scale: z.number().min(0.05).max(4),
  rotation: z.number().min(-360).max(360),
  opacity: fraction,
  flipH: z.boolean().default(false),
  flipV: z.boolean().default(false),
  blendMode: z.enum(blendModes).default("normal"),
  mask: maskSchema.default(defaultMask),
  chromaKey: chromaKeySchema.default(defaultChromaKey),
  effects: z.array(videoEffectSchema).max(12).default([]),
  isAdjustmentLayer: z.boolean().default(false),
  shape: shapeStyleSchema.nullable().default(null),
  audioFx: audioFxSchema.default(defaultAudioFx),
  color: colorAdjustSchema.default(defaultColorAdjust),
  animation: clipAnimationSchema.default(defaultAnimation),
  keyframes: z.array(keyframeSchema).max(64).default([]),
  transitionIn: transitionSchema.default(defaultTransition),
  crop: z.strictObject({ left: fraction, right: fraction, top: fraction, bottom: fraction }),
  groupId: z.uuid().nullable().default(null),
  disabled: z.boolean().default(false),
  labelColor: hexColor.nullable().default(null),
}).refine((clip) => {
  const textual = isTextTrack(clip.trackId);
  const isShape = Boolean(clip.shape) && isTitleTrack(clip.trackId);
  const isAdj = clip.isAdjustmentLayer && clip.trackId.startsWith("V");
  const validPayload = isShape
    ? clip.assetId === null && !clip.text
    : isAdj
      ? clip.assetId === null && !clip.text
      : textual
        ? clip.assetId === null && !!clip.text.trim()
        : !!clip.assetId && !clip.text;
  return validPayload
    && (!clip.extractedAudio || clip.trackId.startsWith("A"))
    && (!clip.isAdjustmentLayer || clip.trackId.startsWith("V"))
    && (!clip.shape || isTitleTrack(clip.trackId))
    && clip.startMs + clip.durationMs <= MAX_DURATION_MS
    && clip.sourceMs + sourceSpanMs(clip) <= MAX_DURATION_MS
    && clip.fadeInMs + clip.fadeOutMs <= clip.durationMs
    && clip.crop.left + clip.crop.right <= 0.95
    && clip.crop.top + clip.crop.bottom <= 0.95;
});

export const compositionSchema = z.strictObject({
  aspectRatio: z.enum(aspectRatios),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  background: backgroundSchema.default(defaultBackground),
  markers: z.array(markerSchema).max(200).default([]),
  plannedEndMs: time.optional(),
  loopRange: loopRangeSchema.nullable().default(null),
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
    aspectRatio: "16:9",
    fps: 30,
    background: defaultBackground(),
    markers: [],
    loopRange: null,
    clips: [],
    tracks: trackIds.map((id) => ({ id, locked: false, hidden: false, muted: false, solo: false, gain: 1 })),
  };
}

export function createClip(
  trackId: TrackId, startMs: number, durationMs: number, assetId: string | null, text = "",
): Clip {
  return {
    id: crypto.randomUUID(),
    assetId,
    trackId,
    text,
    textStyle: defaultTextStyle(),
    captionWords: [],
    shotId: null,
    startMs,
    durationMs,
    sourceMs: 0,
    speed: 1,
    speedCurve: defaultSpeedCurve(),
    freezeAtSourceMs: null,
    reversed: false,
    extractedAudio: false,
    fpsEffect: "normal",
    gain: 1,
    muted: false,
    fadeInMs: 0,
    fadeOutMs: 0,
    startLevel: 0,
    peakLevel: 1,
    endLevel: 0,
    x: 0,
    y: 0,
    rotation: 0,
    opacity: 1,
    scale: 1,
    flipH: false,
    flipV: false,
    blendMode: "normal",
    mask: defaultMask(),
    chromaKey: defaultChromaKey(),
    effects: [],
    isAdjustmentLayer: false,
    shape: null,
    audioFx: defaultAudioFx(),
    color: defaultColorAdjust(),
    animation: defaultAnimation(),
    keyframes: [],
    transitionIn: defaultTransition(),
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    groupId: null,
    disabled: false,
    labelColor: null,
  };
}

export function durationMs(composition: Composition) {
  return composition.clips.reduce((end, clip) => Math.max(end, clip.startMs + clip.durationMs), composition.plannedEndMs ?? 0);
}

export function validateSources(composition: Composition, assets: readonly Source[]) {
  const sources = new Map(assets.map((asset) => [asset.id, asset]));
  return composition.clips.every((clip) => {
    if (isTextTrack(clip.trackId) || clip.isAdjustmentLayer) {
      return !clip.assetId && !clip.extractedAudio;
    }
    const asset = sources.get(clip.assetId ?? "");
    if (!asset) return false;
    if (clip.trackId.startsWith("A")) {
      const validType = clip.extractedAudio ? asset.type === "video" : asset.type === "audio";
      return validType && asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs;
    }
    if (clip.freezeAtSourceMs !== null && clip.freezeAtSourceMs !== undefined) {
      return !clip.extractedAudio && asset.type !== "audio"
        && (asset.durationMs === null || clip.freezeAtSourceMs <= asset.durationMs);
    }
    return !clip.extractedAudio && asset.type !== "audio"
      && (asset.type === "image" || (asset.durationMs !== null && clip.sourceMs + sourceSpanMs(clip) <= asset.durationMs));
  });
}

export function envelope(clip: Clip, elapsedMs: number): number {
  const { startLevel, peakLevel, endLevel, fadeInMs, fadeOutMs, durationMs } = clip;
  const curve = clip.audioFx?.fadeCurve ?? "linear";
  if (fadeInMs && elapsedMs < fadeInMs) {
    const t = applyFadeCurve(Math.max(0, elapsedMs) / fadeInMs, curve);
    return startLevel + (peakLevel - startLevel) * t;
  }
  const remaining = durationMs - elapsedMs;
  if (fadeOutMs && remaining < fadeOutMs) {
    const t = applyFadeCurve(Math.max(0, remaining) / fadeOutMs, curve);
    return endLevel + (peakLevel - endLevel) * t;
  }
  return peakLevel;
}

export function clipSourceTime(clip: Clip, elapsedMs: number) {
  if (clip.freezeAtSourceMs != null) return clip.freezeAtSourceMs;
  const offset = sourceOffsetFromSpeedCurve(elapsedMs, clip.durationMs, clip.speedCurve, clip.speed);
  const total = sourceOffsetFromSpeedCurve(clip.durationMs, clip.durationMs, clip.speedCurve, clip.speed);
  return clip.sourceMs + (clip.reversed ? total - offset : offset);
}

export function hasVisibleRange(composition: Composition, range: TimeRange) {
  const visibleTracks = new Set(composition.tracks.filter((track) =>
    !track.hidden && (track.id.startsWith("V") || track.id.startsWith("T"))).map((track) => track.id));
  return composition.clips.some((clip) => {
    if (clip.disabled || clip.isAdjustmentLayer || !visibleTracks.has(clip.trackId)) return false;
    const from = Math.max(0, range.startMs - clip.startMs);
    const to = Math.min(clip.durationMs, range.endMs - clip.startMs);
    if (from >= to) return false;
    return interpolateField(clip.keyframes, "opacity", clip.opacity, from) > 0
      || interpolateField(clip.keyframes, "opacity", clip.opacity, to) > 0
      || clip.keyframes.some((keyframe) => keyframe.timeMs > from && keyframe.timeMs < to && (keyframe.opacity ?? 0) > 0);
  });
}

export function sliceClip(clip: Clip, fromMs: number, toMs: number): Clip {
  const durationMs = toMs - fromMs;
  const fadeInMs = Math.max(0, Math.min(durationMs, clip.fadeInMs - fromMs));
  const fadeOutMs = Math.max(0, Math.min(durationMs, toMs - (clip.durationMs - clip.fadeOutMs)));
  const motion = sliceMotion(clip, fromMs, toMs);
  const speedCurve = sliceSpeedCurve(clip.speedCurve, clip.durationMs, fromMs, toMs);
  const speed = hasActiveSpeedCurve(clip.speedCurve) ? 1 : clip.speed;
  const span = sourceSpanMs({ ...clip, speedCurve, speed, durationMs });
  const nextSourceMs = clip.freezeAtSourceMs != null ? clip.sourceMs : Math.max(0, Math.min(
    Math.round(Math.min(clipSourceTime(clip, fromMs), clipSourceTime(clip, toMs))),
    clip.sourceMs + sourceSpanMs(clip) - span,
  ));
  const captionWords = (clip.captionWords ?? [])
    .filter((word) => word.endMs > fromMs && word.startMs < toMs)
    .map((word) => ({
      text: word.text,
      startMs: Math.max(0, word.startMs - fromMs),
      endMs: Math.max(1, Math.min(durationMs, word.endMs - fromMs)),
    }));

  return {
    ...clip,
    ...motion,
    captionWords,
    startMs: clip.startMs + fromMs,
    sourceMs: nextSourceMs,
    speed, speedCurve,
    durationMs,
    fadeInMs,
    fadeOutMs,
    startLevel: fadeInMs ? envelope(clip, fromMs) : 0,
    peakLevel: envelope(clip, fromMs + fadeInMs),
    endLevel: fadeOutMs ? envelope(clip, toMs) : 0,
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
  return { ...composition, clips, plannedEndMs: composition.plannedEndMs === undefined ? undefined : Math.max(0, Math.min(endMs, composition.plannedEndMs) - startMs) };
}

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
