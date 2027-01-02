import { z } from "zod";
import { cameraAngleModes, cameraAnglePresets } from "@/modules/story/camera-angles";
import {
  allModelCodes,
  aspectRatios,
  audioAssetCategories,
  modelRegistryByCode,
  resolveEffectiveDurationSeconds,
  type ModelCapabilities,
} from "./model-registry";

export const modelCodes = allModelCodes as unknown as readonly [string, ...string[]];
export const imageSize = 768;

export const generationModels: Record<
  string,
  {
    version: number;
    kind: "image" | "video" | "llm" | "audio";
    credits: number;
    referenceImages: number;
    minReferences: number;
    maxReferences: number;
    bytes: number;
    durationSeconds?: number;
    language?: "en" | "id";
    displayName: string;
    tier: "draft" | "standard" | "premium";
  }
> = Object.fromEntries(
  Array.from(modelRegistryByCode.entries()).map(([code, entry]) => [
    code,
    {
      version: entry.version,
      kind: entry.kind,
      credits: entry.credits,
      referenceImages: entry.capabilities.minReferences ?? 0,
      minReferences: entry.capabilities.minReferences ?? 0,
      maxReferences: entry.capabilities.maxReferences ?? 0,
      bytes: entry.capabilities.estimatedBytes ?? 2_500_000,
      durationSeconds: entry.capabilities.durationSeconds,
      language: entry.capabilities.language,
      displayName: entry.displayName,
      tier: entry.tier,
    },
  ]),
);

export function isPremiumModel(modelCode: string) {
  return modelRegistryByCode.get(modelCode)?.tier === "premium";
}

export type GenerationPricingOptions = {
  durationSeconds?: number;
  videoReferenceSeconds?: number;
  resolution?: string;
  generateAudio?: boolean;
  capabilities?: ModelCapabilities;
  dialogueInputs?: ReadonlyArray<{ text: string }>;
  catalogUnitCostMicroUsd?: number | null;
};

/**
 * Single source of truth for dynamic parameter-based credit and micro-USD cost estimation
 * across image (1K/2K/4K), video (duration × resolution × audio + video refs + lipsync duration),
 * audio (chars / 30s blocks / minutes), and LLM models.
 */
