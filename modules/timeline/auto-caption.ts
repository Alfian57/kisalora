import { createClip, type Clip } from "./composition";
import { captionWordSchema, getTextPresetStyle, type CaptionWord, type TextPreset, type TextStyle } from "./text";

export { captionWordSchema, type CaptionWord };

export const AUTO_CAPTION_CREDITS_PER_MINUTE = 5;
export const AUTO_CAPTION_MAX_DURATION_MS = 300_000; // 5 minutes max per run

export function calculateAutoCaptionCredits(durationMs: number): number {
  const safeMs = Math.max(1, Math.round(durationMs));
  const minutes = Math.ceil(safeMs / 60_000);
  return Math.max(AUTO_CAPTION_CREDITS_PER_MINUTE, minutes * AUTO_CAPTION_CREDITS_PER_MINUTE);
}

const PUNCTUATION_END = /[.!?,;:]$/;

/**
 * Groups word-level speech timestamps into crisp, non-overlapping CapCut-style C1 caption clips
 * with relative per-word timing preserved in `clip.captionWords` for Karaoke & Word-Pop parity.
 */
export function buildCaptionClipsFromWords(
  words: readonly CaptionWord[],
  options: {
    offsetMs?: number;
    maxWordsPerCue?: number;
    maxCueDurationMs?: number;
    stylePreset?: TextPreset;
    textStyleOverride?: Partial<TextStyle>;
    maxEndMs?: number;
  } = {},
): Clip[] {
  if (!words.length) return [];

  const offsetMs = Math.max(0, Math.round(options.offsetMs ?? 0));
  const maxWordsPerCue = Math.min(14, Math.max(2, Math.round(options.maxWordsPerCue ?? 6)));
  const maxCueDurationMs = Math.min(8_000, Math.max(1_000, Math.round(options.maxCueDurationMs ?? 4_200)));
  const preset = options.stylePreset ?? "karaoke";
  const style: TextStyle = {
    ...getTextPresetStyle(preset),
    ...(options.textStyleOverride ?? {}),
  };

  const sorted = words
    .map((word) => ({
      text: word.text.trim().slice(0, 80),
      startMs: Math.max(0, Math.round(word.startMs)) + offsetMs,
      endMs: Math.max(1, Math.round(word.endMs)) + offsetMs,
    }))
    .filter((word) => word.text.length > 0 && word.endMs > word.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  if (!sorted.length) return [];

  const groups: CaptionWord[][] = [];
  let bucket: CaptionWord[] = [];

  for (const word of sorted) {
    if (bucket.length === 0) {
      bucket.push(word);
      continue;
    }
    const prev = bucket[bucket.length - 1];
    const first = bucket[0];
    const gap = word.startMs - prev.endMs;
    const projectedSpan = word.endMs - first.startMs;

    const shouldBreak =
      bucket.length >= maxWordsPerCue
      || gap > 450
      || projectedSpan > maxCueDurationMs
      || PUNCTUATION_END.test(prev.text);

    if (shouldBreak) {
      groups.push(bucket);
      bucket = [word];
    } else {
      bucket.push(word);
    }
  }
  if (bucket.length > 0) groups.push(bucket);

  const clips: Clip[] = [];
  let cursor = 0;

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const nextGroup = groups[i + 1];
    const rawStart = Math.max(cursor, group[0].startMs);
    let rawEnd = Math.max(rawStart + 300, group[group.length - 1].endMs);
    if (nextGroup && nextGroup[0].startMs > rawStart) {
      rawEnd = Math.min(rawEnd, Math.max(rawStart + 150, nextGroup[0].startMs));
    }
    if (options.maxEndMs !== undefined) {
      rawEnd = Math.min(rawEnd, options.maxEndMs);
    }
    const durationMs = rawEnd - rawStart;
    if (durationMs < 100) continue;

    const text = group.map((w) => w.text).join(" ").trim();
    if (!text) continue;

    const clip = createClip("C1", rawStart, durationMs, null, text);
    clip.textStyle = { ...style };
    clip.captionWords = group.map((w) => {
      const relStart = Math.max(0, Math.min(durationMs - 1, w.startMs - rawStart));
      const relEnd = Math.max(relStart + 1, Math.min(durationMs, w.endMs - rawStart));
      return { text: w.text, startMs: relStart, endMs: relEnd };
    });

    clips.push(clip);
    cursor = rawStart + durationMs;
  }

  return clips;
}
