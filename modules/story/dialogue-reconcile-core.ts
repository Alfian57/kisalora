import type { CaptionWord } from "@/modules/timeline/auto-caption";

export type ScriptedDialogueLine = {
  id: string;
  speaker: string;
  text: string;
  startMs: number;
  endMs: number;
};

export type ReconciledLineDiff = {
  lineId: string;
  speaker: string;
  scripted: string;
  spoken: string;
  startMs: number;
  endMs: number;
  matched: boolean;
  similarity: number;
};

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Computes Jaccard/overlap word similarity between scripted and spoken text (0..1).
 */
export function wordSimilarity(a: string, b: string): number {
  const wa = normalizeWords(a);
  const wb = normalizeWords(b);
  if (wa.length === 0 && wb.length === 0) return 1;
  if (wa.length === 0 || wb.length === 0) return 0;
  const setB = new Set(wb);
  let matches = 0;
  for (const w of wa) {
    if (setB.has(w)) matches += 1;
  }
  return Number(((2 * matches) / (wa.length + wb.length)).toFixed(3));
}

/**
 * Maps transcribed spoken words onto existing scripted dialogue lines to detect wording drift
 * (e.g., when native-audio AI models ad-lib or paraphrase a spoken line) and compute exact timing.
 */
export function reconcileScriptedAgainstSpoken(
  lines: readonly ScriptedDialogueLine[],
  spokenText: string,
  spokenWords: readonly CaptionWord[],
  shotDurationMs: number,
): {
  changedLines: number;
  diffs: ReconciledLineDiff[];
} {
  const cleanTranscript = spokenText.trim();
  if (lines.length === 0 || !cleanTranscript) {
    return { changedLines: 0, diffs: [] };
  }

  const ordered = [...lines].sort((a, b) => a.startMs - b.startMs);
  const diffs: ReconciledLineDiff[] = [];

  if (ordered.length === 1) {
    const line = ordered[0]!;
    const sim = wordSimilarity(line.text, cleanTranscript);
    const startMs = spokenWords[0]?.startMs ?? line.startMs;
    const rawEnd = spokenWords[spokenWords.length - 1]?.endMs ?? line.endMs;
    const endMs = Math.min(shotDurationMs, Math.max(startMs + 300, rawEnd));
    const matched = sim >= 0.92;
    diffs.push({
      lineId: line.id,
      speaker: line.speaker,
      scripted: line.text,
      spoken: cleanTranscript,
      startMs,
      endMs,
      matched,
      similarity: sim,
    });
    return { changedLines: matched ? 0 : 1, diffs };
  }

  // Multi-line shot: align words by each scripted line's time window (or proportional split if no timestamps)
  const totalWords = spokenWords.length;
  let wordCursor = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const line = ordered[i]!;
    let segmentWords: CaptionWord[];
    if (totalWords > 0) {
      const inWindow = spokenWords.filter(
        (w) => w.startMs >= Math.max(0, line.startMs - 250) && w.startMs <= line.endMs + 250,
      );
      if (inWindow.length > 0) {
        segmentWords = inWindow;
      } else {
        const share = Math.max(1, Math.round(totalWords / ordered.length));
        segmentWords = spokenWords.slice(wordCursor, i === ordered.length - 1 ? totalWords : wordCursor + share);
        wordCursor += share;
      }
    } else {
      segmentWords = [];
    }

    const spokenSegment = segmentWords.length > 0
      ? segmentWords.map((w) => w.text).join(" ").trim()
      : line.text;
    const sim = wordSimilarity(line.text, spokenSegment);
    const startMs = segmentWords[0]?.startMs ?? line.startMs;
    const rawEnd = segmentWords[segmentWords.length - 1]?.endMs ?? line.endMs;
    const endMs = Math.min(shotDurationMs, Math.max(startMs + 300, rawEnd));
    const matched = sim >= 0.92;
    diffs.push({
      lineId: line.id,
      speaker: line.speaker,
      scripted: line.text,
      spoken: spokenSegment,
      startMs,
      endMs,
      matched,
      similarity: sim,
    });
  }

  return {
    changedLines: diffs.filter((d) => !d.matched).length,
    diffs,
  };
}
