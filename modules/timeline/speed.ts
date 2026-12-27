import { z } from "zod";

export const speedCurvePresets = [
  "none",
  "montage",
  "hero",
  "bullet",
  "jumpCut",
  "flashIn",
  "flashOut",
  "custom",
] as const;

export type SpeedCurvePreset = (typeof speedCurvePresets)[number];

export const speedPointSchema = z.strictObject({
  t: z.number().min(0).max(1),
  speed: z.number().min(0.2).max(6),
});

export type SpeedPoint = z.infer<typeof speedPointSchema>;

export const speedCurveSchema = z.strictObject({
  preset: z.enum(speedCurvePresets).default("none"),
  points: z.array(speedPointSchema).min(2).max(12).default([
    { t: 0, speed: 1 },
    { t: 1, speed: 1 },
  ]),
});

export type SpeedCurve = z.infer<typeof speedCurveSchema>;

export const SPEED_CURVE_PRESETS: Record<Exclude<SpeedCurvePreset, "custom">, readonly SpeedPoint[]> = {
  none: [{ t: 0, speed: 1 }, { t: 1, speed: 1 }],
  montage: [
    { t: 0, speed: 0.6 },
    { t: 0.22, speed: 2.6 },
    { t: 0.55, speed: 0.45 },
    { t: 0.82, speed: 2.2 },
    { t: 1, speed: 0.8 },
  ],
  hero: [
    { t: 0, speed: 1.8 },
    { t: 0.25, speed: 2.5 },
    { t: 0.48, speed: 0.35 },
    { t: 0.72, speed: 0.4 },
    { t: 1, speed: 2.2 },
  ],
  bullet: [
    { t: 0, speed: 2.4 },
    { t: 0.3, speed: 0.3 },
    { t: 0.7, speed: 0.3 },
    { t: 1, speed: 2.4 },
  ],
  jumpCut: [
    { t: 0, speed: 0.9 },
    { t: 0.35, speed: 3.2 },
    { t: 0.5, speed: 0.5 },
    { t: 0.75, speed: 3.0 },
    { t: 1, speed: 0.9 },
  ],
  flashIn: [
    { t: 0, speed: 3.5 },
    { t: 0.28, speed: 1.0 },
    { t: 1, speed: 1.0 },
  ],
  flashOut: [
    { t: 0, speed: 1.0 },
    { t: 0.72, speed: 1.0 },
    { t: 1, speed: 3.5 },
  ],
};

export function defaultSpeedCurve(): SpeedCurve {
  return {
    preset: "none",
    points: [
      { t: 0, speed: 1 },
      { t: 1, speed: 1 },
    ],
  };
}

export function speedCurveFromPreset(preset: Exclude<SpeedCurvePreset, "custom">): SpeedCurve {
  return {
    preset,
    points: SPEED_CURVE_PRESETS[preset].map((pt) => ({ ...pt })),
  };
}

function normalizedPoints(curve: SpeedCurve | undefined): SpeedPoint[] {
  const pts = (curve?.points ?? []).slice().sort((a, b) => a.t - b.t);
  if (pts.length < 2) return [{ t: 0, speed: 1 }, { t: 1, speed: 1 }];
  const out = [...pts];
  if (out[0].t > 0) out.unshift({ t: 0, speed: out[0].speed });
  if (out[out.length - 1].t < 1) out.push({ t: 1, speed: out[out.length - 1].speed });
  return out;
}

export function hasActiveSpeedCurve(curve: SpeedCurve | undefined): boolean {
  if (!curve || curve.preset === "none") return false;
  return curve.points.some((pt) => Math.abs(pt.speed - 1) > 0.01);
}

export function speedAtNormalized(curve: SpeedCurve | undefined, tInput: number): number {
  if (!hasActiveSpeedCurve(curve)) return 1;
  const t = Math.max(0, Math.min(1, tInput));
  const pts = normalizedPoints(curve);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (t <= b.t || i === pts.length - 2) {
      const span = Math.max(1e-6, b.t - a.t);
      const frac = Math.max(0, Math.min(1, (t - a.t) / span));
      return a.speed + (b.speed - a.speed) * frac;
    }
  }
  return 1;
}

/**
 * Exact integral of the piecewise-linear speed curve over [0, 1].
 * Average speed multiplier across the full clip duration.
 */
export function averageSpeedOfCurve(curve: SpeedCurve | undefined): number {
  if (!hasActiveSpeedCurve(curve)) return 1;
  const pts = normalizedPoints(curve);
  let area = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    area += 0.5 * (a.speed + b.speed) * (b.t - a.t);
  }
  return Math.max(0.2, area);
}

/**
 * Exact source-media time offset (in ms) corresponding to clip-local elapsedMs,
 * analytically integrating the piecewise-linear speed curve.
 */
export function sourceOffsetFromSpeedCurve(
  elapsedMs: number,
  durationMs: number,
  curve: SpeedCurve | undefined,
  baseSpeed = 1,
): number {
  if (durationMs <= 0 || elapsedMs <= 0) return 0;
  const clamped = Math.min(durationMs, Math.max(0, elapsedMs));
  if (!hasActiveSpeedCurve(curve)) {
    return clamped * baseSpeed;
  }
  const targetT = clamped / durationMs;
  const pts = normalizedPoints(curve);
  let integral = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (targetT <= a.t) break;
    const segEnd = Math.min(targetT, b.t);
    const dt = segEnd - a.t;
    if (dt <= 0) continue;
    const span = Math.max(1e-6, b.t - a.t);
    const endSpeed = a.speed + ((b.speed - a.speed) * dt) / span;
    integral += 0.5 * (a.speed + endSpeed) * dt;
    if (targetT <= b.t) break;
  }
  return integral * durationMs;
}

/** Restrict an output-time speed curve to a subrange, preserving its local velocity. */
export function sliceSpeedCurve(curve: SpeedCurve, duration: number, from: number, to: number): SpeedCurve {
  if (!hasActiveSpeedCurve(curve) || (from === 0 && to === duration)) return curve;
  const start = from / duration;
  const end = to / duration;
  const points = normalizedPoints(curve).filter((point) => point.t > start && point.t < end)
    .map((point) => ({ ...point, t: (point.t - start) / (end - start) }));
  const first = { t: 0, speed: speedAtNormalized(curve, start) };
  const last = { t: 1, speed: speedAtNormalized(curve, end) };
  // A curve can extrapolate constant endpoint speeds when the original omits endpoints.
  if (points.length < 11 || points[0]?.speed !== first.speed) points.unshift(first);
  if (points.length < 12 || points.at(-1)?.speed !== last.speed) points.push(last);
  return { preset: "custom", points };
}

export function speedCurveSamples(duration: number, curve: SpeedCurve, baseSpeed: number) {
  const sampleCount = Math.min(24, Math.max(1, Math.ceil(duration / 150)));
  return Array.from({ length: sampleCount + 1 }, (_, index) => {
    const outputMs = duration * index / sampleCount;
    return { outputMs, sourceMs: sourceOffsetFromSpeedCurve(outputMs, duration, curve, baseSpeed) };
  });
}

/** Extend a curve by holding its original endpoint velocity outside the previous range. */
export function extendSpeedCurve(curve: SpeedCurve, duration: number, beforeMs: number, afterMs: number): SpeedCurve {
  if (!hasActiveSpeedCurve(curve) || (!beforeMs && !afterMs)) return curve;
  const total = beforeMs + duration + afterMs;
  return {
    preset: "custom",
    points: curve.points.map((point) => ({ ...point, t: (beforeMs + point.t * duration) / total })),
  };
}
