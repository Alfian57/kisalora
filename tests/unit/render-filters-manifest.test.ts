import { describe, expect, it } from "vitest";
import { dimensions, matchesRequest, renderSourceIds } from "@/modules/render/manifest";
import { emptyComposition } from "@/modules/timeline/composition";
import type { RenderManifest } from "@/db/schema";

describe("render manifest dimensions & matching (TEST-P1-8, BUG-039)", () => {
  it("computes even H.264 dimensions preserving short-side quality for portrait 9:16", () => {
    expect(dimensions("16:9", 720)).toEqual({ width: 1280, height: 720 });
    expect(dimensions("16:9", 1080)).toEqual({ width: 1920, height: 1080 });
    // Portrait must export 720x1280 / 1080x1920, not 406x720
    expect(dimensions("9:16", 720)).toEqual({ width: 720, height: 1280 });
    expect(dimensions("9:16", 1080)).toEqual({ width: 1080, height: 1920 });
    expect(dimensions("1:1", 720)).toEqual({ width: 720, height: 720 });
    for (const ratio of ["16:9", "9:16", "1:1", "4:3", "4:5", "21:9"] as const) {
      const d = dimensions(ratio, 720);
      expect(d.width % 2).toBe(0);
      expect(d.height % 2).toBe(0);
    }
  });

  it("matches idempotent render requests using qualityHeight and falls back to min(w,h) for legacy rows", () => {
    const manifest: RenderManifest = {
      schemaVersion: 2,
      storyId: "story-1",
      revision: 3,
      fps: 30,
      composition: emptyComposition(),
      range: { startMs: 0, endMs: 5000 },
      durationMs: 5000,
      qualityHeight: 720,
      width: 720,
      height: 1280,
    };
    const job = { universeId: "u-1", manifest };

    expect(matchesRequest(job, {
      schemaVersion: 2,
      universeId: "u-1",
      storyId: "story-1",
      revision: 3,
      height: 720,
      range: { startMs: 0, endMs: 5000 },
    })).toBe(true);

    // Must not falsely compare against pixel height 1280
    expect(matchesRequest(job, {
      schemaVersion: 2,
      universeId: "u-1",
      storyId: "story-1",
      revision: 3,
      height: 1080,
      range: { startMs: 0, endMs: 5000 },
    })).toBe(false);

    // Legacy row without qualityHeight falls back to min(width, height)
    const legacyJob = { universeId: "u-1", manifest: { ...manifest, qualityHeight: undefined } };
    expect(matchesRequest(legacyJob, {
      schemaVersion: 2,
      universeId: "u-1",
      storyId: "story-1",
      revision: 3,
      height: 720,
      range: { startMs: 0, endMs: 5000 },
    })).toBe(true);

    // Retry matching
    const retryJob = { universeId: "u-1", manifest: { ...manifest, retryJobId: "prev-1" } };
    expect(matchesRequest(retryJob, { retryJobId: "prev-1" })).toBe(true);
    expect(matchesRequest(retryJob, { retryJobId: "other" })).toBe(false);
  });

  it("deduplicates renderSourceIds and ignores null-asset clips", () => {
    const comp = emptyComposition();
    const manifest: RenderManifest = {
      schemaVersion: 2,
      storyId: "s1",
      revision: 1,
      fps: 30,
      composition: {
        ...comp,
        clips: [
          { ...comp.clips[0], id: "1", trackId: "V1", assetId: "a1", startMs: 0, durationMs: 1000, sourceMs: 0 },
          { ...comp.clips[0], id: "2", trackId: "V1", assetId: "a1", startMs: 1000, durationMs: 1000, sourceMs: 0 },
          { ...comp.clips[0], id: "3", trackId: "T1", assetId: null, startMs: 0, durationMs: 1000, sourceMs: 0 },
        ] as RenderManifest["composition"]["clips"],
      },
      range: { startMs: 0, endMs: 2000 },
      durationMs: 2000,
      width: 1280,
      height: 720,
    };
    expect(renderSourceIds(manifest)).toEqual(["a1"]);
  });
});
