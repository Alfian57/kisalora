import { z } from "zod";

export const animKinds = [
  "none", "fade", "zoomIn", "zoomOut",
  "slideLeft", "slideRight", "slideUp", "slideDown",
  "spinIn", "spinOut", "pop",
] as const;

export const easingKinds = ["linear", "easeIn", "easeOut", "easeInOut"] as const;

export const transitionKinds = [
  "none", "dissolve", "fadeBlack", "slideLeft", "slideRight", "slideUp", "zoomIn", "zoomOut",
] as const;

export type AnimKind = (typeof animKinds)[number];
export type EasingKind = (typeof easingKinds)[number];
export type TransitionKind = (typeof transitionKinds)[number];

const position = z.number().min(-2).max(2);
const fraction = z.number().min(0).max(1);

export const animSpecSchema = z.strictObject({
  kind: z.enum(animKinds).default("none"),
  durationMs: z.number().int().min(0).max(10_000).default(500),
});

export const clipAnimationSchema = z.strictObject({
  in: animSpecSchema.default(() => ({ kind: "none" as const, durationMs: 500 })),
  out: animSpecSchema.default(() => ({ kind: "none" as const, durationMs: 500 })),
});

export const keyframeSchema = z.strictObject({
  id: z.uuid(),
  timeMs: z.number().int().min(0).max(4 * 60 * 60 * 1000),
  easing: z.enum(easingKinds).default("easeInOut"),
  x: position.optional(),
  y: position.optional(),
  scale: z.number().min(0.05).max(4).optional(),
  rotation: z.number().min(-360).max(360).optional(),
  opacity: fraction.optional(),
  gain: z.number().min(0).max(2).optional(),
});

export const transitionSchema = z.strictObject({
  kind: z.enum(transitionKinds).default("none"),
  durationMs: z.number().int().min(0).max(2000).default(500),
});

export type AnimSpec = z.infer<typeof animSpecSchema>;
export type ClipAnimation = z.infer<typeof clipAnimationSchema>;
export type Keyframe = z.infer<typeof keyframeSchema>;
export type Transition = z.infer<typeof transitionSchema>;

export function defaultAnimation(): ClipAnimation {
  return { in: { kind: "none", durationMs: 500 }, out: { kind: "none", durationMs: 500 } };
}

export function defaultTransition(): Transition {
  return { kind: "none", durationMs: 500 };
}

export type TransitionWindow = {
  kind: Exclude<TransitionKind, "none">;
  durationMs: number;
  halfMs: number;
};

export type ClipTransitions = {
  in?: TransitionWindow;
  out?: TransitionWindow;
};

export type MotionClipLike = {
  id: string;
  trackId: string;
  startMs: number;
  durationMs: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  fadeInMs: number;
  fadeOutMs: number;
  startLevel: number;
  peakLevel: number;
  endLevel: number;
  animation: ClipAnimation;
  keyframes: Keyframe[];
  transitionIn: Transition;
};

export type MotionPose = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
};

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function applyEasing(easing: EasingKind, rawP: number): number {
  const p = clamp(rawP, 0, 1);
  if (easing === "linear") return p;
  if (easing === "easeIn") return p * p * p;
  if (easing === "easeOut") return 1 - Math.pow(1 - p, 3);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

export function computeTransitionMap(clips: readonly MotionClipLike[]): Map<string, ClipTransitions> {
  const result = new Map<string, ClipTransitions>();
  const byTrack = new Map<string, MotionClipLike[]>();
  for (const clip of clips) {
    if (!clip.trackId.startsWith("V")) continue;
    const list = byTrack.get(clip.trackId) ?? [];
    list.push(clip);
    byTrack.set(clip.trackId, list);
  }
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
    for (let i = 1; i < list.length; ++i) {
      const prev = list[i - 1];
      const next = list[i];
      if (prev.startMs + prev.durationMs !== next.startMs) continue;
      if (next.transitionIn.kind === "none" || next.transitionIn.durationMs <= 0) continue;
      const maxDur = Math.min(next.transitionIn.durationMs, prev.durationMs, next.durationMs);
      const halfMs = Math.max(17, Math.floor(maxDur / 2));
      const window: TransitionWindow = { kind: next.transitionIn.kind, durationMs: halfMs * 2, halfMs };
      result.set(prev.id, { ...(result.get(prev.id) ?? {}), out: window });
      result.set(next.id, { ...(result.get(next.id) ?? {}), in: window });
    }
  }
  return result;
}

export function hasDynamicMotion(clip: MotionClipLike, transitions?: ClipTransitions): boolean {
  return clip.keyframes.length > 0
    || (clip.animation.in.kind !== "none" && clip.animation.in.durationMs > 0)
    || (clip.animation.out.kind !== "none" && clip.animation.out.durationMs > 0)
    || !!transitions?.in
    || !!transitions?.out;
}

