import { describe, expect, it } from "vitest";
import { autoCaptionInputSchema, selectTargetAudioClips } from "@/modules/generation/caption-task";
import { clipSchema, emptyComposition, type Clip } from "@/modules/timeline/composition";

const cid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function makeClip(overrides: Partial<Clip> & { id: string; trackId: Clip["trackId"] }): Clip {
  return clipSchema.parse({
    id: overrides.id,
    trackId: overrides.trackId,
    assetId: "assetId" in overrides ? overrides.assetId : "11111111-1111-4111-8111-111111111111",
    shotId: null,
    text: overrides.text ?? "",
    startMs: overrides.startMs ?? 0,
    durationMs: overrides.durationMs ?? 2000,
    sourceMs: 0,
    fadeInMs: 0,
    fadeOutMs: 0,
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    opacity: 1,
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    gain: overrides.gain ?? 1,
    muted: overrides.muted ?? false,
    disabled: overrides.disabled ?? false,
    isAdjustmentLayer: overrides.isAdjustmentLayer ?? false,
    freezeAtSourceMs: overrides.freezeAtSourceMs ?? null,
  });
}

describe("autoCaptionInputSchema & selectTargetAudioClips (TEST-P1-3)", () => {
  it("validates scope refinements on autoCaptionInputSchema", () => {
    expect(autoCaptionInputSchema.safeParse({ scope: "timeline" }).success).toBe(true);
    expect(autoCaptionInputSchema.safeParse({ scope: "range" }).success).toBe(false);
    expect(autoCaptionInputSchema.safeParse({ scope: "range", range: { startMs: 1000, endMs: 1000 } }).success).toBe(false);
    expect(autoCaptionInputSchema.safeParse({ scope: "range", range: { startMs: 500, endMs: 2500 } }).success).toBe(true);
    expect(autoCaptionInputSchema.safeParse({ scope: "selection", clipIds: [] }).success).toBe(false);
    expect(
      autoCaptionInputSchema.safeParse({
        scope: "selection",
        clipIds: ["11111111-1111-4111-8111-111111111111"],
      }).success,
    ).toBe(true);
    expect(autoCaptionInputSchema.safeParse({ scope: "timeline", extraField: true }).success).toBe(false);
  });

  it("filters out disabled, muted, zero-gain, freeze-frame, adjustment, and non-AV clips", () => {
    const base = emptyComposition();
    const keepId = cid(1);
    const videoId = cid(2);
    const comp = {
      ...base,
      tracks: [
        { id: "V1" as const, muted: false, solo: false, hidden: false, locked: false, gain: 1 },
        { id: "A1" as const, muted: false, solo: false, hidden: false, locked: false, gain: 1 },
        { id: "A2" as const, muted: true, solo: false, hidden: false, locked: false, gain: 1 },
        { id: "A3" as const, muted: false, solo: false, hidden: false, locked: false, gain: 0 },
        { id: "T1" as const, muted: false, solo: false, hidden: false, locked: false, gain: 1 },
      ],
      clips: [
        makeClip({ id: keepId, trackId: "A1", startMs: 1000, durationMs: 3000 }),
        makeClip({ id: videoId, trackId: "V1", startMs: 2000, durationMs: 3000 }),
        makeClip({ id: cid(3), trackId: "A1", disabled: true }),
        makeClip({ id: cid(4), trackId: "A1", muted: true }),
        makeClip({ id: cid(5), trackId: "A1", gain: 0 }),
        { ...makeClip({ id: cid(6), trackId: "A1" }), assetId: null },
        { ...makeClip({ id: cid(7), trackId: "V1" }), isAdjustmentLayer: true },
        makeClip({ id: cid(8), trackId: "V1", freezeAtSourceMs: 500 }),
        makeClip({ id: cid(9), trackId: "A2" }),
        makeClip({ id: cid(10), trackId: "A3" }),
        makeClip({ id: cid(11), trackId: "T1", assetId: null, text: "Caption" }),
      ],
    };

    const result = selectTargetAudioClips(comp, autoCaptionInputSchema.parse({ scope: "timeline" }));
    expect(result.clips.map((c) => c.id)).toEqual([keepId, videoId]);
    expect(result.rangeStartMs).toBe(1000);
    expect(result.rangeEndMs).toBe(5000);
    expect(result.durationMs).toBe(4000);
  });

  it("honors solo track precedence, range clamping, and explicit selection", () => {
    const base = emptyComposition();
    const selId = "22222222-2222-4222-8222-222222222222";
    const comp = {
      ...base,
      tracks: [
        { id: "A1" as const, muted: false, solo: true, hidden: false, locked: false, gain: 1 },
        { id: "A2" as const, muted: false, solo: false, hidden: false, locked: false, gain: 1 },
      ],
      clips: [
        makeClip({ id: selId, trackId: "A1", startMs: 1000, durationMs: 4000 }),
        makeClip({ id: "33333333-3333-4333-8333-333333333333", trackId: "A2", startMs: 0, durationMs: 5000 }),
      ],
    };

    const solo = selectTargetAudioClips(comp, autoCaptionInputSchema.parse({ scope: "timeline" }));
    expect(solo.clips.map((c) => c.id)).toEqual([selId]);

    const ranged = selectTargetAudioClips(
      comp,
      autoCaptionInputSchema.parse({ scope: "range", range: { startMs: 2000, endMs: 9000 } }),
    );
    expect(ranged.rangeStartMs).toBe(2000);
    expect(ranged.rangeEndMs).toBe(5000);
    expect(ranged.durationMs).toBe(3000);

    const miss = selectTargetAudioClips(
      comp,
      autoCaptionInputSchema.parse({ scope: "range", range: { startMs: 8000, endMs: 9000 } }),
    );
    expect(miss.clips).toEqual([]);
    expect(miss.durationMs).toBe(0);

    const picked = selectTargetAudioClips(
      comp,
      autoCaptionInputSchema.parse({ scope: "selection", clipIds: [selId] }),
    );
    expect(picked.clips.map((c) => c.id)).toEqual([selId]);
  });
});
