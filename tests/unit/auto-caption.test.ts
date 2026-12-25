import { describe, expect, it } from "vitest";
import {
  buildCaptionClipsFromWords,
  calculateAutoCaptionCredits,
} from "@/modules/timeline/auto-caption";
import {
  captionClipsToSrt,
  cuesToCaptionClips,
  parseSubtitles,
} from "@/modules/timeline/srt";
import { createClip } from "@/modules/timeline/composition";

describe("AI Auto Caption helpers and SRT/VTT conversion", () => {
  it("computes credit cost at 5 credits per started minute", () => {
    expect(calculateAutoCaptionCredits(0)).toBe(5);
    expect(calculateAutoCaptionCredits(1000)).toBe(5);
    expect(calculateAutoCaptionCredits(60_000)).toBe(5);
    expect(calculateAutoCaptionCredits(60_001)).toBe(10);
    expect(calculateAutoCaptionCredits(180_000)).toBe(15);
    expect(calculateAutoCaptionCredits(185_000)).toBe(20);
  });

  it("groups word timestamps into timed C1 caption clips with word-level karaoke cues", () => {
    const words = [
      { text: "Welcome", startMs: 0, endMs: 400 },
      { text: "to", startMs: 420, endMs: 600 },
      { text: "the", startMs: 620, endMs: 800 },
      { text: "studio", startMs: 820, endMs: 1300 },
      { text: "today.", startMs: 1320, endMs: 1800 },
      { text: "Let's", startMs: 2600, endMs: 3000 },
      { text: "begin", startMs: 3050, endMs: 3500 },
    ];
    const clips = buildCaptionClipsFromWords(words, {
      offsetMs: 1000,
      maxWordsPerCue: 4,
      stylePreset: "karaoke",
    });

    expect(clips.length).toBeGreaterThanOrEqual(2);
    expect(clips[0].trackId).toBe("C1");
    expect(clips[0].startMs).toBe(1000);
    expect(clips[0].captionWords?.length).toBeGreaterThan(0);
    expect(clips[0].textStyle.textAnim).toBe("karaoke");
    for (let i = 1; i < clips.length; i++) {
      expect(clips[i].startMs).toBeGreaterThanOrEqual(clips[i - 1].startMs + clips[i - 1].durationMs);
    }
  });

  it("parses both SRT and WebVTT and exports valid SRT round-trip", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:01.000 --> 00:00:03.250",
      "First caption line",
      "",
      "00:00:04.000 --> 00:00:06.500",
      "Second caption line",
    ].join("\n");
    const cues = parseSubtitles(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ startMs: 1000, endMs: 3250, text: "First caption line" });

    const clips = cuesToCaptionClips(cues, "subtitle");
    expect(clips).toHaveLength(2);
    expect(clips[0].trackId).toBe("C1");

    const srt = captionClipsToSrt([
      ...clips,
      createClip("V1", 0, 5000, crypto.randomUUID()),
    ]);
    expect(srt).toContain("00:00:01,000 --> 00:00:03,250");
    expect(srt).toContain("Second caption line");
    expect(parseSubtitles(srt)).toHaveLength(2);
  });
});
