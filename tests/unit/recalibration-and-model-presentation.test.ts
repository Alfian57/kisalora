import { describe, expect, it } from "vitest";
import { generationCreditCost } from "@/modules/generation/contracts";
import {
  formatModelTierLabel,
  getModelBestFor,
  pickRecommendedModelCode,
} from "@/modules/generation/model-presentation";
import {
  getModelRegistryEntry,
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  modelRegistry,
} from "@/modules/generation/model-registry";
import { plansCatalog } from "@/modules/plans/catalog";
import { estimatePlanOutputSummary } from "@/modules/plans/pricing-display";

describe("2026-12-31 official provider pricing recalibration & hybrid model presentation", () => {
  it("aligns HappyWan Singapore and ElevenLabs SFX with official rates under the $0.0042/cr ceiling", () => {
    const happyWan = getModelRegistryEntry("video-happywan-draft");
    expect(happyWan).toBeDefined();
    expect(happyWan!.credits).toBe(50);
    expect(happyWan!.estimatedCostMicroUsd).toBe(206_500);
    expect(happyWan!.estimatedCostMicroUsd / happyWan!.credits).toBeLessThanOrEqual(
      MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
    );
    expect(generationCreditCost("video-happywan-draft", "", happyWan!.credits, { durationSeconds: 5, resolution: "480p" })).toBe(50);
    expect(generationCreditCost("video-happywan-draft", "", happyWan!.credits, { durationSeconds: 5, resolution: "720p" })).toBe(100);
    expect(generationCreditCost("video-happywan-draft", "", happyWan!.credits, { durationSeconds: 5, resolution: "1080p" })).toBe(200);

    const sfx = getModelRegistryEntry("audio-sfx");
    expect(sfx).toBeDefined();
    expect(sfx!.credits).toBe(10);
    expect(sfx!.estimatedCostMicroUsd).toBe(40_000);
    expect(sfx!.estimatedCostMicroUsd / sfx!.credits).toBeLessThanOrEqual(
      MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
    );
  });

  it("sizes Explorer 45 welcome credits to cover one complete image-first + 4s video aha-moment", () => {
    const explorer = plansCatalog.find((p) => p.code === "explorer")!;
    const masterSheet = getModelRegistryEntry("image-wan-standard")!.credits;
    const storyboardSheet = getModelRegistryEntry("image-wan-standard")!.credits;
    const draftVideo = getModelRegistryEntry("video-preview-4s")!.credits;
    const sceneLlm = getModelRegistryEntry("llm-qwen-flash")!.credits;

    expect(explorer.limits.credits).toBe(45);
    expect(masterSheet + storyboardSheet + draftVideo + sceneLlm * 2).toBe(45);
  });

  it("formats human-readable plan output summaries for both EN and ID", () => {
    expect(estimatePlanOutputSummary(45, "once", "en")).toContain("character sheet");
    expect(estimatePlanOutputSummary(45, "once", "id")).toContain("lembar karakter");
    expect(estimatePlanOutputSummary(800, "month", "en")).toContain("2K sheets");
    expect(estimatePlanOutputSummary(2200, "month", "id")).toContain("episode");
  });

  it("provides localized best-for hints, tier labels, and smart recommended defaults across all task kinds", () => {
    for (const model of modelRegistry) {
      if (model.capabilities.hiddenFromGenericPicker) continue;
      expect(getModelBestFor(model.code, "en"), `missing EN bestFor for ${model.code}`).toBeTruthy();
      expect(getModelBestFor(model.code, "id"), `missing ID bestFor for ${model.code}`).toBeTruthy();
    }

    expect(formatModelTierLabel("draft", "en")).toBe("Draft");
    expect(formatModelTierLabel("standard", "en")).toBe("Standard");
    expect(formatModelTierLabel("premium", "en")).toBe("Pro");
    expect(formatModelTierLabel("draft", "id")).toBe("Draf");

    const imageModels = modelRegistry.filter((m) => m.kind === "image");
    expect(pickRecommendedModelCode(imageModels, "image", "en")).toBe("image-wan-standard");

    const videoModels = modelRegistry.filter((m) => m.kind === "video" && !m.capabilities.hiddenFromGenericPicker);
    expect(pickRecommendedModelCode(videoModels, "video", "en")).toBe("video-preview-4s");

    // Skips locked models when selecting a recommended default
    const lockedFirst = [
      { code: "image-wan-standard", allowedByPlan: false },
      { code: "image-reference", allowedByPlan: true },
      { code: "image-draft", allowedByPlan: true },
    ];
    expect(pickRecommendedModelCode(lockedFirst, "image", "en")).toBe("image-reference");
  });
});