export function interpolateField(
  keyframes: readonly Keyframe[],
  field: "x" | "y" | "scale" | "rotation" | "opacity" | "gain",
  base: number,
  elapsedMs: number,
): number {
  const filtered = keyframes.filter((kf) => kf[field] !== undefined).sort((a, b) => a.timeMs - b.timeMs);
  if (!filtered.length) return base;
  if (elapsedMs <= filtered[0].timeMs) return filtered[0][field]!;
  const last = filtered[filtered.length - 1];
  if (elapsedMs >= last.timeMs) return last[field]!;
  for (let i = 0; i < filtered.length - 1; ++i) {
    const a = filtered[i];
    const b = filtered[i + 1];
    if (elapsedMs >= a.timeMs && elapsedMs <= b.timeMs) {
      const span = Math.max(1, b.timeMs - a.timeMs);
      const t = applyEasing(b.easing, (elapsedMs - a.timeMs) / span);
      return a[field]! + (b[field]! - a[field]!) * t;
    }
  }
  return base;
}

function clipEnvelope(clip: MotionClipLike, elapsedMs: number): number {
  const { startLevel, peakLevel, endLevel, fadeInMs, fadeOutMs, durationMs } = clip;
  const clamped = clamp(elapsedMs, 0, durationMs);
  if (fadeInMs && clamped < fadeInMs) {
    return startLevel + (peakLevel - startLevel) * clamped / fadeInMs;
  }
  const remaining = durationMs - clamped;
  if (fadeOutMs && remaining < fadeOutMs) {
    return endLevel + (peakLevel - endLevel) * remaining / fadeOutMs;
  }
  return peakLevel;
}

function applyAnimation(kind: AnimKind, p: number, pose: MotionPose) {
  const e = applyEasing("easeOut", p);
  switch (kind) {
    case "fade":
      pose.opacity *= e;
      break;
    case "zoomIn":
      pose.scale *= 0.6 + 0.4 * e;
      pose.opacity *= e;
      break;
    case "zoomOut":
      pose.scale *= 1.4 - 0.4 * e;
      pose.opacity *= e;
      break;
    case "slideLeft":
      pose.x += 1 - e;
      break;
    case "slideRight":
      pose.x -= 1 - e;
      break;
    case "slideUp":
      pose.y += 1 - e;
      break;
    case "slideDown":
      pose.y -= 1 - e;
      break;
    case "spinIn":
      pose.rotation -= 90 * (1 - e);
      pose.scale *= 0.65 + 0.35 * e;
      pose.opacity *= e;
      break;
    case "spinOut":
      pose.rotation += 90 * (1 - e);
      pose.scale *= 0.65 + 0.35 * e;
      pose.opacity *= e;
      break;
    case "pop": {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const back = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
      pose.scale *= Math.max(0.1, back);
      pose.opacity *= Math.min(1, p * 2.5);
      break;
    }
    default:
      break;
  }
}

function applyTransition(kind: Exclude<TransitionKind, "none">, role: "in" | "out", rawP: number, pose: MotionPose) {
  const p = clamp(rawP, 0, 1);
  const e = applyEasing("easeInOut", p);
  if (kind === "dissolve") {
    pose.opacity *= role === "in" ? p : 1 - p * p * p;
  } else if (kind === "fadeBlack") {
    pose.opacity *= role === "in" ? Math.max(0, 2 * p - 1) : Math.max(0, 1 - 2 * p);
  } else if (kind === "slideLeft") {
    pose.x += role === "in" ? 1 - e : -e;
  } else if (kind === "slideRight") {
    pose.x += role === "in" ? -(1 - e) : e;
  } else if (kind === "slideUp") {
    pose.y += role === "in" ? 1 - e : -e;
  } else if (kind === "zoomIn") {
    pose.scale *= role === "in" ? 0.75 + 0.25 * e : 1 + 0.35 * e;
    pose.opacity *= role === "in" ? p : 1 - p;
  } else if (kind === "zoomOut") {
    pose.scale *= role === "in" ? 1.35 - 0.35 * e : 1 - 0.25 * e;
    pose.opacity *= role === "in" ? p : 1 - p;
  }
}

export function evaluateClipMotion(
  clip: MotionClipLike,
  elapsedMs: number,
  transitions?: ClipTransitions,
): MotionPose {
  const clampedElapsed = clamp(elapsedMs, 0, clip.durationMs);
  const pose: MotionPose = {
    x: interpolateField(clip.keyframes, "x", clip.x, clampedElapsed),
    y: interpolateField(clip.keyframes, "y", clip.y, clampedElapsed),
    scale: interpolateField(clip.keyframes, "scale", clip.scale, clampedElapsed),
    rotation: interpolateField(clip.keyframes, "rotation", clip.rotation, clampedElapsed),
    opacity: interpolateField(clip.keyframes, "opacity", clip.opacity, clampedElapsed),
  };

  const inDur = Math.min(clip.animation.in.durationMs, clip.durationMs);
  if (clip.animation.in.kind !== "none" && inDur > 0 && clampedElapsed < inDur) {
    applyAnimation(clip.animation.in.kind, clampedElapsed / inDur, pose);
  }
  const outDur = Math.min(clip.animation.out.durationMs, clip.durationMs);
  if (clip.animation.out.kind !== "none" && outDur > 0 && clampedElapsed > clip.durationMs - outDur) {
    const remaining = clip.durationMs - clampedElapsed;
    applyAnimation(clip.animation.out.kind, remaining / outDur, pose);
  }

  pose.opacity *= clipEnvelope(clip, clampedElapsed);

  if (transitions?.in && elapsedMs < transitions.in.halfMs) {
    const p = (elapsedMs + transitions.in.halfMs) / transitions.in.durationMs;
    applyTransition(transitions.in.kind, "in", p, pose);
  }
  if (transitions?.out && elapsedMs > clip.durationMs - transitions.out.halfMs) {
    const p = (elapsedMs - (clip.durationMs - transitions.out.halfMs)) / transitions.out.durationMs;
    applyTransition(transitions.out.kind, "out", p, pose);
  }

  return {
    x: clamp(pose.x, -3, 3),
    y: clamp(pose.y, -3, 3),
    scale: clamp(pose.scale, 0.05, 4),
    rotation: clamp(pose.rotation, -720, 720),
    opacity: clamp(pose.opacity, 0, 1),
  };
}

