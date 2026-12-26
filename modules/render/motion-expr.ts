import { envelope, FPS, type Clip } from "@/modules/timeline/composition";
import { evaluateShakeOffset } from "@/modules/timeline/effects";
import { evaluateClipGain, evaluateClipMotion, type ClipTransitions } from "@/modules/timeline/motion";
import { hasActiveSpeedCurve, sourceOffsetFromSpeedCurve } from "@/modules/timeline/speed";

export type SamplePoint = { tSec: number; value: number };

const STEP_MS = 100;

function simplifySamples(points: readonly SamplePoint[], tolerance: number): SamplePoint[] {
  if (points.length <= 2) return [...points];
  const kept: SamplePoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; ++i) {
    const prev = kept[kept.length - 1];
    const curr = points[i];
    const next = points[i + 1];
    const ratio = (curr.tSec - prev.tSec) / Math.max(1e-6, next.tSec - prev.tSec);
    const interp = prev.value + (next.value - prev.value) * ratio;
    if (Math.abs(curr.value - interp) > tolerance) kept.push(curr);
  }
  kept.push(points[points.length - 1]);
  return kept;
}

export function compilePiecewiseExpr(
  rawPoints: readonly SamplePoint[],
  timeVar: string,
  tolerance = 0.0008,
): string {
  const points = simplifySamples(rawPoints, tolerance);
  if (!points.length) return "0";
  const allEqual = points.every((pt) => Math.abs(pt.value - points[0].value) <= tolerance);
  if (allEqual) return points[0].value.toFixed(5);

  const segExpr = (a: SamplePoint, b: SamplePoint): string => {
    if (Math.abs(b.value - a.value) <= tolerance / 2 || Math.abs(b.tSec - a.tSec) < 1e-6) {
      return a.value.toFixed(5);
    }
    const slope = (b.value - a.value) / (b.tSec - a.tSec);
    return `(${a.value.toFixed(5)}+(${slope.toFixed(5)})*(${timeVar}-${a.tSec.toFixed(5)}))`;
  };

  const segments: { endT: number; expr: string }[] = [];
  for (let i = 0; i < points.length - 1; ++i) {
    segments.push({ endT: points[i + 1].tSec, expr: segExpr(points[i], points[i + 1]) });
  }

  function buildTree(lo: number, hi: number): string {
    if (lo === hi) return segments[lo].expr;
    const mid = Math.floor((lo + hi) / 2);
    const splitT = segments[mid].endT.toFixed(5);
    return `if(lt(${timeVar},${splitT}),${buildTree(lo, mid)},${buildTree(mid + 1, hi)})`;
  }

  return buildTree(0, segments.length - 1);
}

export type CompiledMotion = {
  padBeforeMs: number;
  padAfterMs: number;
  visStartMs: number;
  visEndMs: number;
  visDurationMs: number;
  scaleExpr: string;
  scaleVaries: boolean;
  maxScale: number;
  rotationExpr: string;
  rotationActive: boolean;
  centerXExpr: string;
  centerYExpr: string;
  alphaAtFrame: (localMs: number) => number;
};

export function hasCameraShake(clip: Clip): boolean {
  return Boolean(clip.effects?.some((fx) => fx.enabled && fx.kind === "cameraShake" && fx.intensity > 0));
}

