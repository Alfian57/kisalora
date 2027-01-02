import { describe, expect, it } from "vitest";
import {
  applyProviderFallbacksToPlanLimits,
  computeAiCapabilityFlags,
  DEFAULT_MASK_INPAINT_PRIORITY,
  DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY,
  DEFAULT_SUPPORT_LLM_PRIORITY,
  DEFAULT_VIDEO_DRAFT_PRIORITY,
  DEFAULT_VISION_LLM_PRIORITY,
  EXPLORER_FALLBACK_VIDEO_MODEL,
  isExplorerFallbackVideoActive,
  listEffectiveModelCodesForPlan,
  resolveEffectiveModelMonthlyUsage,
  selectModelFromList,
  splitProvidersByStatus,
  type EffectiveAvailableModel,
  type ProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import { modelRegistry } from "@/modules/generation/model-registry";
import { plansCatalog, type PlanLimits } from "@/modules/plans/catalog";

function mockEffectiveModels(availability: ProviderAvailabilityMap): EffectiveAvailableModel[] {
  return modelRegistry
    .filter((entry) => availability[entry.provider])
    .map((entry) => ({
      code: entry.code,
      version: entry.version,
      kind: entry.kind,
      provider: entry.provider,
      displayName: entry.displayName,
      credits: entry.credits,
      tier: entry.tier,
      capabilities: entry.capabilities,
      estimatedCostMicroUsd: entry.estimatedCostMicroUsd,
      endpoint: entry.endpoint,
    }));
}

describe("AI provider toggle & cross-provider fallback helpers", () => {
  const explorerLimits = plansCatalog.find((p) => p.code === "explorer")!.limits;
  const starterLimits = plansCatalog.find((p) => p.code === "starter")!.limits;
  const creatorLimits = plansCatalog.find((p) => p.code === "creator")!.limits;

  it("applies Explorer video & image fallback chains across all 16 provider toggle combinations", () => {
    const booleans = [true, false] as const;
    for (const vertex of booleans) {
      for (const alibaba of booleans) {
        for (const elevenlabs of booleans) {
          for (const nexabot of booleans) {
            const availability: ProviderAvailabilityMap = { vertex, alibaba, elevenlabs, nexabot };
            const adjusted = applyProviderFallbacksToPlanLimits(explorerLimits, availability);
            const expectedVideoFallback = !vertex
              ? (alibaba ? "video-happywan-draft" : nexabot ? "video-nexabot-omni" : null)
              : null;

            expect(isExplorerFallbackVideoActive(EXPLORER_FALLBACK_VIDEO_MODEL, availability)).toBe(
              expectedVideoFallback === EXPLORER_FALLBACK_VIDEO_MODEL,
            );
            expect(isExplorerFallbackVideoActive("video-nexabot-omni", availability)).toBe(
              expectedVideoFallback === "video-nexabot-omni",
            );
            expect(isExplorerFallbackVideoActive("video-preview-4s", availability)).toBe(false);

            if (expectedVideoFallback) {
              expect(adjusted.allowedModelCodes).toContain(expectedVideoFallback);
              expect(adjusted.modelMonthlyCaps[expectedVideoFallback]).toBe(
                explorerLimits.modelMonthlyCaps["video-preview-4s"],
              );
            } else {
              expect(adjusted.allowedModelCodes).not.toContain(EXPLORER_FALLBACK_VIDEO_MODEL);
              expect(adjusted.allowedModelCodes).not.toContain("video-nexabot-omni");
            }

            // Image fallback chain: Alibaba OFF -> Vertex image-reference -> NexaBot image-nexabot-muse2
            const expectedImageFallback = !alibaba
              ? (vertex ? "image-reference" : nexabot ? "image-nexabot-muse2" : null)
              : null;
            if (expectedImageFallback) {
              expect(adjusted.allowedModelCodes).toContain(expectedImageFallback);
            } else {
              expect(adjusted.allowedModelCodes).not.toContain("image-nexabot-muse2");
            }
          }
        }
      }
    }
  });

  it("preserves custom admin monthly caps on Explorer fallback and never overwrites paid plan caps", () => {
    const vertexOff: ProviderAvailabilityMap = { vertex: false, alibaba: true, elevenlabs: true, nexabot: false };
    const customExplorer: PlanLimits = {
      ...explorerLimits,
      modelMonthlyCaps: { "video-preview-4s": 3 },
    };
    const adjustedExplorer = applyProviderFallbacksToPlanLimits(customExplorer, vertexOff);
    expect(adjustedExplorer.allowedModelCodes).toContain(EXPLORER_FALLBACK_VIDEO_MODEL);
    expect(adjustedExplorer.modelMonthlyCaps[EXPLORER_FALLBACK_VIDEO_MODEL]).toBe(3);

    const customStarter: PlanLimits = {
      ...starterLimits,
      modelMonthlyCaps: { "video-preview-4s": 2, "video-happywan-draft": 10 },
    };
    const adjustedStarter = applyProviderFallbacksToPlanLimits(customStarter, vertexOff);
    expect(adjustedStarter.modelMonthlyCaps["video-happywan-draft"]).toBe(10);
    expect(adjustedStarter.allowedModelCodes.filter((c) => c === EXPLORER_FALLBACK_VIDEO_MODEL)).toHaveLength(1);

    const noVideoPlan: PlanLimits = { ...explorerLimits, standardVideo: false };
    expect(applyProviderFallbacksToPlanLimits(noVideoPlan, vertexOff).allowedModelCodes).not.toContain(
      EXPLORER_FALLBACK_VIDEO_MODEL,
    );
  });

  it("partitions enabled and disabled providers accurately", () => {
    const split1 = splitProvidersByStatus({ vertex: false, alibaba: true, elevenlabs: true, nexabot: false });
    expect([...split1.disabledProviders].sort()).toEqual(["nexabot", "vertex"]);
    expect([...split1.enabledProviders].sort()).toEqual(["alibaba", "elevenlabs"]);

    const split2 = splitProvidersByStatus({ vertex: false, alibaba: false, elevenlabs: false, nexabot: false });
    expect(split2.enabledProviders).toEqual([]);
    expect([...split2.disabledProviders].sort()).toEqual(["alibaba", "elevenlabs", "nexabot", "vertex"]);
  });

  it("computes accurate Studio AI capability flags for every outage scenario", () => {
    const allOn = computeAiCapabilityFlags(mockEffectiveModels({ vertex: true, alibaba: true, elevenlabs: true, nexabot: false }));
    expect(allOn).toMatchObject({
      image: true,
      video: true,
      audio: true,
      sfx: true,
      music: true,
      llm: true,
      visionLlm: true,
      maskInpaint: true,
      lipSync: true,
      dialogueTts: true,
      dialogueBatch: true,
      voiceDesign: true,
      audioIsolation: true,
      autoCaption: true,
      promptExpand: true,
    });

    // Vertex OFF: Alibaba keeps image, video, llm, visionLlm, maskInpaint, promptExpand alive!
    const vertexOff = computeAiCapabilityFlags(mockEffectiveModels({ vertex: false, alibaba: true, elevenlabs: true, nexabot: false }));
    expect(vertexOff).toEqual(allOn);

    // Alibaba OFF: Vertex keeps image, video, llm, visionLlm, maskInpaint, promptExpand alive!
    const alibabaOff = computeAiCapabilityFlags(mockEffectiveModels({ vertex: true, alibaba: false, elevenlabs: true, nexabot: false }));
    expect(alibabaOff).toEqual(allOn);

    // ElevenLabs OFF (NexaBot OFF): all audio/voice/lipsync/scribe flags turn false; visual + LLM stay true!
    const elevenOff = computeAiCapabilityFlags(mockEffectiveModels({ vertex: true, alibaba: true, elevenlabs: false, nexabot: false }));
    expect(elevenOff).toEqual({
      image: true,
      video: true,
      audio: false,
      sfx: false,
      music: false,
      llm: true,
      visionLlm: true,
      maskInpaint: true,
      lipSync: false,
      dialogueTts: false,
      dialogueBatch: false,
      voiceDesign: false,
      audioIsolation: false,
      autoCaption: false,
      promptExpand: true,
    });

    // ElevenLabs OFF + NexaBot ON: NexaBot keeps audio/sfx/music/dialogueTts alive, while ElevenLabs-exclusive features stay false!
    const elevenOffNexaOn = computeAiCapabilityFlags(mockEffectiveModels({ vertex: true, alibaba: true, elevenlabs: false, nexabot: true }));
    expect(elevenOffNexaOn).toEqual({
      image: true,
      video: true,
      audio: true,
      sfx: true,
      music: true,
      llm: true,
      visionLlm: true,
      maskInpaint: true,
      lipSync: false,
      dialogueTts: true,
      dialogueBatch: false,
      voiceDesign: false,
      audioIsolation: false,
      autoCaption: false,
      promptExpand: true,
    });

    // Only NexaBot ON: image/video/audio/sfx/music/llm/promptExpand/dialogueTts stay true, while visionLlm & maskInpaint are strictly false!
    const onlyNexabot = computeAiCapabilityFlags(mockEffectiveModels({ vertex: false, alibaba: false, elevenlabs: false, nexabot: true }));
    expect(onlyNexabot).toEqual({
      image: true,
      video: true,
      audio: true,
      sfx: true,
      music: true,
      llm: true,
      visionLlm: false,
      maskInpaint: false,
      lipSync: false,
      dialogueTts: true,
      dialogueBatch: false,
      voiceDesign: false,
      audioIsolation: false,
      autoCaption: false,
      promptExpand: true,
    });

    // Both Vertex & Alibaba OFF (only ElevenLabs ON): audio stays true, visual/LLM turn false!
    const onlyEleven = computeAiCapabilityFlags(mockEffectiveModels({ vertex: false, alibaba: false, elevenlabs: true, nexabot: false }));
    expect(onlyEleven).toMatchObject({
      image: false,
      video: false,
      audio: true,
      sfx: true,
      music: true,
      llm: false,
      visionLlm: false,
      maskInpaint: false,
      lipSync: true,
      dialogueTts: true,
      dialogueBatch: true,
      voiceDesign: true,
      audioIsolation: true,
      autoCaption: true,
      promptExpand: false,
    });

    // ALL 4 OFF: every single flag is false
    const allOff = computeAiCapabilityFlags([]);
    for (const value of Object.values(allOff)) {
      expect(value).toBe(false);
    }
  });

  it("selects cross-provider fallback models cleanly across video, mask-inpaint, vision LLM, and support LLM", () => {
    const vertexOffModels = mockEffectiveModels({ vertex: false, alibaba: true, elevenlabs: true, nexabot: false });
    const alibabaOffModels = mockEffectiveModels({ vertex: true, alibaba: false, elevenlabs: true, nexabot: false });
    const adjustedExplorer = applyProviderFallbacksToPlanLimits(explorerLimits, {
      vertex: false,
      alibaba: true,
      elevenlabs: true,
      nexabot: false,
    });

    // Draft video falls back from Vertex video-preview-4s to Alibaba video-happywan-draft for Explorer
    const explorerVideo = selectModelFromList(vertexOffModels, {
      kind: "video",
      allowedModelCodes: adjustedExplorer.allowedModelCodes,
      preferredCodes: DEFAULT_VIDEO_DRAFT_PRIORITY,
      predicate: (m) => m.code !== "video-lipsync" && !m.capabilities.requiresVideoInput,
    });
    expect(explorerVideo?.code).toBe("video-happywan-draft");

    // Mask inpaint falls back to Wan 2.7 Image Pro when Vertex is off, and Nano Banana 3 when Alibaba is off
    const inpaintVertexOff = selectModelFromList(vertexOffModels, {
      kind: "image",
      allowedModelCodes: creatorLimits.allowedModelCodes,
      preferredCodes: DEFAULT_MASK_INPAINT_PRIORITY,
      predicate: (m) => Boolean(m.capabilities.supportsMaskInpaint),
    });
    expect(inpaintVertexOff?.code).toBe("image-wan-pro");

    const inpaintAlibabaOff = selectModelFromList(alibabaOffModels, {
      kind: "image",
      allowedModelCodes: creatorLimits.allowedModelCodes,
      preferredCodes: DEFAULT_MASK_INPAINT_PRIORITY,
      predicate: (m) => Boolean(m.capabilities.supportsMaskInpaint),
    });
    expect(inpaintAlibabaOff?.code).toBe("image-nano-banana-3");

    // Vision LLM falls back to Qwen Flash when Vertex is off
    const visionVertexOff = selectModelFromList(vertexOffModels, {
      kind: "llm",
      preferredCodes: DEFAULT_VISION_LLM_PRIORITY,
    });
    expect(visionVertexOff?.code).toBe("llm-qwen-flash");

    // Prompt Expander & Support Chat fall back to Gemini Flash Lite when Alibaba is off
    const expanderAlibabaOff = selectModelFromList(alibabaOffModels, {
      kind: "llm",
      preferredCodes: DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY,
    });
    expect(expanderAlibabaOff?.code).toBe("llm-gemini-flash-lite");

    const supportAlibabaOff = selectModelFromList(alibabaOffModels, {
      kind: "llm",
      preferredCodes: DEFAULT_SUPPORT_LLM_PRIORITY,
    });
    expect(supportAlibabaOff?.code).toBe("llm-gemini-flash-lite");

    // Video picker never leaks video-lipsync even when both Vertex & Alibaba are off
    const onlyElevenModels = mockEffectiveModels({ vertex: false, alibaba: false, elevenlabs: true, nexabot: false });
    const noVideo = selectModelFromList(onlyElevenModels, {
      kind: "video",
      allowedModelCodes: creatorLimits.allowedModelCodes,
      preferredCodes: DEFAULT_VIDEO_DRAFT_PRIORITY,
      predicate: (m) => m.code !== "video-lipsync" && !m.capabilities.requiresVideoInput,
    });
    expect(noVideo).toBeNull();

    // Only NexaBot ON: Prompt Expander & Support Chat fall back to llm-nexabot-chat, Vision LLM stays null (strict supportsVision)
    const onlyNexabotModels = mockEffectiveModels({ vertex: false, alibaba: false, elevenlabs: false, nexabot: true });
    expect(
      selectModelFromList(onlyNexabotModels, {
        kind: "llm",
        preferredCodes: DEFAULT_SUPPORT_LLM_PRIORITY,
      })?.code,
    ).toBe("llm-nexabot-chat");
    expect(
      selectModelFromList(onlyNexabotModels, {
        kind: "llm",
        preferredCodes: DEFAULT_VISION_LLM_PRIORITY,
        predicate: (m) => m.capabilities.supportsVision === true,
      }),
    ).toBeNull();
  });

  it("shares Explorer 1/mo preview-video cap across Vertex <-> Alibaba <-> NexaBot fallback toggles without affecting paid plans", () => {
    const vertexOff: ProviderAvailabilityMap = { vertex: false, alibaba: true, elevenlabs: true, nexabot: false };
    const adjustedExplorer = applyProviderFallbacksToPlanLimits(explorerLimits, vertexOff);

    // Used 1 Veo preview while Vertex was ON -> toggling Vertex OFF counts it against video-happywan-draft too!
    const usedVeo = new Map([["video-preview-4s", 1]]);
    expect(resolveEffectiveModelMonthlyUsage(EXPLORER_FALLBACK_VIDEO_MODEL, adjustedExplorer, usedVeo)).toBe(1);

    // Used 1 HappyWan fallback while Vertex was OFF -> toggling Vertex back ON counts it against video-preview-4s too!
    const usedFallback = new Map([[EXPLORER_FALLBACK_VIDEO_MODEL, 1]]);
    expect(resolveEffectiveModelMonthlyUsage("video-preview-4s", explorerLimits, usedFallback)).toBe(1);

    // Used 1 Veo preview -> Vertex+Alibaba OFF + NexaBot ON counts it against video-nexabot-omni too!
    const onlyNexaExplorer = applyProviderFallbacksToPlanLimits(explorerLimits, {
      vertex: false,
      alibaba: false,
      elevenlabs: false,
      nexabot: true,
    });
    expect(resolveEffectiveModelMonthlyUsage("video-nexabot-omni", onlyNexaExplorer, usedVeo)).toBe(1);

    // Paid Starter plan has no preview cap -> counts each model independently
    expect(resolveEffectiveModelMonthlyUsage(EXPLORER_FALLBACK_VIDEO_MODEL, starterLimits, usedVeo)).toBe(0);
  });

  it("computes dynamic active model counts per plan accurately as providers toggle", () => {
    const allOnAvail: ProviderAvailabilityMap = { vertex: true, alibaba: true, elevenlabs: true, nexabot: false };
    const vertexOffAvail: ProviderAvailabilityMap = { vertex: false, alibaba: true, elevenlabs: true, nexabot: false };
    const allOffAvail: ProviderAvailabilityMap = { vertex: false, alibaba: false, elevenlabs: false, nexabot: false };

    const allOnSet = new Set(mockEffectiveModels(allOnAvail).map((m) => m.code));
    const vertexOffSet = new Set(mockEffectiveModels(vertexOffAvail).map((m) => m.code));

    const allOnLimits = applyProviderFallbacksToPlanLimits(explorerLimits, allOnAvail);
    const vertexOffLimits = applyProviderFallbacksToPlanLimits(explorerLimits, vertexOffAvail);
    const allOffLimits = applyProviderFallbacksToPlanLimits(explorerLimits, allOffAvail);

    const allOnCodes = listEffectiveModelCodesForPlan(allOnLimits.allowedModelCodes, allOnSet);
    const vertexOffCodes = listEffectiveModelCodesForPlan(vertexOffLimits.allowedModelCodes, vertexOffSet);
    const allOffCodes = listEffectiveModelCodesForPlan(allOffLimits.allowedModelCodes, new Set());

    expect(allOnCodes).toContain("video-preview-4s");
    expect(allOnCodes).not.toContain("video-happywan-draft");
    expect(vertexOffCodes).not.toContain("video-preview-4s");
    expect(vertexOffCodes).toContain("video-happywan-draft");
    expect(vertexOffCodes.length).toBeLessThan(allOnCodes.length);
    expect(allOffCodes).toEqual([]);
  });
});
