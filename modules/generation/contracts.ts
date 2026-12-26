import { z } from "zod";
import {
  allModelCodes,
  aspectRatios,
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

export function generationCreditCost(
  modelCode: string,
  text = "",
  unitCredits?: number,
  options?: {
    durationSeconds?: number;
    generateAudio?: boolean;
    capabilities?: ModelCapabilities;
  },
) {
  const entry = modelRegistryByCode.get(modelCode);
  const base = unitCredits ?? entry?.credits ?? 1;
  if (entry?.kind === "audio") {
    return base * Math.max(1, Math.ceil(Array.from(text).length / 1000));
  }
  if (entry?.kind === "video") {
    const caps = options?.capabilities ?? entry.capabilities;
    const defaultDuration = caps.durationSpec?.defaultSeconds ?? caps.durationSeconds ?? 5;
    const effectiveDuration = resolveEffectiveDurationSeconds(caps, options?.durationSeconds);
    let credits = base;
    if (effectiveDuration !== defaultDuration && defaultDuration > 0) {
      if (caps.creditsPerSecond && caps.creditsPerSecond > 0) {
        credits = Math.max(1, Math.ceil(effectiveDuration * caps.creditsPerSecond));
      } else {
        credits = Math.max(1, Math.ceil((base * effectiveDuration) / defaultDuration));
      }
    }
    if (options?.generateAudio && caps.supportsNativeAudio) {
      credits = Math.ceil(credits * 1.5);
    }
    return credits;
  }
  return base;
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
] as const;
export type GenerationFeature = (typeof generationFeatures)[number];

const generationParameters = z
  .strictObject({
    prompt: z.string().trim().max(2000).optional(),
    negativePrompt: z.string().trim().max(800).optional(),
    text: z.string().trim().min(1).max(4000).optional(),
    language: z.enum(["en", "id"]).optional(),
    voiceProfileCode: z.string().trim().max(80).optional(),
    feature: z.enum(generationFeatures).optional(),
    title: z.string().trim().max(120).optional(),
    folder: z.string().trim().max(80).optional(),
    aspectRatio: z.enum(aspectRatios).optional(),
    durationSeconds: z.number().int().min(1).max(60).optional(),
    resolution: z.enum(["480p", "720p", "1080p"]).optional(),
    endReferenceId: z.uuid().optional(),
    audioReferenceId: z.uuid().optional(),
    videoReferenceId: z.uuid().optional(),
    dialogueId: z.uuid().optional(),
    dialogueRevision: z.number().int().positive().optional(),
    voiceSpeed: z.number().min(0.7).max(1.2).optional(),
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
  })
  .refine((parameters) => {
    if (parameters.text) return true;
    if (parameters.prompt && parameters.prompt.trim().length > 0) return true;
    if (parameters.videoReferenceId && parameters.audioReferenceId) return true;
    return Boolean(
      parameters.characterVersionId ||
        parameters.locationVersionId ||
        parameters.worldRecordId ||
        parameters.storyId ||
        parameters.sceneId ||
        parameters.targetSlot,
    );
  }, { message: "Provide a prompt, text, lip-sync media pair, or linked creative entity for context." });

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
    referenceVersionIds: z.array(z.uuid()).max(6).default([]),
    referenceSelection: z.enum(["manual", "auto"]).optional(),
  })
  .refine(
    (input) => {
      const model = modelRegistryByCode.get(input.modelCode);
      if (!model || model.kind === "llm" || model.code === "audio-whisper") return false;
      const minRefs = model.capabilities.minReferences ?? 0;
      const maxRefs = model.capabilities.maxReferences ?? 0;
      const supportedRatios = model.capabilities.supportedAspectRatios;
      const ratioOk =
        !input.parameters.aspectRatio
        || !supportedRatios
        || supportedRatios.includes(input.parameters.aspectRatio);
      const videoRefOk = !model.capabilities.requiresVideoInput || Boolean(input.parameters.videoReferenceId);
      const audioRefOk = !model.capabilities.requiresAudioInput || Boolean(input.parameters.audioReferenceId);
      return (
        input.kind === model.kind &&
        (input.referenceSelection === "auto" || input.referenceVersionIds.length >= minRefs) &&
        input.referenceVersionIds.length <= maxRefs &&
        ratioOk &&
        videoRefOk &&
        audioRefOk &&
        (model.kind !== "audio" || Boolean(input.parameters.text)) &&
        (model.kind === "audio" || !input.parameters.text) &&
        (!input.parameters.language ||
          (model.kind === "audio" && input.parameters.language === model.capabilities.language))
      );
    },
    { path: ["modelCode"], message: "Model, input kind, aspect ratio, language, or reference count is invalid." },
  );

export const jobInput = z.strictObject({
  quoteId: z.uuid(),
  acknowledgedWarningIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(128).default([]),
});

export const idempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
export const pageInput = z.object({
  universeId: z.uuid().optional(),
  cursor: z.uuid().optional(),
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
  provider: z.enum(["mock", "fal", "openrouter", "direct"]),
});