export function generationPricingEstimate(
  modelCode: string,
  text = "",
  unitCredits?: number,
  options?: GenerationPricingOptions,
): { credits: number; estimatedCostMicroUsd: number } {
  const entry = modelRegistryByCode.get(modelCode);
  const baseCredits = unitCredits ?? entry?.credits ?? 1;
  const baseCost = options?.catalogUnitCostMicroUsd ?? entry?.estimatedCostMicroUsd ?? baseCredits * 3_500;
  const caps = options?.capabilities ?? entry?.capabilities;

  if (entry?.kind === "image") {
    const resKey = (options?.resolution ?? caps?.resolution ?? "1K").toUpperCase();
    const tier = caps?.resolutionPricing?.[resKey];
    if (tier) {
      const creditScale = entry.credits > 0 ? baseCredits / entry.credits : 1;
      return {
        credits: Math.max(1, Math.ceil(tier.credits * creditScale)),
        estimatedCostMicroUsd: tier.costMicroUsd,
      };
    }
    return { credits: baseCredits, estimatedCostMicroUsd: baseCost };
  }

  if (entry?.kind === "audio") {
    const op = caps?.operation ?? "tts";
    let multiplier = 1;
    if (op === "tts") {
      multiplier = Math.max(1, Math.ceil(Array.from(text).length / 1000));
    } else if (op === "dialogue") {
      const combined = options?.dialogueInputs?.length
        ? options.dialogueInputs.map((l) => l.text).join(" ")
        : text;
      multiplier = Math.max(1, Math.ceil(Array.from(combined).length / 1000));
    } else if (op === "music") {
      const blockSec = caps?.creditsPerBlockSeconds ?? 30;
      const dur = resolveEffectiveDurationSeconds(caps ?? {}, options?.durationSeconds);
      multiplier = Math.max(1, Math.ceil(dur / blockSec));
    } else if (
      op === "audio_isolation"
      || op === "voice_changer"
      || op === "dubbing"
      || op === "stt"
      || op === "stem_separation"
      || op === "video_to_music"
    ) {
      const durSec = options?.durationSeconds ?? 60;
      multiplier = Math.max(1, Math.ceil(durSec / 60));
    }
    return {
      credits: baseCredits * multiplier,
      estimatedCostMicroUsd: baseCost * multiplier,
    };
  }

  if (entry?.kind === "video") {
    if (caps?.flatPerGeneration) {
      return { credits: baseCredits, estimatedCostMicroUsd: baseCost };
    }

    // Per-second video+audio processing (e.g. ElevenLabs Lip Sync v1: 14 cr/s, min 5s)
    if (caps?.requiresVideoInput && caps?.creditsPerSecond) {
      const minSec = caps.minBillableSeconds ?? 5;
      const billableSec = Math.max(minSec, Math.ceil(options?.durationSeconds ?? minSec));
      const creditScale = entry.credits > 0 ? baseCredits / entry.credits : 1;
      const credits = Math.max(1, Math.ceil(billableSec * caps.creditsPerSecond * creditScale));
      const costPerSec = caps.costMicroUsdPerSecond ?? Math.round(baseCost / minSec);
      return { credits, estimatedCostMicroUsd: Math.round(billableSec * costPerSec) };
    }

    const effectiveDuration = resolveEffectiveDurationSeconds(caps ?? {}, options?.durationSeconds);
    const refVideoSec = caps?.chargesVideoReferenceSeconds
      ? Math.max(0, Math.ceil(options?.videoReferenceSeconds ?? 0))
      : 0;
    const totalBillableSec = effectiveDuration + refVideoSec;

    const requestedRes = (options?.resolution ?? caps?.resolution ?? "720p").toLowerCase();
    const resMap = caps?.videoRateByResolution;
    const rate = resMap?.[requestedRes]
      ?? resMap?.[caps?.resolution?.toLowerCase() ?? ""]
      ?? (resMap ? Object.values(resMap)[0] : undefined);

    if (rate) {
      const withAudio = Boolean(options?.generateAudio && caps?.supportsNativeAudio && rate.audioCreditsPerSecond);
      const cps = withAudio ? rate.audioCreditsPerSecond! : rate.creditsPerSecond;
      const costPs = withAudio && rate.audioCostMicroUsdPerSecond
        ? rate.audioCostMicroUsdPerSecond
        : rate.costMicroUsdPerSecond;
      const creditScale = entry.credits > 0 ? baseCredits / entry.credits : 1;
      return {
        credits: Math.max(1, Math.ceil(totalBillableSec * cps * creditScale)),
        estimatedCostMicroUsd: Math.round(totalBillableSec * costPs),
      };
    }

    const defaultDuration = caps?.durationSpec?.defaultSeconds ?? caps?.durationSeconds ?? 5;
    let credits = baseCredits;
    if (totalBillableSec !== defaultDuration && defaultDuration > 0) {
      credits = caps?.creditsPerSecond && caps.creditsPerSecond > 0
        ? Math.max(1, Math.ceil(totalBillableSec * caps.creditsPerSecond))
        : Math.max(1, Math.ceil((baseCredits * totalBillableSec) / defaultDuration));
    }
    const costScale = baseCredits > 0 ? credits / baseCredits : 1;
    return {
      credits,
      estimatedCostMicroUsd: Math.round(baseCost * costScale),
    };
  }

  return { credits: baseCredits, estimatedCostMicroUsd: baseCost };
}

export function generationCreditCost(
  modelCode: string,
  text = "",
  unitCredits?: number,
  options?: GenerationPricingOptions,
): number {
  return generationPricingEstimate(modelCode, text, unitCredits, options).credits;
}

export const imageModels = {
  "image-draft": generationModels["image-draft"],
  "image-reference": generationModels["image-reference"],
} as const;

export const generationFeatures = [
  "general",
  "character",
  "world",
  "place",
  "scene",
  "shot",
  "editor",
  "audio-lab",
  "trailer",
] as const;
export type GenerationFeature = (typeof generationFeatures)[number];

export const videoInputModes = [
  "start_frame",
  "start_end_frame",
  "reference_ingredients",
  "multi_angle_sequence",
  "text_only",
] as const;
export type VideoInputMode = (typeof videoInputModes)[number];

export const referenceRoleTypes = [
  "start_frame",
  "end_frame",
  "character_face",
  "character_wardrobe",
  "location_bg",
  "prop_detail",
  "style_anchor",
  "segment_anchor",
  "motion_video",
] as const;
export type ReferenceRoleType = (typeof referenceRoleTypes)[number];

export const referenceRoleBindingSchema = z.strictObject({
  assetId: z.uuid(),
  role: z.enum(referenceRoleTypes),
  label: z.string().trim().max(80).optional(),
  cutTimeSec: z.number().min(0).max(60).optional(),
});
export type ReferenceRoleBinding = z.infer<typeof referenceRoleBindingSchema>;

