import { describe, expect, it } from "vitest";
import {
  compositionSchema,
  createClip,
  durationMs,
  emptyComposition,
  envelope,
  geometry,
  sliceComposition,
  validateSources,
} from "@/modules/timeline/composition";

describe("timeline composition", () => {
  it("starts with all production tracks and validates unique non-overlapping clips", () => {
    const composition = emptyComposition();
    expect(composition.tracks.map(({ id }) => id)).toEqual(["C1", "V4", "V3", "V2", "V1", "A1", "A2", "A3", "A4"]);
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
});
