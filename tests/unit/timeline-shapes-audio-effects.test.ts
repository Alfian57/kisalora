import { describe, expect, it } from "vitest";
import {
  applyFadeCurve,
  audioFxSchema,
  defaultAudioFx,
  detectAudioBeats,
  hasActiveAudioFx,
} from "@/modules/timeline/audio";
import {
  chromaKeySchema,
  defaultChromaKey,
  defaultMask,
  defaultShapeStyle,
  hasActiveMask,
  maskSchema,
  maskShapes,
  renderMaskSvg,
  renderVectorShapeSvg,
  shapeKinds,
  shapeStyleSchema,
} from "@/modules/timeline/shapes";

describe("timeline shapes, masks, chroma key & audio FX (TEST-P1-7)", () => {
  it("validates maskSchema, chromaKeySchema, shapeStyleSchema and defaults", () => {
    const mask = defaultMask();
    expect(hasActiveMask(mask)).toBe(false);
    expect(maskSchema.parse({})).toEqual(mask);
    expect(hasActiveMask({ ...mask, shape: "circle" })).toBe(true);
    expect(maskSchema.safeParse({ shape: "rect", width: 5 }).success).toBe(false);

    const key = defaultChromaKey();
    expect(chromaKeySchema.parse({})).toEqual(key);
    expect(chromaKeySchema.safeParse({ color: "green" }).success).toBe(false);

    for (const kind of shapeKinds) {
      const style = defaultShapeStyle(kind);
      expect(shapeStyleSchema.parse(style).kind).toBe(kind);
    }
  });

  it("renders valid grayscale mask SVGs for all 7 shapes including invert, feather, and rotation", () => {
    for (const shape of maskShapes) {
      const svg = renderMaskSvg(
        {
          ...defaultMask(),
          shape,
          invert: shape === "circle",
          feather: shape === "rect" ? 0.5 : 0,
          rotation: shape === "star" ? 30 : 0,
          roundness: 0.25,
        },
        640,
        360,
      );
      expect(svg).toContain("<svg");
      expect(svg).toContain('width="640"');
      expect(svg).toContain("</svg>");
      if (shape === "circle") {
        expect(svg).toContain('fill="#ffffff"');
        expect(svg).toContain('fill="#000000"');
      }
      if (shape === "rect") {
        expect(svg).toContain('id="maskFeather"');
      }
      if (shape === "star") {
        expect(svg).toContain("rotate(30.00");
      }
    }
  });

  it("renders vector shape SVGs for all 10 shape kinds", () => {
    for (const kind of shapeKinds) {
      const svg = renderVectorShapeSvg(defaultShapeStyle(kind), 320, 180);
      expect(svg).toContain("<svg");
      expect(svg).toContain("</svg>");
      expect(svg.length).toBeGreaterThan(80);
    }
  });

  it("validates audioFxSchema, detects active FX, and computes fade curves", () => {
    const def = defaultAudioFx();
    expect(audioFxSchema.parse({})).toEqual(def);
    expect(hasActiveAudioFx(undefined)).toBe(false);
    expect(hasActiveAudioFx(def)).toBe(false);
    expect(hasActiveAudioFx({ ...def, pan: 0.5 })).toBe(true);
    expect(hasActiveAudioFx({ ...def, voiceEffect: "robot" })).toBe(true);
    expect(hasActiveAudioFx({ ...def, denoise: true })).toBe(true);
    expect(hasActiveAudioFx({ ...def, normalize: true })).toBe(true);
    expect(hasActiveAudioFx({ ...def, eqLow: -3 })).toBe(true);

    expect(applyFadeCurve(-1, "linear")).toBe(0);
    expect(applyFadeCurve(2, "linear")).toBe(1);
    expect(applyFadeCurve(0.5, "linear")).toBe(0.5);
    expect(applyFadeCurve(0.5, "ease")).toBe(0.5);
    expect(applyFadeCurve(0.25, "ease")).toBeCloseTo(0.15625, 4);
    expect(applyFadeCurve(0.5, "exp")).toBe(0.25);
  });

  it("detects periodic impulse beats while ignoring silence and enforcing minIntervalMs/maxBeats", () => {
    expect(detectAudioBeats(new Float32Array(0), 16000)).toEqual([]);
    expect(detectAudioBeats(new Float32Array(8000), 0)).toEqual([]);
    expect(detectAudioBeats(new Float32Array(16000), 16000)).toEqual([]);

    const sampleRate = 16_000;
    const pcm = new Float32Array(sampleRate * 4);
    // Impulses every 500ms at 0.5s, 1.0s, 1.5s, 2.0s, 2.5s, 3.0s, 3.5s
    for (let t = 0.5; t < 3.9; t += 0.5) {
      const start = Math.floor(t * sampleRate);
      for (let i = 0; i < 400; i += 1) {
        pcm[start + i] = 0.9 * Math.sin((i / 40) * Math.PI * 2);
      }
    }
    const beats = detectAudioBeats(pcm, sampleRate, { minIntervalMs: 350, maxBeats: 4 });
    expect(beats.length).toBeGreaterThanOrEqual(2);
    expect(beats.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < beats.length; i += 1) {
      expect(beats[i]! - beats[i - 1]!).toBeGreaterThanOrEqual(350);
    }
  });
});