const generationParameters = z
  .strictObject({
    prompt: z.string().trim().max(2500).optional(),
    negativePrompt: z.string().trim().max(800).optional(),
    text: z.string().trim().min(1).max(5000).optional(),
    language: z.enum(["en", "id"]).optional(),
    voiceProfileCode: z.string().trim().max(80).optional(),
    feature: z.enum(generationFeatures).optional(),
    title: z.string().trim().max(120).optional(),
    folder: z.string().trim().max(80).optional(),
    aspectRatio: z.enum(aspectRatios).optional(),
    durationSeconds: z.number().int().min(1).max(180).optional(),
    resolution: z.enum(["480p", "720p", "1080p", "1K", "2K", "4K"]).optional(),
    endReferenceId: z.uuid().optional(),
    audioReferenceId: z.uuid().optional(),
    videoReferenceId: z.uuid().optional(),
    videoInputMode: z.enum(videoInputModes).optional(),
    referenceRoles: z.array(referenceRoleBindingSchema).max(14).optional(),
    audioMode: z.enum(["silent", "diegetic_only", "diegetic_and_dialogue", "full_score"]).optional(),
    facePatchBox: z.strictObject({
      sourceAssetId: z.uuid(),
      x: z.number().int().min(0),
      y: z.number().int().min(0),
      size: z.number().int().min(32),
      featherPx: z.number().int().min(4).max(96).optional(),
    }).optional(),
    zeroDriftComposite: z.boolean().optional(),
    dialogueId: z.uuid().optional(),
    dialogueRevision: z.number().int().positive().optional(),
    voiceSpeed: z.number().min(0.7).max(1.2).optional(),
    voiceStability: z.number().min(0).max(1).optional(),
    voiceSimilarityBoost: z.number().min(0).max(1).optional(),
    voiceStyle: z.number().min(0).max(1).optional(),
    voiceSpeakerBoost: z.boolean().optional(),
    voiceProfileVersionId: z.uuid().optional(),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
    generateAudio: z.boolean().optional(),
    enhanceVisualPromptEn: z.boolean().optional(),
    relayFromShotId: z.uuid().optional(),
    continuityWeave: z.string().trim().max(1200).optional(),
    characterVersionId: z.uuid().optional(),
    locationVersionId: z.uuid().optional(),
    worldRecordId: z.uuid().optional(),
    storyId: z.uuid().optional(),
    sceneId: z.uuid().optional(),
    targetSlot: z.string().trim().max(24).optional(),
    customLookIndex: z.number().int().min(0).max(47).optional(),
    audioCategory: z.enum(audioAssetCategories).optional(),
    loop: z.boolean().optional(),
    promptInfluence: z.number().min(0).max(1).optional(),
    forceInstrumental: z.boolean().optional(),
    lyricsText: z.string().trim().max(3000).optional(),
    dialogueInputs: z.array(z.strictObject({
      text: z.string().trim().min(1).max(1000),
      voiceId: z.string().trim().min(1).max(80).default("default"),
      speaker: z.string().trim().max(80).optional(),
    })).min(1).max(20).optional(),
    targetLanguage: z.string().trim().min(2).max(16).optional(),
    sourceLanguage: z.string().trim().min(2).max(16).optional(),
    voiceDescription: z.string().trim().min(10).max(1000).optional(),
    sampleText: z.string().trim().min(10).max(500).optional(),
    removeBackgroundNoise: z.boolean().optional(),
    stemVariation: z.enum(["two_stems_v1", "six_stems_v1"]).optional(),
    autoMode: z.boolean().optional(),
    cameraAngleMode: z.enum(cameraAngleModes).optional(),
    cameraAngle: z.enum(cameraAnglePresets).nullable().optional(),
    previewMode: z.enum(["animatic_sheet", "draft_motion"]).optional(),
    sheetLayout: z.strictObject({
      cols: z.number().int().min(1).max(4),
      rows: z.number().int().min(1).max(3),
      shotIds: z.array(z.uuid()).max(8).optional(),
      lookIndices: z.array(z.number().int().min(0).max(47)).max(6).optional(),
      propIds: z.array(z.uuid()).max(8).optional(),
      panelCount: z.number().int().min(1).max(8).optional(),
      panelLabels: z.array(z.string().trim().min(1).max(60)).max(8).optional(),
    }).optional(),
    accessoryItems: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
    locationMultiAngle: z.boolean().optional(),
    sheetMode: z.enum(["headless_3panel", "classic_turnaround"]).optional(),
    organicRealism: z.boolean().optional(),
    videoReferenceIds: z.array(z.uuid()).max(4).optional(),
    audioReferenceIds: z.array(z.uuid()).max(4).optional(),
    inpaintMaskAssetId: z.uuid().optional(),
    collageMode: z.boolean().optional(),
    contactShotLead: z.boolean().optional(),
    multiTakeBatchId: z.string().trim().max(64).optional(),
    autoChunkPlan: z.strictObject({
      segmentsSeconds: z.array(z.number().int().min(2).max(45)).min(1).max(8),
      currentIndex: z.number().int().min(0).max(7),
      shotId: z.uuid(),
    }).optional(),
    grayClayStep: z.enum(["clay", "textured"]).optional(),
  })
  .refine((parameters) => {
    if (parameters.text) return true;
    if (parameters.prompt && parameters.prompt.trim().length > 0) return true;
    if (parameters.voiceDescription) return true;
    if (parameters.dialogueInputs?.length) return true;
    if (parameters.videoReferenceId && parameters.audioReferenceId) return true;
    if (parameters.audioReferenceId || parameters.videoReferenceId) return true;
    return Boolean(
      parameters.characterVersionId
      || parameters.locationVersionId
      || parameters.worldRecordId
      || parameters.storyId
      || parameters.sceneId
      || parameters.targetSlot,
    );
  }, { message: "Provide a prompt, text, audio/video source, or linked creative entity for context." });

