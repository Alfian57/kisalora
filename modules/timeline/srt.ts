import type { Clip } from "./composition";
import { createClip } from "./composition";
import { getTextPresetStyle, type TextPreset } from "./text";

export type SrtCue = {
  startMs: number;
  endMs: number;
  text: string;
};

function parseTimestamp(raw: string): number | null {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const secParts = parts[parts.length - 1].split(".");
  const seconds = Number(secParts[0]);
  const millis = Number((secParts[1] ?? "0").padEnd(3, "0").slice(0, 3));
  const minutes = Number(parts[parts.length - 2]);
  const hours = parts.length === 3 ? Number(parts[0]) : 0;
  if ([hours, minutes, seconds, millis].some((n) => !Number.isFinite(n) || n < 0)) return null;
  return Math.round((((hours * 60) + minutes) * 60 + seconds) * 1000 + millis);
}

function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

/**
 * Parses both SubRip (.srt) and WebVTT (.vtt) files into clean normalized cues.
 */
export function parseSubtitles(input: string): SrtCue[] {
  const normalized = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const rawBlock of blocks) {
    const lines = rawBlock.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith("WEBVTT") || lines[0].startsWith("NOTE")) continue;

    const arrowIdx = lines.findIndex((line) => line.includes("-->"));
    if (arrowIdx < 0) continue;
    const timingLine = lines[arrowIdx];
    const [rawStart, rawEndPart] = timingLine.split("-->");
    if (!rawStart || !rawEndPart) continue;
    const rawEnd = rawEndPart.trim().split(/\s+/)[0] ?? "";
    const startMs = parseTimestamp(rawStart);
    const endMs = parseTimestamp(rawEnd);
    if (startMs === null || endMs === null || endMs <= startMs) continue;

    const text = lines
      .slice(arrowIdx + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\0/g, "")
      .trim()
      .slice(0, 1900);
    if (!text) continue;

    cues.push({ startMs, endMs, text });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

export function formatSrt(cues: readonly SrtCue[]): string {
  return cues
    .slice()
    .sort((a, b) => a.startMs - b.startMs)
    .map((cue, index) => `${index + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${cue.text.trim()}`)
    .join("\n\n");
}

export function captionClipsToSrt(clips: readonly Clip[]): string {
  const cues: SrtCue[] = clips
    .filter((clip) => clip.trackId === "C1" && clip.text.trim().length > 0 && !clip.disabled)
    .sort((a, b) => a.startMs - b.startMs)
    .map((clip) => ({
      startMs: clip.startMs,
      endMs: clip.startMs + clip.durationMs,
      text: clip.text,
    }));
  return formatSrt(cues);
}

export function cuesToCaptionClips(
  cues: readonly SrtCue[],
  preset: TextPreset = "subtitle",
): Clip[] {
  const presetStyle = getTextPresetStyle(preset);
  const result: Clip[] = [];
  let cursor = 0;
  for (const cue of [...cues].sort((a, b) => a.startMs - b.startMs)) {
    const startMs = Math.max(cursor, cue.startMs);
    const endMs = Math.max(startMs + 250, cue.endMs);
    const durationMs = endMs - startMs;
    const clip = createClip("C1", startMs, durationMs, null, cue.text);
    clip.textStyle = { ...presetStyle };
    result.push(clip);
    cursor = startMs + durationMs;
  }
  return result;
}
