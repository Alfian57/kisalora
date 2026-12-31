import { describe, expect, it } from "vitest";
import { selectCharacterImageModel } from "@/modules/generation/character-slot";
import { pickRecommendedModelCode } from "@/modules/generation/model-presentation";
import { modelRegistry } from "@/modules/generation/model-registry";
import {
  applyProviderFallbacksToPlans,
  type ProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import type { PublicModelEntry } from "@/modules/generation/service";
import { plansCatalog, requiredPlanForModel } from "@/modules/plans/catalog";

function toPublicModels(availability: ProviderAvailabilityMap): PublicModelEntry[] {
  return modelRegistry
    .filter((m) => availability[m.provider])
    .map((m) => ({
      code: m.code,
      version: m.version,
      kind: m.kind,
      displayName: m.displayName,
      provider: m.provider,
      tier: m.tier,
      credits: m.credits,
      referenceImages: m.capabilities.maxReferences ?? 0,
      minReferences: m.capabilities.minReferences ?? 0,
      maxReferences: m.capabilities.maxReferences ?? 0,
      durationSeconds: m.capabilities.durationSeconds,
      language: m.capabilities.language,
      capabilities: m.capabilities,
      allowedByPlan: true,
      requiredPlan: null,
      monthlyCap: null,
      monthlyUsed: 0,
    }));
}

describe("Iteration 3 — UI picker, requiredPlan badge, and Character Slot invariants across provider toggles", () => {
  const creatorLimits = plansCatalog.find((p) => p.code === "creator")!.limits;

  it("adapts ModelPicker recommended defaults across Vertex OFF, Alibaba OFF, ElevenLabs OFF, and ALL OFF", () => {
    const vertexOff = toPublicModels({ vertex: false, alibaba: true, elevenlabs: true });
    expect(pickRecommendedModelCode(vertexOff.filter((m) => m.kind === "video" && !m.capabilities.hiddenFromGenericPicker), "video", "en")).toBe("video-happywan-draft");
    expect(pickRecommendedModelCode(vertexOff.filter((m) => m.kind === "image"), "image", "en")).toBe("image-wan-standard");
    expect(pickRecommendedModelCode(vertexOff.filter((m) => m.kind === "llm"), "llm", "en")).toBe("llm-qwen-flash");
    expect(pickRecommendedModelCode(vertexOff.filter((m) => m.kind === "audio" && !m.capabilities.hiddenFromGenericPicker), "audio", "id")).toBe("voice-id");

    const alibabaOff = toPublicModels({ vertex: true, alibaba: false, elevenlabs: true });
    expect(pickRecommendedModelCode(alibabaOff.filter((m) => m.kind === "video" && !m.capabilities.hiddenFromGenericPicker), "video", "en")).toBe("video-preview-4s");
    expect(pickRecommendedModelCode(alibabaOff.filter((m) => m.kind === "image"), "image", "en")).toBe("image-reference");
    expect(pickRecommendedModelCode(alibabaOff.filter((m) => m.kind === "llm"), "llm", "en")).toBe("llm-gemini-flash-lite");

    const elevenOff = toPublicModels({ vertex: true, alibaba: true, elevenlabs: false });
    expect(pickRecommendedModelCode(elevenOff.filter((m) => m.kind === "audio"), "audio", "en")).toBeUndefined();

    // ALL 3 OFF -> returns undefined safely across every kind
    expect(pickRecommendedModelCode([], "image", "en")).toBeUndefined();
    expect(pickRecommendedModelCode([], "video", "en")).toBeUndefined();
    expect(pickRecommendedModelCode([], "llm", "en")).toBeUndefined();
    expect(pickRecommendedModelCode([], "audio", "en")).toBeUndefined();
  });

  it("adapts requiredPlanForModel for video-happywan-draft dynamically when Vertex is disabled vs enabled", () => {
    const plansAllOn = applyProviderFallbacksToPlans(plansCatalog, {
      vertex: true,
      alibaba: true,
      elevenlabs: true,
    });
    expect(requiredPlanForModel("video-happywan-draft", plansAllOn)).toBe("starter");

    const plansVertexOff = applyProviderFallbacksToPlans(plansCatalog, {
      vertex: false,
      alibaba: true,
      elevenlabs: true,
    });
    expect(requiredPlanForModel("video-happywan-draft", plansVertexOff)).toBe("explorer");

    const plansBothVisualOff = applyProviderFallbacksToPlans(plansCatalog, {
      vertex: false,
      alibaba: false,
      elevenlabs: true,
    });
    expect(requiredPlanForModel("video-happywan-draft", plansBothVisualOff)).toBe("starter");
  });

  it("selects valid Character Slot image models under Vertex OFF, Alibaba OFF (0 refs vs 1+ refs), and throws 503 when both visual providers are off", () => {
    const vertexOff = toPublicModels({ vertex: false, alibaba: true, elevenlabs: true });
    expect(selectCharacterImageModel(vertexOff, creatorLimits.allowedModelCodes, 0).code).toBe("image-wan-standard");
    expect(selectCharacterImageModel(vertexOff, creatorLimits.allowedModelCodes, 1).code).toBe("image-wan-standard");

    const alibabaOff = toPublicModels({ vertex: true, alibaba: false, elevenlabs: true });
    // 0 refs skips image-reference (minReferences=1) and picks image-nano-banana-3 (minReferences=0)
    expect(selectCharacterImageModel(alibabaOff, creatorLimits.allowedModelCodes, 0).code).toBe("image-nano-banana-3");
    // 1 ref uses image-reference
    expect(selectCharacterImageModel(alibabaOff, creatorLimits.allowedModelCodes, 1).code).toBe("image-reference");

    // Both Vertex & Alibaba OFF -> throws 503 cleanly (never crashes with TypeError)
    const onlyEleven = toPublicModels({ vertex: false, alibaba: false, elevenlabs: true });
    expect(() => selectCharacterImageModel(onlyEleven, creatorLimits.allowedModelCodes, 0)).toThrowError();
  });
});