export const quoteInput = z
  .strictObject({
    universeId: z.uuid(),
    shotId: z.uuid().optional(),
    modelCode: z.string().trim().min(1).max(40).refine((code) => modelRegistryByCode.has(code), {
      message: "Unknown AI model code.",
    }),
    kind: z.enum(["image", "video", "audio", "llm"]),
    providerProcessingAccepted: z.literal(true).optional(),
    parameters: generationParameters,
    referenceVersionIds: z.array(z.uuid()).max(14).default([]),
    referenceSelection: z.enum(["manual", "auto"]).optional(),
  })
  .refine(
    (input) => {
      const model = modelRegistryByCode.get(input.modelCode);
      if (!model || model.kind === "llm" || model.capabilities.operation === "stt") return false;
      const minRefs = model.capabilities.minReferences ?? 0;
      const maxRefs = model.capabilities.maxReferences ?? 0;
      const supportedRatios = model.capabilities.supportedAspectRatios;
      const ratioOk =
        !input.parameters.aspectRatio
        || !supportedRatios
        || supportedRatios.includes(input.parameters.aspectRatio);
      const videoRefOk = !model.capabilities.requiresVideoInput || Boolean(input.parameters.videoReferenceId);
      const audioRefOk = !model.capabilities.requiresAudioInput || Boolean(input.parameters.audioReferenceId);
      const op = model.capabilities.operation;
      const audioTextRequired =
        model.kind === "audio"
        && (op === "tts" || op === "sfx" || op === "music" || op === "nexabot_voice" || op === "nexabot_sfx" || op === "nexabot_music");
      const audioTextOk = !audioTextRequired
        || (op === "tts" || op === "nexabot_voice"
          ? Boolean(input.parameters.text)
          : Boolean(input.parameters.text || input.parameters.prompt));
      const dialogueOk = op !== "dialogue" || Boolean(input.parameters.dialogueInputs?.length || input.parameters.text);
      const dubbingOk = op !== "dubbing" || Boolean(input.parameters.audioReferenceId || input.parameters.videoReferenceId);
      const voiceDesignOk = op !== "voice_design" || Boolean(input.parameters.voiceDescription || input.parameters.prompt || input.parameters.text);
      const langOk = !input.parameters.language
        || (model.kind === "audio" && (!model.capabilities.language || input.parameters.language === model.capabilities.language));
      const resOk = !input.parameters.resolution
        || !model.capabilities.supportedResolutions
        || model.capabilities.supportedResolutions.includes(input.parameters.resolution);
      return (
        input.kind === model.kind
        && (input.referenceSelection === "auto" || input.referenceVersionIds.length >= minRefs)
        && input.referenceVersionIds.length <= maxRefs
        && ratioOk
        && resOk
        && videoRefOk
        && audioRefOk
        && audioTextOk
        && dialogueOk
        && dubbingOk
        && voiceDesignOk
        && (model.kind === "audio" || !input.parameters.text)
        && langOk
      );
    },
    { path: ["modelCode"], message: "Model, input kind, aspect ratio, resolution, language, or reference count is invalid." },
  );

export const jobInput = z.strictObject({
  quoteId: z.uuid(),
  acknowledgedWarningIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(128).default([]),
});

export const idempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
export const pageInput = z.object({
  universeId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  storyId: z.uuid().optional(),
  characterVersionId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const statuses = [
  "QUEUED",
  "PROCESSING",
  "SAVING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "RECONCILIATION",
] as const;
export const terminalStatuses = new Set<string>(["COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION"]);

export const jobProviderEnum = z.enum([
  "mock",
  "elevenlabs",
  "vertex",
  "alibaba",
  "nexabot",
  // Legacy read compatibility only for historical rows; never generated for new jobs.
  "openrouter",
  "direct",
]);

export const jobView = z.object({
  id: z.uuid(),
  universeId: z.uuid(),
  status: z.enum(statuses),
  modelCode: z.string(),
  creditAmount: z.number(),
  creditsReserved: z.number(),
  cancelRequestedAt: z.string().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  assetId: z.uuid().nullable(),
  provider: jobProviderEnum,
  generatedVoiceId: z.string().nullable().optional(),
});
