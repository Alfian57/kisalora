import { describe, expect, it } from "vitest";
import {
  clampOutputDimensions,
  computeCoverScale,
  dimensionsForAspect,
  getAspectRatio,
  MAX_OUTPUT_DIM,
  MAX_OUTPUT_PIXELS,
  MIN_OUTPUT_DIM,
} from "@/app/[locale]/(studio)/studio/universes/[id]/settings/thumbnail-canvas";

describe("thumbnail canvas math helpers", () => {
  it("resolves aspect ratios for presets and clamps free ratios", () => {
    expect(getAspectRatio("16:9", 1)).toBeCloseTo(16 / 9);
    expect(getAspectRatio("4:3", 1)).toBeCloseTo(4 / 3);
    expect(getAspectRatio("1:1", 2)).toBe(1);
    expect(getAspectRatio("21:9", 1)).toBeCloseTo(21 / 9);
    expect(getAspectRatio("free", 1.5)).toBe(1.5);
    expect(getAspectRatio("free", 10)).toBe(4);
    expect(getAspectRatio("free", 0.05)).toBe(0.25);
  });

  it("clamps output dimensions to min, max, and 16MP safety limits", () => {
    expect(clampOutputDimensions(50, 80)).toEqual({ width: MIN_OUTPUT_DIM, height: MIN_OUTPUT_DIM });
    expect(clampOutputDimensions(5000, 1000)).toEqual({ width: MAX_OUTPUT_DIM, height: 1000 });
    const capped = clampOutputDimensions(4000, 4000);
    expect(capped.width * capped.height).toBeLessThanOrEqual(MAX_OUTPUT_PIXELS);
    expect(capped.width).toBeGreaterThanOrEqual(MIN_OUTPUT_DIM);
    expect(capped.height).toBeGreaterThanOrEqual(MIN_OUTPUT_DIM);
  });

  it("computes height from width for locked aspect ratios", () => {
    expect(dimensionsForAspect("16:9", 1600, 1)).toEqual({ width: 1600, height: 900 });
    expect(dimensionsForAspect("1:1", 1080, 1)).toEqual({ width: 1080, height: 1080 });
    expect(dimensionsForAspect("4:3", 1200, 1)).toEqual({ width: 1200, height: 900 });
  });

  it("computes cover scale accurately across 0, 90, and 45 degree rotations", () => {
    // 0 degrees: 1000x500 image covering 800x400 frame -> 0.8
    expect(computeCoverScale(1000, 500, 800, 400, 0)).toBeCloseTo(0.8);
    // 90 degrees: 1000x500 rotated becomes 500x1000 covering 800x400 -> 800 / 500 = 1.6
    expect(computeCoverScale(1000, 500, 800, 400, 90)).toBeCloseTo(1.6);
    // 45 degrees: square 1000x1000 covering square 1000x1000 -> sqrt(2)
    expect(computeCoverScale(1000, 1000, 1000, 1000, 45)).toBeCloseTo(Math.SQRT2);
  });
});
