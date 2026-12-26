import { describe, expect, it } from "vitest";
import { generationCreditCost } from "@/modules/generation/contracts";
import { evaluatePriceDrift, parseFalOpenApiCapabilities } from "@/modules/generation/fal-sync";
import {
  getModelRegistryEntry,
  planVideoBeatSegments,
  resolveEffectiveDurationSeconds,
} from "@/modules/generation/model-registry";
import {
  resolveElevenLabsVoice,
  resolveGptImageEndpoint,
  toGptImageSize,
} from "@/modules/generation/providers/fal";

describe("Dynamic Fal.ai sync, duration adaptation, and adapter fixes", () => {
  it("parses Fal OpenAPI 3.0 enum duration, end-frame params, and audio flags", () => {
    const mockOpenApi = {
      components: {
        schemas: {
          KlingImageToVideoInput: {
            properties: {
              prompt: { type: "string", maxLength: 2500 },
              duration: { type: "string", enum: ["5", "10"], default: "5" },
              aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
              tail_image_url: { type: "string" },
              negative_prompt: { type: "string" },
              generate_audio: { type: "boolean" },
            },
          },
        },
      },
    };

    const parsed = parseFalOpenApiCapabilities(mockOpenApi, {});
    expect(parsed.durationSpec).toMatchObject({
      mode: "enum",
      allowedSeconds: [5, 10],
      minSeconds: 5,
      maxSeconds: 10,
      defaultSeconds: 5,
      wireType: "string",
    });
    expect(parsed.endFrameParam).toBe("tail_image_url");
    expect(parsed.supportsNegativePrompt).toBe(true);
    expect(parsed.supportsNativeAudio).toBe(true);
    expect(parsed.supportedAspectRatios).toEqual(["16:9", "9:16", "1:1"]);
  });

  it("parses Fal OpenAPI range duration schemas (e.g., Seedance 3-12s integer)", () => {
    const mockOpenApi = {
      components: {
        schemas: {
          SeedanceInput: {
            properties: {
              prompt: { type: "string" },
              duration: { type: "integer", minimum: 3, maximum: 12, default: 5 },
              end_image_url: { type: "string" },
            },
          },
        },
      },
    };

    const parsed = parseFalOpenApiCapabilities(mockOpenApi, {});
    expect(parsed.durationSpec).toMatchObject({
      mode: "range",
      minSeconds: 3,
      maxSeconds: 12,
      defaultSeconds: 5,
      wireType: "number",
    });
    expect(parsed.endFrameParam).toBe("end_image_url");
  });

  it("detects price drift against the $0.0042/credit ceiling", () => {
    const ok = evaluatePriceDrift({ unitPriceUsd: 0.05, unit: "second", modelCredits: 75, defaultDurationSeconds: 5 });
    expect(ok.priceDriftStatus).toBe("ok");

    const exceeded = evaluatePriceDrift({ unitPriceUsd: 0.25, unit: "second", modelCredits: 75, defaultDurationSeconds: 5 });
    expect(exceeded.priceDriftStatus).toBe("exceeded");
    expect(exceeded.recommendedCredits).toBeGreaterThan(75);
  });

  it("clamps requested duration and plans multi-beat splits when shot exceeds max single clip", () => {
    const kling = getModelRegistryEntry("video-5s")!;
    expect(resolveEffectiveDurationSeconds(kling.capabilities, 5)).toBe(5);
    expect(resolveEffectiveDurationSeconds(kling.capabilities, 9)).toBe(10);
    expect(resolveEffectiveDurationSeconds(kling.capabilities, 15)).toBe(10);

    const splitPlan = planVideoBeatSegments(16_000, kling.capabilities);
    expect(splitPlan.exceedsSingleClip).toBe(true);
    expect(splitPlan.totalSeconds).toBeGreaterThanOrEqual(15);
    expect(Math.max(...splitPlan.segmentsSeconds)).toBeLessThanOrEqual(10);
  });

  it("scales dynamic video credits proportionally and applies 1.5x native audio multiplier", () => {
    const kling = getModelRegistryEntry("video-5s")!;
    const c5 = generationCreditCost("video-5s", undefined, kling.credits, {
      durationSeconds: 5,
      capabilities: kling.capabilities,
    });
    const c10 = generationCreditCost("video-5s", undefined, kling.credits, {
      durationSeconds: 10,
      capabilities: kling.capabilities,
    });
    expect(c10).toBeGreaterThan(c5);

    const kling3 = getModelRegistryEntry("video-premium-5s")!;
    const silent = generationCreditCost("video-premium-5s", undefined, kling3.credits, {
      durationSeconds: 5,
      generateAudio: false,
      capabilities: kling3.capabilities,
    });
    const withAudio = generationCreditCost("video-premium-5s", undefined, kling3.credits, {
      durationSeconds: 5,
      generateAudio: true,
      capabilities: kling3.capabilities,
    });
    expect(withAudio).toBe(Math.ceil(silent * 1.5));
  });

  it("maps GPT Image 1.5 sizes, /edit endpoint routing, and ElevenLabs voice profiles", () => {
    expect(toGptImageSize("16:9")).toBe("1536x1024");
    expect(toGptImageSize("9:16")).toBe("1024x1536");
    expect(toGptImageSize("1:1")).toBe("1024x1024");

    expect(resolveGptImageEndpoint("fal-ai/gpt-image-1.5", false)).toBe("fal-ai/gpt-image-1.5");
    expect(resolveGptImageEndpoint("fal-ai/gpt-image-1.5", true)).toBe("fal-ai/gpt-image-1.5/edit");
    expect(resolveGptImageEndpoint("fal-ai/gpt-image-1.5/edit", true)).toBe("fal-ai/gpt-image-1.5/edit");

    expect(resolveElevenLabsVoice("warm_male")).toBe("Antoni");
    expect(resolveElevenLabsVoice("narrator")).toBe("Adam");
    expect(resolveElevenLabsVoice("unknown_voice")).toBeTruthy();
  });
});
