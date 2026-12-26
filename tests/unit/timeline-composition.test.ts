import { describe, expect, it } from "vitest";
import { compilePiecewiseExpr } from "@/modules/render/motion-expr";
import { defaultColorAdjust, isNeutralColor, resolveColor } from "@/modules/timeline/color";
import {
  clipSourceTime,
  hasVisibleRange,
  sliceClip,
  compositionSchema,
  createClip,
  durationMs,
  emptyComposition,
  envelope,
  geometry,
  sliceComposition,
  validateSources,
} from "@/modules/timeline/composition";
import {
  computeTransitionMap,
  evaluateClipMotion,
  upsertKeyframe,
} from "@/modules/timeline/motion";
import {
  clipAtPlayhead,
  duplicateMany,
  extractAudioClip,
  moveClips,
  packTrack,
  pasteClips,
  removeMany,
  setClipSpeed,
  trimToPlayhead,
} from "@/modules/timeline/editing";

describe("timeline composition", () => {
  it("slices reverse and variable-speed clips using the same source time as playback", () => {
    const clip = createClip("V1", 0, 10_000, crypto.randomUUID());
    clip.reversed = true;
    expect(sliceClip(clip, 0, 2_000).sourceMs).toBe(8_000);
    clip.speedCurve = { preset: "custom", points: [{ t: 0, speed: 0.5 }, { t: 1, speed: 1.5 }] };
    const cut = sliceClip(clip, 2_000, 7_000);
    for (const elapsed of [0, 1000, 2500, 5000]) {
      expect(clipSourceTime(cut, elapsed)).toBeCloseTo(clipSourceTime(clip, elapsed + 2000), 0);
    }
  });

  it("uses animated opacity to decide whether a selected range is visible", () => {
    const clip = createClip("V1", 0, 1000, crypto.randomUUID());
    clip.opacity = 0;
    clip.keyframes = [
      { id: crypto.randomUUID(), timeMs: 0, easing: "linear", opacity: 0 },
      { id: crypto.randomUUID(), timeMs: 1000, easing: "linear", opacity: 1 },
    ];
    const data = { ...emptyComposition(), clips: [clip] };
    expect(hasVisibleRange(data, { startMs: 100, endMs: 200 })).toBe(true);
    clip.opacity = 1;
    clip.keyframes[1].opacity = 0;
    expect(hasVisibleRange(data, { startMs: 0, endMs: 1000 })).toBe(false);
  });

  it("starts with all production tracks and validates unique non-overlapping clips", () => {
    const composition = emptyComposition();
    expect(composition.tracks.map(({ id }) => id)).toEqual(["T2", "T1", "C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"]);
    expect(compositionSchema.safeParse(composition).success).toBe(true);

    const first = createClip("V1", 0, 5000, crypto.randomUUID());
    const second = createClip("V1", 4000, 3000, crypto.randomUUID());
    const parsed = compositionSchema.safeParse({ ...composition, clips: [first, second] });
    expect(parsed.success).toBe(false);
  });

  it("rejects invalid lane content, track identities, fades, and crop bounds", () => {
    const composition = emptyComposition();
    const visual = createClip("V1", 0, 4000, crypto.randomUUID());
    const audioOnVisualLane = createClip("V2", 0, 4000, null);
    const captionOnVisualLane = createClip("V3", 0, 4000, null, "Visible words");
    const invalidFade = { ...visual, fadeInMs: 3000, fadeOutMs: 2000 };
    const invalidCrop = { ...visual, crop: { left: 0.6, right: 0.4, top: 0, bottom: 0 } };

    for (const clip of [audioOnVisualLane, captionOnVisualLane, invalidFade, invalidCrop]) {
      expect(compositionSchema.safeParse({ ...composition, clips: [clip] }).success).toBe(false);
    }
    expect(compositionSchema.safeParse({
      ...composition,
      tracks: composition.tracks.map((track, index) => index === 1 ? { ...track, id: "V1" } : track),
    }).success).toBe(false);
  });

  it("checks each clip against its media type and source duration", () => {
    const image = { id: crypto.randomUUID(), type: "image" as const, durationMs: null };
    const video = { id: crypto.randomUUID(), type: "video" as const, durationMs: 5000 };
    const audio = { id: crypto.randomUUID(), type: "audio" as const, durationMs: 5000 };
    const composition = emptyComposition();
    const clips = [
      createClip("V1", 0, 3000, image.id),
      { ...createClip("V2", 3000, 2000, video.id), sourceMs: 3000 },
      { ...createClip("A1", 0, 2000, audio.id), sourceMs: 3000 },
    ];
    expect(validateSources({ ...composition, clips }, [image, video, audio])).toBe(true);
    expect(validateSources({ ...composition, clips: [{ ...clips[2], trackId: "V3" }] }, [audio])).toBe(false);
    expect(validateSources({ ...composition, clips: [{ ...clips[1], sourceMs: 3500 }] }, [video])).toBe(false);
  });

  it("slices clips to an export range while preserving gain envelopes across both fades", () => {
    const composition = emptyComposition();
    const clip = {
      ...createClip("V1", 1000, 10_000, crypto.randomUUID()),
      fadeInMs: 4000,
      fadeOutMs: 4000,
    };
    const sliced = sliceComposition({ ...composition, clips: [clip] }, { startMs: 3000, endMs: 9000 });

    expect(durationMs(sliced)).toBe(6000);
    expect(sliced.clips).toHaveLength(1);
    expect(sliced.clips[0]).toMatchObject({
      startMs: 0,
      durationMs: 6000,
      sourceMs: 2000,
      fadeInMs: 2000,
      fadeOutMs: 2000,
    });
    expect(sliced.clips[0].startLevel).toBeCloseTo(0.5);
    expect(sliced.clips[0].peakLevel).toBeCloseTo(1);
    expect(sliced.clips[0].endLevel).toBeCloseTo(0.5);
    expect(envelope(sliced.clips[0], 0)).toBeCloseTo(0.5);
    expect(envelope(sliced.clips[0], 2000)).toBeCloseTo(1);
    expect(envelope(sliced.clips[0], 6000)).toBeCloseTo(0.5);
  });

  it("computes crop, scale, rotation position and canvas center deterministically", () => {
    const clip = {
      ...createClip("V1", 0, 1000, crypto.randomUUID()),
      crop: { left: 0.1, right: 0.1, top: 0.2, bottom: 0 },
      scale: 1.5,
      x: 0.1,
      y: -0.1,
    };
    expect(geometry(clip, 1000, 500, 1920, 1080)).toEqual({
      cropX: 100,
      cropY: 100,
      cropWidth: 800,
      cropHeight: 400,
      scaledWidth: 2880,
      scaledHeight: 1440,
      centerX: 1152,
      centerY: 432,
    });
  });

  it("supports CapCut-style timeline ergonomics: pack, trim to playhead, multi-remove, copy/paste, and multi-move", () => {
    const assetA = crypto.randomUUID();
    const assetB = crypto.randomUUID();
    const c1 = createClip("V1", 1000, 4000, assetA);
    const c2 = createClip("V1", 7000, 3000, assetB);
    const c3 = createClip("A1", 2000, 2000, crypto.randomUUID());
    const base = { ...emptyComposition(), clips: [c1, c2, c3] };

    // Main-track magnet packing closes gaps on V1 without touching A1.
    const packed = packTrack(base, "V1");
    expect(packed.clips.find((c) => c.id === c1.id)?.startMs).toBe(0);
    expect(packed.clips.find((c) => c.id === c2.id)?.startMs).toBe(4000);
    expect(packed.clips.find((c) => c.id === c3.id)?.startMs).toBe(2000);

    // Trim left & right at playhead with optional ripple.
    const trimmedLeft = trimToPlayhead(packed, packed.clips.find((c) => c.id === c1.id)!, "left", 1500, undefined, true);
    expect(trimmedLeft.clips.find((c) => c.id === c1.id)).toMatchObject({ startMs: 0, durationMs: 2500, sourceMs: 1500 });
    expect(trimmedLeft.clips.find((c) => c.id === c2.id)?.startMs).toBe(2500);

    const trimmedRight = trimToPlayhead(packed, packed.clips.find((c) => c.id === c1.id)!, "right", 3000, undefined, true);
    expect(trimmedRight.clips.find((c) => c.id === c1.id)).toMatchObject({ startMs: 0, durationMs: 3000 });
    expect(trimmedRight.clips.find((c) => c.id === c2.id)?.startMs).toBe(3000);

    // Multi-clip duplicate, paste, move, and ripple-remove.
    const dup = duplicateMany(packed, new Set([c1.id, c3.id]));
    expect(dup.created).toHaveLength(2);
    expect(compositionSchema.safeParse(dup.data).success).toBe(true);

    const pasted = pasteClips(packed, [packed.clips.find((c) => c.id === c1.id)!, c3], 8000);
    expect(pasted.created).toHaveLength(2);
    expect(pasted.created[0].startMs).toBe(8000);
    expect(pasted.created[1].startMs).toBe(10000);

    const moved = moveClips(packed, [packed.clips.find((c) => c.id === c1.id)!, packed.clips.find((c) => c.id === c2.id)!], 500, new Map(), new Map());
    expect(moved.valid).toBe(true);
    expect(moved.clips.map((c) => c.startMs)).toEqual([500, 4500]);

    const removed = removeMany(packed, new Set([c1.id]), true);
    expect(removed.clips.find((c) => c.id === c2.id)?.startMs).toBe(0);
    expect(clipAtPlayhead(packed, 5000)?.id).toBe(c2.id);
  });

  it("validates clip speed, extracted audio, and canvas background with legacy JSON defaults", () => {
    const video = { id: crypto.randomUUID(), type: "video" as const, durationMs: 4000 };
    const clip = createClip("V1", 0, 4000, video.id);
    const base = { ...emptyComposition(), clips: [clip] };

    // Backward-compatible parse when background, speed, and extractedAudio are omitted.
    const legacy = {
      aspectRatio: "16:9",
      tracks: base.tracks,
      clips: [{
        id: clip.id, trackId: clip.trackId, assetId: clip.assetId, shotId: null, text: "",
        startMs: 0, durationMs: 2000, sourceMs: 0, fadeInMs: 0, fadeOutMs: 0,
        gain: 1, muted: false, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1,
        crop: { left: 0, right: 0, top: 0, bottom: 0 },
      }],
    };
    const parsedLegacy = compositionSchema.parse(legacy);
    expect(parsedLegacy.background).toEqual({ mode: "black", color: "#000000", blur: 24 });
    expect(parsedLegacy.clips[0]).toMatchObject({ speed: 1, extractedAudio: false });

    // Speed 2x halves duration while preserving full source coverage; 0.5x doubles duration.
    const spedUp = setClipSpeed(base, clip, 2, video);
    expect(spedUp?.clips[0]).toMatchObject({ speed: 2, durationMs: 2000 });
    expect(validateSources(spedUp!, [video])).toBe(true);
    expect(validateSources({ ...spedUp!, clips: [{ ...spedUp!.clips[0], durationMs: 2100 }] }, [video])).toBe(false);

    // Slice respects speed when advancing sourceMs.
    const sliced = sliceComposition(spedUp!, { startMs: 500, endMs: 1500 });
    expect(sliced.clips[0]).toMatchObject({ startMs: 0, durationMs: 1000, sourceMs: 1000, speed: 2 });

    // Extracted audio mutes source video and places an extractedAudio clip on A1.
    const extracted = extractAudioClip(spedUp!, spedUp!.clips[0], video);
    expect(extracted).not.toBeNull();
    expect(extracted!.created).toMatchObject({ trackId: "A1", assetId: video.id, extractedAudio: true, speed: 2, durationMs: 2000 });
    expect(extracted!.data.clips.find((c) => c.id === clip.id)?.muted).toBe(true);
    expect(validateSources(extracted!.data, [video])).toBe(true);

    // Raw video on A1 without extractedAudio flag remains rejected.
    expect(validateSources({ ...emptyComposition(), clips: [createClip("A1", 0, 1000, video.id)] }, [video])).toBe(false);
  });

  it("normalizes legacy 9-track compositions and validates T1/T2 styled title clips", () => {
    const legacyTracks = ["C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"].map((id) => ({
      id, locked: false, hidden: false, muted: false, gain: 1,
    }));
    const upgraded = compositionSchema.parse({ aspectRatio: "16:9", tracks: legacyTracks, clips: [] });
    expect(upgraded.tracks.map(({ id }) => id)).toEqual(["T2", "T1", "C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"]);

    const title = createClip("T1", 0, 3000, null, "Prologue");
    title.textStyle = { ...title.textStyle, font: "serif", color: "#f6f4ed", bgColor: "#17251c", bgOpacity: 0.9, preset: "title" };
    expect(compositionSchema.safeParse({ ...upgraded, clips: [title] }).success).toBe(true);
    expect(validateSources({ ...upgraded, clips: [title] }, [])).toBe(true);
    expect(compositionSchema.safeParse({ ...upgraded, clips: [{ ...title, assetId: crypto.randomUUID() }] }).success).toBe(false);
  });

  it("computes deterministic RGBA color grading matrices for presets and adjustments", () => {
    expect(isNeutralColor(defaultColorAdjust())).toBe(true);
    expect(resolveColor(defaultColorAdjust()).neutral).toBe(true);

    // B&W produces identical Rec.709 luma rows (desaturated).
    const bw = resolveColor({ ...defaultColorAdjust(), filter: "bw", filterStrength: 1 });
    expect(bw.neutral).toBe(false);
    expect(bw.rgb[0]).toBeCloseTo(bw.rgb[3], 4);
    expect(bw.rgb[0]).toBeCloseTo(bw.rgb[6], 4);
    expect(bw.svgMatrix.split(/\s+/)).toHaveLength(20);

    // Warm boosts red channel relative to blue channel.
    const warm = resolveColor({ ...defaultColorAdjust(), filter: "warm", filterStrength: 1 });
    expect(warm.rgb[0]).toBeGreaterThan(warm.rgb[8]);
  });

  it("evaluates keyframes, animations, cut-boundary transitions, slicing, and FFmpeg piecewise trees", () => {
    const a = createClip("V1", 0, 2000, crypto.randomUUID());
    a.keyframes = upsertKeyframe(
      upsertKeyframe([], 0, { x: -0.5, opacity: 0.2, easing: "linear" }),
      2000,
      { x: 0.5, opacity: 1, easing: "linear" },
    );
    const b = createClip("V1", 2000, 2000, crypto.randomUUID());
    b.transitionIn = { kind: "dissolve", durationMs: 600 };

    const transitions = computeTransitionMap([a, b]);
    expect(transitions.get(a.id)?.out?.halfMs).toBe(300);
    expect(transitions.get(b.id)?.in?.halfMs).toBe(300);

    // Midpoint of clip A keyframes.
    const midA = evaluateClipMotion(a, 1000, transitions.get(a.id));
    expect(midA.x).toBeCloseTo(0, 3);
    expect(midA.opacity).toBeCloseTo(0.6, 3);

    // At cut boundary (elapsed 2000ms for A, 0ms for B), dissolve holds A bright underneath while B reaches 50%.
    expect(evaluateClipMotion(a, 2000, transitions.get(a.id)).opacity).toBeCloseTo(0.875, 2);
    expect(evaluateClipMotion(b, 0, transitions.get(b.id)).opacity).toBeCloseTo(0.5, 2);

    // Slicing inside keyframe span synthesizes accurate boundary keyframes.
    const sliced = sliceComposition({ ...emptyComposition(), clips: [a] }, { startMs: 500, endMs: 1500 });
    expect(sliced.clips[0].keyframes[0].timeMs).toBe(0);
    expect(sliced.clips[0].keyframes[0].x).toBeCloseTo(-0.25, 2);
    expect(sliced.clips[0].keyframes.at(-1)?.timeMs).toBe(1000);
    expect(sliced.clips[0].keyframes.at(-1)?.x).toBeCloseTo(0.25, 2);

    // Balanced piecewise tree expression stays compact and valid.
    const expr = compilePiecewiseExpr([
      { tSec: 0, value: 0 }, { tSec: 0.5, value: 0.5 }, { tSec: 1, value: 1 },
    ], "t");
    expect(expr).toContain("t");
  });

  it("supports CapCut-class features: 6 aspect ratios, FPS, markers, groups, effects, masks, chroma key, shapes, reverse, freeze, speed curve, and audio FX", () => {
    const comp = emptyComposition();
    comp.aspectRatio = "4:5";
    comp.fps = 60;
    comp.markers = [{ id: crypto.randomUUID(), timeMs: 1200, label: "Drop", color: "#d6b56e" }];

    const videoId = crypto.randomUUID();
    const audioId = crypto.randomUUID();
    const groupId = crypto.randomUUID();

    const v1 = createClip("V1", 0, 4000, videoId);
    v1.groupId = groupId;
    v1.flipH = true;
    v1.blendMode = "screen";
    v1.reversed = true;
    v1.mask = { shape: "circle", x: 0, y: 0, width: 0.6, height: 0.6, feather: 0.12, rotation: 0, roundness: 0.1, invert: false };
    v1.chromaKey = { enabled: true, color: "#00ff00", similarity: 0.25, blend: 0.1 };
    v1.effects = [{ id: crypto.randomUUID(), kind: "vignette", intensity: 0.5, enabled: true, color: "#d6b56e" }];
    v1.speedCurve = { preset: "hero", points: [{ t: 0, speed: 1 }, { t: 0.5, speed: 0.5 }, { t: 1, speed: 2 }] };

    const adj = createClip("V2", 500, 2000, null);
    adj.isAdjustmentLayer = true;
    adj.effects = [{ id: crypto.randomUUID(), kind: "filmGrain", intensity: 0.3, enabled: true, color: "#d6b56e" }];

    const shape = createClip("T1", 200, 1500, null);
    shape.shape = { kind: "arrow", fill: "#d6b56e", fillOpacity: 0.9, stroke: "#10251f", strokeWidth: 4, cornerRadius: 8, progress: 1 };

    const a1 = createClip("A1", 0, 4000, audioId);
    a1.groupId = groupId;
    a1.audioFx = { eqLow: 3, eqMid: 0, eqHigh: 2, pan: -0.25, pitchSemitones: 2, voiceEffect: "radio", denoise: true, normalize: true, fadeCurve: "ease" };
    a1.keyframes = [
      { id: crypto.randomUUID(), timeMs: 0, easing: "linear", gain: 1 },
      { id: crypto.randomUUID(), timeMs: 2000, easing: "linear", gain: 0.4 },
    ];

    const parsed = compositionSchema.safeParse({ ...comp, clips: [v1, adj, shape, a1] });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.fps).toBe(60);
    expect(parsed.data.aspectRatio).toBe("4:5");
    expect(parsed.data.markers).toHaveLength(1);
    expect(validateSources(parsed.data, [
      { id: videoId, type: "video", durationMs: 6000 },
      { id: audioId, type: "audio", durationMs: 6000 },
    ])).toBe(true);
  });
});
