import { describe, expect, it } from "vitest";
import {
  assembleStoryboard,
  sceneRange,
  shotMedia,
  type EditorScene,
  type Media,
} from "@/modules/timeline/assembly";
import {
  createClip,
  emptyComposition,
  MAX_DURATION_MS,
  sourceSpanMs,
  type Source,
} from "@/modules/timeline/composition";
import {
  duplicateMany,
  endMs,
  insert,
  pasteClips,
  split,
} from "@/modules/timeline/editing";
import {
  evaluateClipMotion,
  sliceMotion,
  type Keyframe,
} from "@/modules/timeline/motion";
import {
  cssFontFamily,
  defaultTextStyle,
  serverFontPath,
  TEXT_PRESETS,
  textLayout,
  textStyleSchema,
} from "@/modules/timeline/text";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("timeline assembly, text, and editing regressions", () => {
  const videoId = UUID_1;
  const stillId = UUID_2;
  const audioId = UUID_3;

  it("computes sceneRange and requires shot approval in shotMedia", () => {
    const media = new Map<string, Media>([
      [videoId, { id: videoId, type: "video", name: "v1", mock: true, durationMs: 3000 }],
      [stillId, { id: stillId, type: "image", name: "s1", mock: true, durationMs: null }],
    ]);
    const scene: EditorScene = {
      id: "sc-1",
      title: "Opening",
      shots: [{ id: "sh-1", title: "Shot 1", durationMs: 3000, approved: false, videoId, pictureId: stillId, dialogue: [] }],
    };

    expect(shotMedia(scene.shots[0], media)).toBeUndefined();
    expect(shotMedia({ ...scene.shots[0], approved: true }, media)?.id).toBe(videoId);

    const comp = emptyComposition();
    expect(sceneRange(scene, comp)).toBeNull();
    comp.clips.push(
      { ...createClip("V1", 1000, 2000, stillId), shotId: "sh-1" },
      { ...createClip("V1", 3000, 1500, stillId), shotId: "sh-1" },
    );
    expect(sceneRange(scene, comp)).toEqual({ startMs: 1000, endMs: 4500 });
  });

  it("assembles storyboard video, fallback still, audio tracks, and overlapping captions", () => {
    const media = new Map<string, Media>([
      [videoId, { id: videoId, type: "video", name: "v1", mock: true, durationMs: 2000 }],
      [stillId, { id: stillId, type: "image", name: "s1", mock: true, durationMs: null }],
      [audioId, { id: audioId, type: "audio", name: "a1", mock: true, durationMs: 1500 }],
    ]);
    const scenes: EditorScene[] = [
      {
        id: "sc-1",
        title: "One",
        shots: [
          { id: "sh-unapproved", title: "Skip me", durationMs: 1000, approved: false, pictureId: stillId, dialogue: [] },
          {
            id: "sh-1",
            title: "Hero",
            durationMs: 4000,
            approved: true,
            videoId,
            pictureId: stillId,
            dialogue: [
              { text: "First", audioId, startMs: 0, endMs: 2000 },
              { text: "Second", audioId, startMs: 1000, endMs: 3000 },
            ],
          },
        ],
      },
    ];

    const { result, skippedShots, skippedAudio, missingMs } = assembleStoryboard(scenes, media);
    expect(skippedShots).toBe(1);
    expect(skippedAudio).toBe(0);
    expect(missingMs).toBe(1500);
    expect(result.plannedEndMs).toBe(4000);
    expect(result.clips.filter((c) => c.trackId === "V1")).toHaveLength(2);
    expect(result.clips.filter((c) => c.trackId.startsWith("A")).map((c) => c.trackId)).toEqual(["A1", "A2"]);
    expect(result.clips.filter((c) => c.trackId === "C1").map((c) => c.text)).toEqual([
      "First",
      "First\nSecond",
      "Second",
    ]);
  });

  it("validates text styles, presets, font mappings, and wraps long layout text", () => {
    expect(defaultTextStyle().preset).toBe("none");
    expect(textStyleSchema.safeParse({ color: "red" }).success).toBe(false);
    expect(textStyleSchema.safeParse({ size: 0.9 }).success).toBe(false);
    expect(TEXT_PRESETS.map((p) => p.id)).toContain("lowerThird");

    expect(cssFontFamily("mono")).toContain("Mono");
    expect(cssFontFamily("condensed")).toContain("Condensed");
    expect(serverFontPath("serif", true)).toContain("DejaVuSerif-Bold.ttf");
    expect(serverFontPath("sans", false)).toContain("DejaVuSans.ttf");

    const layout = textLayout("A very long caption line that must wrap cleanly across multiple lines", defaultTextStyle(), 320, 180, "caption");
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.blockWidth).toBeLessThanOrEqual(Math.round(320 * 0.92));
  });

  it("D-15 regression: assembleStoryboard must not emit clips with durationMs <= 0", () => {
    const media = new Map<string, Media>([
      [videoId, { id: videoId, type: "video", name: "zero-vid", mock: true, durationMs: 0 }],
      [stillId, { id: stillId, type: "image", name: "still", mock: true, durationMs: null }],
      [audioId, { id: audioId, type: "audio", name: "voice", mock: true, durationMs: 1000 }],
    ]);
    const scenes: EditorScene[] = [
      {
        id: "sc-1",
        title: "Zero edge",
        shots: [
          {
            id: "sh-zero-vid",
            title: "Zero video",
            durationMs: 1000,
            approved: true,
            videoId,
            pictureId: stillId,
            dialogue: [{ text: "Bad cue", audioId, startMs: 500, endMs: 500 }],
          },
          { id: "sh-zero-shot", title: "Zero shot", durationMs: 0, approved: true, pictureId: stillId, dialogue: [] },
        ],
      },
    ];

    const { result } = assembleStoryboard(scenes, media);
    expect(result.clips.filter((c) => c.durationMs <= 0)).toEqual([]);
  });

  it("D-13 regression: split() at non-integer speed keeps sourceMs + sourceSpanMs <= asset.durationMs", () => {
    const asset: Source = { id: videoId, type: "video", durationMs: 1500 };
    const clip = { ...createClip("V1", 0, 1000, asset.id), speed: 1.5, sourceMs: 0 };
    const comp = { ...emptyComposition(), clips: [clip] };

    const after = split(comp, clip, 333);
    expect(after.clips).toHaveLength(2);
    for (const part of after.clips) {
      expect(part.sourceMs + sourceSpanMs(part)).toBeLessThanOrEqual(asset.durationMs!);
    }
  });

  it("D-14 regression: insert() enforces endMs <= MAX_DURATION_MS and guards NaN", () => {
    const tail = createClip("V1", MAX_DURATION_MS - 1000, 1000, stillId);
    const comp = { ...emptyComposition(), clips: [tail] };

    const inserted = insert(comp, createClip("V1", MAX_DURATION_MS - 1000, 2000, stillId));
    expect(inserted.clips.every((c) => Number.isFinite(c.startMs) && endMs(c) <= MAX_DURATION_MS)).toBe(true);

    const insertedNaN = insert(emptyComposition(), createClip("V1", Number.NaN, 1000, stillId));
    expect(insertedNaN.clips.every((c) => Number.isFinite(c.startMs) && endMs(c) <= MAX_DURATION_MS)).toBe(true);
  });

  it("D-14 regression: duplicateMany() enforces endMs <= MAX_DURATION_MS when shifting existing clips", () => {
    const first = createClip("V1", MAX_DURATION_MS - 2500, 1000, stillId);
    const tail = createClip("V1", MAX_DURATION_MS - 1000, 1000, stillId);

    const dup = duplicateMany({ ...emptyComposition(), clips: [first, tail] }, new Set([first.id]));
    expect(dup.data.clips.every((c) => Number.isFinite(c.startMs) && endMs(c) <= MAX_DURATION_MS)).toBe(true);
  });

  it("D-14 regression: pasteClips() enforces endMs <= MAX_DURATION_MS and guards NaN", () => {
    const tail = createClip("V1", MAX_DURATION_MS - 1000, 1000, stillId);
    const comp = { ...emptyComposition(), clips: [tail] };

    const pastedNearEnd = pasteClips(comp, [createClip("V1", 0, 1000, stillId)], MAX_DURATION_MS - 1500);
    expect(pastedNearEnd.data.clips.every((c) => Number.isFinite(c.startMs) && endMs(c) <= MAX_DURATION_MS)).toBe(true);

    const pastedNaN = pasteClips(emptyComposition(), [createClip("V1", 0, 1000, stillId)], Number.NaN);
    expect(pastedNaN.created).toHaveLength(0);
    expect(pastedNaN.data.clips.every((c) => Number.isFinite(c.startMs))).toBe(true);
  });

  it("D-16 regression: sliceMotion at 64-keyframe cap with fromMs > 0 preserves end pose at toMs", () => {
    const keyframes: Keyframe[] = Array.from({ length: 64 }, (_, i) => ({
      id: crypto.randomUUID(),
      timeMs: 1001 + i * 100,
      easing: "linear" as const,
      x: Number(((i / 63) * 1.5 - 0.5).toFixed(4)),
    }));
    const clip = { ...createClip("V1", 0, 10_000, stillId), keyframes };
    const fromMs = 1000;
    const toMs = 9000;
    const expectedEndPose = evaluateClipMotion(clip, toMs);

    const sliced = sliceMotion(clip, fromMs, toMs);
    const slicedClip = { ...clip, durationMs: toMs - fromMs, ...sliced };
    const actualEndPose = evaluateClipMotion(slicedClip, toMs - fromMs);

    expect(sliced.keyframes.length).toBeLessThanOrEqual(64);
    expect(actualEndPose.x).toBeCloseTo(expectedEndPose.x, 4);
  });
});