export function compileClipMotion(
  clip: Clip,
  frameWidth: number,
  frameHeight: number,
  transitions?: ClipTransitions,
): CompiledMotion {
  const padBeforeMs = transitions?.in ? transitions.in.halfMs : 0;
  const padAfterMs = transitions?.out ? transitions.out.halfMs : 0;
  const visStartMs = Math.max(0, clip.startMs - padBeforeMs);
  const actualPadBefore = clip.startMs - visStartMs;
  const visEndMs = clip.startMs + clip.durationMs + padAfterMs;
  const visDurationMs = visEndMs - visStartMs;

  const step = hasCameraShake(clip) ? 50 : STEP_MS;
  const times = new Set<number>([0, visDurationMs]);
  for (let ms = 0; ms <= visDurationMs; ms += step) times.add(ms);
  times.add(actualPadBefore);
  times.add(actualPadBefore + clip.durationMs);
  if (clip.animation.in.kind !== "none") times.add(Math.min(visDurationMs, actualPadBefore + clip.animation.in.durationMs));
  if (clip.animation.out.kind !== "none") times.add(Math.max(0, actualPadBefore + clip.durationMs - clip.animation.out.durationMs));
  for (const kf of clip.keyframes) times.add(actualPadBefore + kf.timeMs);
  if (transitions?.in) times.add(Math.min(visDurationMs, actualPadBefore + transitions.in.halfMs));
  if (transitions?.out) times.add(Math.max(0, actualPadBefore + clip.durationMs - transitions.out.halfMs));

  const sortedMs = [...times].filter((ms) => ms >= 0 && ms <= visDurationMs).sort((a, b) => a - b);
  const scalePts: SamplePoint[] = [];
  const rotPts: SamplePoint[] = [];
  const cxPts: SamplePoint[] = [];
  const cyPts: SamplePoint[] = [];
  let maxScale = 0.05;
  let rotationActive = false;

  for (const localMs of sortedMs) {
    const elapsedMs = localMs - actualPadBefore;
    const pose = evaluateClipMotion(clip, elapsedMs, transitions);
    const shake = evaluateShakeOffset(clip.effects, Math.max(0, elapsedMs));
    const tSec = localMs / 1000;
    scalePts.push({ tSec, value: pose.scale });
    const rad = (pose.rotation + shake.rotation) * Math.PI / 180;
    rotPts.push({ tSec, value: rad });
    cxPts.push({ tSec, value: frameWidth * (0.5 + pose.x + shake.dx) });
    cyPts.push({ tSec, value: frameHeight * (0.5 + pose.y + shake.dy) });
    if (pose.scale > maxScale) maxScale = pose.scale;
    if (Math.abs(rad) > 0.0005) rotationActive = true;
  }

  const baseScale = scalePts[0]?.value ?? clip.scale;
  const scaleVaries = scalePts.some((pt) => Math.abs(pt.value - baseScale) > 0.001);
  const visStartSec = (visStartMs / 1000).toFixed(6);
  const overlayTime = `(t-${visStartSec})`;

  return {
    padBeforeMs: actualPadBefore,
    padAfterMs,
    visStartMs,
    visEndMs,
    visDurationMs,
    scaleExpr: compilePiecewiseExpr(scalePts, "t", 0.002),
    scaleVaries,
    maxScale,
    rotationExpr: compilePiecewiseExpr(rotPts, "t", 0.0015),
    rotationActive,
    centerXExpr: compilePiecewiseExpr(cxPts, overlayTime, 0.5),
    centerYExpr: compilePiecewiseExpr(cyPts, overlayTime, 0.5),
    alphaAtFrame: (localMs: number) => evaluateClipMotion(clip, localMs - actualPadBefore, transitions).opacity,
  };
}

/**
 * Compiles piecewise audio gain expression (combining track gain, gain keyframes, and fade curves).
 */
export function compileGainExpr(clip: Clip, trackGain: number): string {
  const times = new Set<number>([0, clip.durationMs]);
  for (let ms = 0; ms <= clip.durationMs; ms += STEP_MS) times.add(ms);
  if (clip.fadeInMs > 0) times.add(clip.fadeInMs);
  if (clip.fadeOutMs > 0) times.add(Math.max(0, clip.durationMs - clip.fadeOutMs));
  for (const kf of clip.keyframes) {
    if (kf.gain !== undefined) times.add(Math.max(0, Math.min(clip.durationMs, kf.timeMs)));
  }
  const pts: SamplePoint[] = [...times]
    .sort((a, b) => a - b)
    .map((ms) => ({
      tSec: ms / 1000,
      value: Math.max(0, trackGain * evaluateClipGain(clip, ms) * envelope(clip, ms)),
    }));
  return compilePiecewiseExpr(pts, "t", 0.002);
}

/**
 * Compiles a piecewise FFmpeg `setpts` expression mapping source PTS (in seconds)
 * to output presentation timestamp (in seconds) for active speed curves.
 */
export function compileSpeedCurvePtsExpr(clip: Clip): string | null {
  if (!hasActiveSpeedCurve(clip.speedCurve)) return null;
  const samples = 24;
  const pts: SamplePoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const outMs = (clip.durationMs * i) / samples;
    const srcMs = sourceOffsetFromSpeedCurve(outMs, clip.durationMs, clip.speedCurve, clip.speed);
    pts.push({ tSec: srcMs / 1000, value: outMs / 1000 });
  }
  const expr = compilePiecewiseExpr(pts, "((PTS-STARTPTS)*TB)", 0.002);
  return `(${expr})/TB`;
}

export function frameStepCount(durationMs: number, fps = FPS): number {
  return Math.max(1, Math.ceil(durationMs * fps / 1000));
}