export function sliceMotion(clip: MotionClipLike, fromMs: number, toMs: number) {
  const newDuration = toMs - fromMs;
  const keyframes = clip.keyframes
    .filter((kf) => kf.timeMs >= fromMs && kf.timeMs <= toMs)
    .map((kf) => ({ ...kf, timeMs: kf.timeMs - fromMs }));
  if (clip.keyframes.length) {
    const hasStart = keyframes.some((kf) => kf.timeMs === 0);
    const hasEnd = keyframes.some((kf) => kf.timeMs === newDuration);
    const dropInterior = () => {
      const idx = keyframes.findLastIndex((kf) => kf.timeMs !== 0 && kf.timeMs !== newDuration);
      keyframes.splice(idx >= 0 ? idx : Math.max(0, keyframes.length - 2), 1);
    };
    if (fromMs > 0 && !hasStart) {
      if (keyframes.length >= 64) {
        // Reserve room for the final keyframe at newDuration by dropping an interior keyframe.
        dropInterior();
      }
      keyframes.unshift({
        id: crypto.randomUUID(),
        timeMs: 0,
        easing: "linear",
        x: interpolateField(clip.keyframes, "x", clip.x, fromMs),
        y: interpolateField(clip.keyframes, "y", clip.y, fromMs),
        scale: interpolateField(clip.keyframes, "scale", clip.scale, fromMs),
        rotation: interpolateField(clip.keyframes, "rotation", clip.rotation, fromMs),
        opacity: interpolateField(clip.keyframes, "opacity", clip.opacity, fromMs),
      });
    }
    if (toMs < clip.durationMs && !hasEnd) {
      if (keyframes.length >= 64) {
        // Preserve the end pose at toMs by dropping an interior keyframe instead of truncating.
        dropInterior();
      }
      keyframes.push({
        id: crypto.randomUUID(),
        timeMs: newDuration,
        easing: "linear",
        x: interpolateField(clip.keyframes, "x", clip.x, toMs),
        y: interpolateField(clip.keyframes, "y", clip.y, toMs),
        scale: interpolateField(clip.keyframes, "scale", clip.scale, toMs),
        rotation: interpolateField(clip.keyframes, "rotation", clip.rotation, toMs),
        opacity: interpolateField(clip.keyframes, "opacity", clip.opacity, toMs),
      });
    }
  }
  const capped = keyframes.length > 64
    ? [...keyframes.slice(0, 63), keyframes[keyframes.length - 1]]
    : keyframes;
  const animation: ClipAnimation = {
    in: fromMs > 0 ? { kind: "none", durationMs: 500 } : { ...clip.animation.in },
    out: toMs < clip.durationMs ? { kind: "none", durationMs: 500 } : { ...clip.animation.out },
  };
  const transitionIn: Transition = fromMs > 0 ? defaultTransition() : { ...clip.transitionIn };
  return { keyframes: capped, animation, transitionIn };
}

export function evaluateClipGain(
  clip: { gain: number; keyframes: readonly Keyframe[] },
  elapsedMs: number,
): number {
  return clamp(interpolateField(clip.keyframes, "gain", clip.gain, Math.max(0, elapsedMs)), 0, 2);
}

export function upsertKeyframe(
  keyframes: readonly Keyframe[],
  timeMs: number,
  values: Partial<Pick<Keyframe, "x" | "y" | "scale" | "rotation" | "opacity" | "gain" | "easing">>,
): Keyframe[] {
  const snapped = Math.max(0, Math.round(timeMs));
  const existing = keyframes.find((kf) => Math.abs(kf.timeMs - snapped) <= 20);
  if (existing) {
    return keyframes.map((kf) => (kf.id === existing.id ? { ...kf, ...values } : kf));
  }
  if (keyframes.length >= 64) return [...keyframes];
  return [
    ...keyframes,
    { id: crypto.randomUUID(), timeMs: snapped, easing: values.easing ?? "easeInOut", ...values },
  ].sort((a, b) => a.timeMs - b.timeMs);
}
