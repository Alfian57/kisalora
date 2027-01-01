import { z } from "zod";

export const videoEffectKinds = [
  "gaussianBlur",
  "vignette",
  "filmGrain",
  "chromaticGlitch",
  "cameraShake",
  "pixelate",
  "letterbox",
  "posterize",
  "tint",
  "deflicker",
  "slowPanSmooth",
  "deband",
] as const;

export type VideoEffectKind = (typeof videoEffectKinds)[number];

export const videoEffectSchema = z.strictObject({
  id: z.string().trim().min(1).max(40),
  kind: z.enum(videoEffectKinds),
  intensity: z.number().min(0).max(1).default(0.5),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  enabled: z.boolean().default(true),
});

export type VideoEffect = z.infer<typeof videoEffectSchema>;

export const VIDEO_EFFECT_CATALOG: ReadonlyArray<{
  kind: VideoEffectKind;
  defaultIntensity: number;
  defaultColor?: string;
}> = [
  { kind: "gaussianBlur", defaultIntensity: 0.4 },
  { kind: "vignette", defaultIntensity: 0.55 },
  { kind: "filmGrain", defaultIntensity: 0.35 },
  { kind: "chromaticGlitch", defaultIntensity: 0.45 },
  { kind: "cameraShake", defaultIntensity: 0.4 },
  { kind: "pixelate", defaultIntensity: 0.4 },
  { kind: "letterbox", defaultIntensity: 0.5 },
  { kind: "posterize", defaultIntensity: 0.45 },
  { kind: "tint", defaultIntensity: 0.35, defaultColor: "#d6b56e" },
  { kind: "deflicker", defaultIntensity: 0.5 },
  { kind: "slowPanSmooth", defaultIntensity: 0.6 },
  { kind: "deband", defaultIntensity: 0.5 },
];

export function hasActiveEffects(effects: readonly VideoEffect[] | undefined): boolean {
  return Boolean(effects?.some((fx) => fx.enabled && fx.intensity > 0));
}

/**
 * Deterministic handheld / kinetic shake offset shared by Canvas2D preview and FFmpeg expressions.
 * Returns normalized frame offsets (dx, dy in fraction of frame) and rotation delta in degrees.
 */
export function evaluateShakeOffset(
  effects: readonly VideoEffect[] | undefined,
  elapsedMs: number,
): { dx: number; dy: number; rotation: number } {
  if (!effects?.length) return { dx: 0, dy: 0, rotation: 0 };
  const shake = effects.find((fx) => fx.enabled && fx.kind === "cameraShake" && fx.intensity > 0);
  if (!shake) return { dx: 0, dy: 0, rotation: 0 };
  const t = elapsedMs / 1000;
  const amp = shake.intensity * 0.022;
  const dx = (Math.sin(t * 23.7) * 0.65 + Math.cos(t * 41.3) * 0.35) * amp;
  const dy = (Math.cos(t * 19.1) * 0.65 + Math.sin(t * 37.9) * 0.35) * amp;
  const rotation = Math.sin(t * 17.3) * shake.intensity * 2.4;
  return { dx, dy, rotation };
}
