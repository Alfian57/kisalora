import { z } from "zod";

export const voiceEffects = [
  "none",
  "deep",
  "chipmunk",
  "robot",
  "telephone",
  "megaphone",
  "radio",
  "echo",
  "cave",
] as const;

export type VoiceEffect = (typeof voiceEffects)[number];

export const fadeCurves = ["linear", "ease", "exp"] as const;
export type FadeCurve = (typeof fadeCurves)[number];

export const audioFxSchema = z.strictObject({
  pan: z.number().min(-1).max(1).default(0),
  pitchSemitones: z.number().min(-12).max(12).default(0),
  voiceEffect: z.enum(voiceEffects).default("none"),
  eqLow: z.number().min(-12).max(12).default(0),
  eqMid: z.number().min(-12).max(12).default(0),
  eqHigh: z.number().min(-12).max(12).default(0),
  denoise: z.boolean().default(false),
  normalize: z.boolean().default(false),
  fadeCurve: z.enum(fadeCurves).default("linear"),
});

export type AudioFx = z.infer<typeof audioFxSchema>;

export function defaultAudioFx(): AudioFx {
  return {
    pan: 0,
    pitchSemitones: 0,
    voiceEffect: "none",
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0,
    denoise: false,
    normalize: false,
    fadeCurve: "linear",
  };
}

export function hasActiveAudioFx(fx: AudioFx | undefined): boolean {
  if (!fx) return false;
  return (
    Math.abs(fx.pan) > 0.01
    || Math.abs(fx.pitchSemitones) > 0.01
    || fx.voiceEffect !== "none"
    || Math.abs(fx.eqLow) > 0.05
    || Math.abs(fx.eqMid) > 0.05
    || Math.abs(fx.eqHigh) > 0.05
    || fx.denoise
    || fx.normalize
  );
}

export function applyFadeCurve(tInput: number, curve: FadeCurve = "linear"): number {
  const t = Math.max(0, Math.min(1, tInput));
  if (curve === "ease") return t * t * (3 - 2 * t);
  if (curve === "exp") return t * t;
  return t;
}

/**
 * Pure PCM onset / energy-flux beat detector for Auto Beat Markers.
 * Returns beat timestamps in milliseconds relative to start of the PCM buffer.
 */
export function detectAudioBeats(
  samples: Float32Array,
  sampleRate: number,
  options?: { minIntervalMs?: number; sensitivity?: number; maxBeats?: number },
): number[] {
  if (!samples.length || sampleRate <= 0) return [];
  const minIntervalMs = options?.minIntervalMs ?? 320;
  const sensitivity = options?.sensitivity ?? 1.45;
  const maxBeats = options?.maxBeats ?? 120;

  const hopSize = Math.max(256, Math.round(sampleRate * 0.02)); // 20ms windows
  const frameCount = Math.floor(samples.length / hopSize);
  if (frameCount < 4) return [];

  const energies = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    const offset = frame * hopSize;
    for (let i = 0; i < hopSize; i += 1) {
      const s = samples[offset + i];
      sum += s * s;
    }
    energies[frame] = Math.sqrt(sum / hopSize);
  }

  const beats: number[] = [];
  const windowHalf = 10; // ~400ms local mean
  let lastBeatMs = -minIntervalMs;

  for (let i = 1; i < frameCount - 1; i += 1) {
    const start = Math.max(0, i - windowHalf);
    const end = Math.min(frameCount, i + windowHalf + 1);
    let localSum = 0;
    for (let j = start; j < end; j += 1) localSum += energies[j];
    const localAvg = localSum / (end - start);

    const energy = energies[i];
    const flux = energy - energies[i - 1];
    const isPeak = energy >= energies[i - 1] && energy >= energies[i + 1];
    const timeMs = Math.round(((i * hopSize) / sampleRate) * 1000);

    if (
      isPeak
      && energy > 0.02
      && flux > localAvg * 0.2
      && energy > localAvg * sensitivity
      && timeMs - lastBeatMs >= minIntervalMs
    ) {
      beats.push(timeMs);
      lastBeatMs = timeMs;
      if (beats.length >= maxBeats) break;
    }
  }

  return beats;
}
