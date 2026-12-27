export const modelKinds = ["image", "video", "llm", "audio"] as const;
export type ModelKind = (typeof modelKinds)[number];

export const modelProviders = ["fal", "openrouter", "openai", "anthropic", "google", "deepseek", "mock"] as const;
export type ModelProvider = (typeof modelProviders)[number];

export const modelTiers = ["draft", "standard", "premium"] as const;
export type ModelTier = (typeof modelTiers)[number];

export const aspectRatios = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
export type AspectRatio = (typeof aspectRatios)[number];

export type EndFrameParamName = "tail_image_url" | "end_image_url" | "last_frame_url";

export type ModelDurationSpec = {
  mode: "enum" | "range";
  allowedSeconds?: readonly number[];
  minSeconds: number;
  maxSeconds: number;
  stepSeconds?: number;
  defaultSeconds: number;
  wireType: "string" | "number";
  supportsAutoSplit: boolean;
};

export type ModelCapabilities = {
  minReferences?: number;
  maxReferences?: number;
  supportedAspectRatios?: readonly AspectRatio[];
  durationSeconds?: number;
  durationSpec?: ModelDurationSpec;
  creditsPerSecond?: number;
  endFrameParam?: EndFrameParamName | null;
  requiresVideoInput?: boolean;
  requiresAudioInput?: boolean;
  supportsAudioInput?: boolean;
  supportsNativeAudio?: boolean;
  supportsNegativePrompt?: boolean;
  language?: "en" | "id";
  maxInputChars?: number;
  maxOutputTokens?: number;
  estimatedBytes?: number;
  resolution?: string;
  supportedResolutions?: readonly string[];
  avatarMode?: boolean;
  syncSource?: "static" | "fal_openapi" | "admin_override";
  lastSyncedAt?: string;
};

export type ModelRegistryEntry = {
  code: string;
  version: number;
  kind: ModelKind;
  displayName: string;
  provider: ModelProvider;
  endpoint: string;
  tier: ModelTier;
  credits: number;
  estimatedCostMicroUsd: number;
  sortOrder: number;
  capabilities: ModelCapabilities;
};

export const MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT = 4_200; // $0.0042 / credit

export const modelRegistry: readonly ModelRegistryEntry[] = [
  // IMAGE
  {
    code: "image-draft",
    version: 1,
    kind: "image",
    displayName: "FLUX.1 Schnell (Draft)",
    provider: "fal",
    endpoint: "fal-ai/flux/schnell",
    tier: "draft",
    credits: 2,
    estimatedCostMicroUsd: 3_000,
    sortOrder: 10,
    capabilities: {
      minReferences: 0,
      maxReferences: 0,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 2_500_000,
      resolution: "1MP",
      syncSource: "static",
    },
  },
  {
    code: "image-gpt-mini",
    version: 1,
    kind: "image",
    displayName: "GPT Image 1 Mini",
    provider: "fal",
    endpoint: "fal-ai/gpt-image-1-mini",
    tier: "draft",
    credits: 6,
    estimatedCostMicroUsd: 20_000,
    sortOrder: 20,
    capabilities: {
      minReferences: 0,
      maxReferences: 2,
      supportedAspectRatios: ["1:1", "16:9", "9:16"],
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 4_000_000,
      resolution: "1K",
      syncSource: "static",
    },
  },
  {
    code: "image-reference",
    version: 1,
    kind: "image",
    displayName: "Nano Banana Edit",
    provider: "fal",
    endpoint: "fal-ai/nano-banana/edit",
    tier: "standard",
    credits: 10,
    estimatedCostMicroUsd: 39_800,
    sortOrder: 30,
    capabilities: {
      minReferences: 1,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 4_500_000,
      resolution: "1K",
      syncSource: "static",
    },
  },
  {
    code: "image-gpt-1-5",
    version: 1,
    kind: "image",
    displayName: "GPT Image 1.5",
    provider: "fal",
    endpoint: "fal-ai/gpt-image-1.5",
    tier: "premium",
    credits: 20,
    estimatedCostMicroUsd: 55_000,
    sortOrder: 40,
    capabilities: {
      minReferences: 0,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16"],
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 12_000_000,
      resolution: "1.5K",
      syncSource: "static",
    },
  },
  {
    code: "image-premium",
    version: 1,
    kind: "image",
    displayName: "Nano Banana 2 Pro",
    provider: "fal",
    endpoint: "fal-ai/nano-banana-2/edit",
    tier: "premium",
    credits: 20,
    estimatedCostMicroUsd: 65_000,
    sortOrder: 50,
    capabilities: {
      minReferences: 1,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 12_000_000,
      resolution: "1K",
      syncSource: "static",
    },
  },

  // VIDEO
  {
    code: "video-seedance-lite-5s",
    version: 1,
    kind: "video",
    displayName: "Seedance 1.0 Lite (480p · Dynamic)",
    provider: "fal",
    endpoint: "fal-ai/bytedance/seedance/v1/lite/image-to-video",
    tier: "draft",
    credits: 25,
    estimatedCostMicroUsd: 100_000,
    sortOrder: 110,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 5,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 5,
      endFrameParam: "end_image_url",
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 60_000_000,
      resolution: "480p",
      supportedResolutions: ["480p"],
      syncSource: "static",
    },
  },
  {
    code: "video-5s",
    version: 2,
    kind: "video",
    displayName: "Kling 2.5 Turbo Standard (5s / Dynamic)",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v2.5-turbo/standard/image-to-video",
    tier: "standard",
    credits: 50,
    estimatedCostMicroUsd: 210_000,
    sortOrder: 120,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      durationSeconds: 5,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 5,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 10,
      endFrameParam: "tail_image_url",
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 100_000_000,
      resolution: "720p",
      syncSource: "static",
    },
  },
  {
    code: "video-10s",
    version: 2,
    kind: "video",
    displayName: "Kling 2.5 Turbo Standard (10s)",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v2.5-turbo/standard/image-to-video",
    tier: "standard",
    credits: 100,
    estimatedCostMicroUsd: 420_000,
    sortOrder: 130,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      durationSeconds: 10,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 10,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 10,
      endFrameParam: "tail_image_url",
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "720p",
      syncSource: "static",
    },
  },
  {
    code: "video-seedance-pro-5s",
    version: 1,
    kind: "video",
    displayName: "Seedance Pro (720p · Dynamic)",
    provider: "fal",
    endpoint: "fal-ai/bytedance/seedance/v1/pro/image-to-video",
    tier: "premium",
    credits: 75,
    estimatedCostMicroUsd: 300_000,
    sortOrder: 140,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 5,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 15,
      endFrameParam: "end_image_url",
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 120_000_000,
      resolution: "720p",
      supportedResolutions: ["720p"],
      syncSource: "static",
    },
  },
  {
    code: "video-omni-5s",
    version: 1,
    kind: "video",
    displayName: "OmniHuman v2 Lip-Sync Avatar",
    provider: "fal",
    endpoint: "fal-ai/bytedance/omnihuman/v2",
    tier: "premium",
    credits: 130,
    estimatedCostMicroUsd: 525_000,
    sortOrder: 150,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: false,
      },
      creditsPerSecond: 26,
      supportsAudioInput: true,
      requiresAudioInput: true,
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 120_000_000,
      resolution: "720p",
      avatarMode: true,
      syncSource: "static",
    },
  },
  {
    code: "video-lipsync",
    version: 1,
    kind: "video",
    displayName: "LatentSync AI Lip Sync",
    provider: "fal",
    endpoint: "fal-ai/latentsync",
    tier: "standard",
    credits: 50,
    estimatedCostMicroUsd: 200_000,
    sortOrder: 155,
    capabilities: {
      minReferences: 0,
      maxReferences: 0,
      requiresVideoInput: true,
      requiresAudioInput: true,
      supportsAudioInput: true,
      durationSeconds: 5,
      supportsNegativePrompt: false,
      maxInputChars: 500,
      estimatedBytes: 120_000_000,
      resolution: "720p",
      avatarMode: true,
      syncSource: "static",
    },
  },
  {
    code: "video-premium-5s",
    version: 1,
    kind: "video",
    displayName: "Kling 3.0 Standard (5s / Dynamic)",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v3/standard/image-to-video",
    tier: "premium",
    credits: 100,
    estimatedCostMicroUsd: 420_000,
    sortOrder: 160,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      durationSeconds: 5,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 5,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 20,
      endFrameParam: "end_image_url",
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 100_000_000,
      resolution: "1080p",
      syncSource: "static",
    },
  },
  {
    code: "video-veo-fast-8s",
    version: 1,
    kind: "video",
    displayName: "Veo 3.1 Fast (4s–8s)",
    provider: "fal",
    endpoint: "fal-ai/veo3.1/fast/image-to-video",
    tier: "premium",
    credits: 200,
    estimatedCostMicroUsd: 800_000,
    sortOrder: 165,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16"],
      durationSeconds: 8,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [4, 6, 8],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 8,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 25,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "static",
    },
  },
  {
    code: "video-premium-10s",
    version: 1,
    kind: "video",
    displayName: "Kling 3.0 Standard (10s)",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v3/standard/image-to-video",
    tier: "premium",
    credits: 200,
    estimatedCostMicroUsd: 840_000,
    sortOrder: 170,
    capabilities: {
      minReferences: 1,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      durationSeconds: 10,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [5, 10],
        minSeconds: 5,
        maxSeconds: 10,
        defaultSeconds: 10,
        wireType: "string",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 20,
      endFrameParam: "end_image_url",
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "1080p",
      syncSource: "static",
    },
  },

  // LLM (Storyboard, Scene Blueprint, Prompt Assist)
  {
    code: "llm-deepseek-v3",
    version: 1,
    kind: "llm",
    displayName: "DeepSeek V3",
    provider: "openrouter",
    endpoint: "deepseek/deepseek-chat-v3",
    tier: "draft",
    credits: 1,
    estimatedCostMicroUsd: 3_300,
    sortOrder: 210,
    capabilities: { maxInputChars: 24_000, maxOutputTokens: 2048 },
  },
  {
    code: "llm-gemini-flash",
    version: 1,
    kind: "llm",
    displayName: "Gemini 2.5 Flash",
    provider: "openrouter",
    endpoint: "google/gemini-2.5-flash",
    tier: "draft",
    credits: 2,
    estimatedCostMicroUsd: 6_200,
    sortOrder: 220,
    capabilities: { maxInputChars: 32_000, maxOutputTokens: 2500 },
  },
  {
    code: "llm-gpt-mini",
    version: 1,
    kind: "llm",
    displayName: "GPT-5 Mini",
    provider: "openrouter",
    endpoint: "openai/gpt-5-mini",
    tier: "standard",
    credits: 2,
    estimatedCostMicroUsd: 5_000,
    sortOrder: 230,
    capabilities: { maxInputChars: 32_000, maxOutputTokens: 2500 },
  },
  {
    code: "llm-claude-haiku",
    version: 1,
    kind: "llm",
    displayName: "Claude Haiku 4.5",
    provider: "openrouter",
    endpoint: "anthropic/claude-haiku-4.5",
    tier: "standard",
    credits: 4,
    estimatedCostMicroUsd: 14_000,
    sortOrder: 240,
    capabilities: { maxInputChars: 32_000, maxOutputTokens: 2500 },
  },
  {
    code: "llm-gemini-pro",
    version: 1,
    kind: "llm",
    displayName: "Gemini 2.5 Pro",
    provider: "openrouter",
    endpoint: "google/gemini-2.5-pro",
    tier: "premium",
    credits: 8,
    estimatedCostMicroUsd: 32_000,
    sortOrder: 250,
    capabilities: { maxInputChars: 48_000, maxOutputTokens: 3500 },
  },
  {
    code: "llm-gpt-flagship",
    version: 1,
    kind: "llm",
    displayName: "GPT-4o / GPT-5",
    provider: "openrouter",
    endpoint: "openai/gpt-4o",
    tier: "premium",
    credits: 8,
    estimatedCostMicroUsd: 30_000,
    sortOrder: 260,
    capabilities: { maxInputChars: 48_000, maxOutputTokens: 3500 },
  },
  {
    code: "llm-claude-sonnet",
    version: 1,
    kind: "llm",
    displayName: "Claude Sonnet 4.5",
    provider: "openrouter",
    endpoint: "anthropic/claude-sonnet-4.5",
    tier: "premium",
    credits: 11,
    estimatedCostMicroUsd: 42_000,
    sortOrder: 270,
    capabilities: { maxInputChars: 48_000, maxOutputTokens: 4000 },
  },

  // AUDIO
  {
    code: "voice-en",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (EN)",
    provider: "fal",
    endpoint: "fal-ai/elevenlabs/tts/multilingual-v2",
    tier: "standard",
    credits: 25,
    estimatedCostMicroUsd: 100_000,
    sortOrder: 310,
    capabilities: { minReferences: 0, maxReferences: 0, language: "en", maxInputChars: 4000, estimatedBytes: 20_000_000 },
  },
  {
    code: "voice-id",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (ID)",
    provider: "fal",
    endpoint: "fal-ai/elevenlabs/tts/multilingual-v2",
    tier: "standard",
    credits: 25,
    estimatedCostMicroUsd: 100_000,
    sortOrder: 320,
    capabilities: { minReferences: 0, maxReferences: 0, language: "id", maxInputChars: 4000, estimatedBytes: 20_000_000 },
  },
  {
    code: "audio-whisper",
    version: 1,
    kind: "audio",
    displayName: "Whisper Large v3 (AI Auto Caption)",
    provider: "fal",
    endpoint: "fal-ai/whisper",
    tier: "standard",
    credits: 5,
    estimatedCostMicroUsd: 10_000,
    sortOrder: 330,
    capabilities: { minReferences: 0, maxReferences: 0, maxInputChars: 0, estimatedBytes: 15_000_000 },
  },
] as const;

export const allModelCodes = modelRegistry.map((m) => m.code);

export const modelRegistryByCode = new Map<string, ModelRegistryEntry>(
  modelRegistry.map((entry) => [entry.code, entry]),
);

export const defaultPlanAllowedModels = {
  explorer: [
    "image-draft",
    "image-gpt-mini",
    "video-seedance-lite-5s",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "voice-en",
    "voice-id",
  ],
  starter: [
    "image-draft",
    "image-gpt-mini",
    "image-reference",
    "video-seedance-lite-5s",
    "video-5s",
    "video-10s",
    "video-lipsync",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "llm-gpt-mini",
    "llm-claude-haiku",
    "voice-en",
    "voice-id",
    "audio-whisper",
  ],
  creator: [
    "image-draft",
    "image-gpt-mini",
    "image-reference",
    "image-gpt-1-5",
    "image-premium",
    "video-seedance-lite-5s",
    "video-5s",
    "video-10s",
    "video-seedance-pro-5s",
    "video-omni-5s",
    "video-lipsync",
    "video-premium-5s",
    "video-veo-fast-8s",
    "video-premium-10s",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "llm-gpt-mini",
    "llm-claude-haiku",
    "llm-gemini-pro",
    "llm-gpt-flagship",
    "voice-en",
    "voice-id",
    "audio-whisper",
  ],
  studio: [...allModelCodes],
} as const;

export function resolveEffectiveDurationSeconds(
  capabilities: ModelCapabilities,
  requestedSeconds?: number,
): number {
  const spec = capabilities.durationSpec;
  const fallback = spec?.defaultSeconds ?? capabilities.durationSeconds ?? 5;
  if (typeof requestedSeconds !== "number" || !Number.isFinite(requestedSeconds)) {
    return fallback;
  }
  const rounded = Math.round(requestedSeconds);
  if (!spec) {
    return capabilities.durationSeconds ?? rounded;
  }
  if (spec.mode === "enum" && spec.allowedSeconds && spec.allowedSeconds.length > 0) {
    const sorted = [...spec.allowedSeconds].sort((a, b) => a - b);
    if (sorted.includes(rounded)) return rounded;
    // Choose nearest allowed duration >= rounded, else clamp to max
    const ceilMatch = sorted.find((s) => s >= rounded);
    return ceilMatch ?? sorted[sorted.length - 1] ?? fallback;
  }
  const clamped = Math.max(spec.minSeconds, Math.min(spec.maxSeconds, rounded));
  const step = spec.stepSeconds && spec.stepSeconds > 0 ? spec.stepSeconds : 1;
  return spec.minSeconds + Math.round((clamped - spec.minSeconds) / step) * step;
}

/**
 * Splits a target shot duration into optimal chained video beats when it exceeds
 * the model's live max duration (e.g., 14s on a [5, 10] model -> [10, 5]).
 */
export function planVideoBeatSegments(
  targetDurationMs: number,
  capabilities: ModelCapabilities,
): {
  exceedsSingleClip: boolean;
  maxSingleSeconds: number;
  segmentsSeconds: number[];
  totalSeconds: number;
} {
  const targetSec = Math.max(1, Math.ceil(targetDurationMs / 1000));
  const spec = capabilities.durationSpec;
  const maxSingle = spec?.mode === "enum" && spec.allowedSeconds?.length
    ? Math.max(...spec.allowedSeconds) : spec?.maxSeconds ?? capabilities.durationSeconds ?? 5;
  if (targetSec <= maxSingle) {
    const single = resolveEffectiveDurationSeconds(capabilities, targetSec);
    return {
      exceedsSingleClip: false,
      maxSingleSeconds: maxSingle,
      segmentsSeconds: [single],
      totalSeconds: single,
    };
  }
  const segments: number[] = [];
  let remaining = targetSec;
  const maxSegments = 60; // maximum accepted target duration is 60 seconds
  while (remaining > 0 && segments.length < maxSegments) {
    const chunkTarget = Math.min(remaining, maxSingle);
    const chosen = resolveEffectiveDurationSeconds(capabilities, chunkTarget);
    segments.push(chosen);
    remaining -= chosen;
  }
  return {
    exceedsSingleClip: true,
    maxSingleSeconds: maxSingle,
    segmentsSeconds: segments,
    totalSeconds: segments.reduce((sum, s) => sum + s, 0),
  };
}

export function groupModelsByKind<T extends { kind: ModelKind }>(models: readonly T[]) {
  const groups: Record<ModelKind, T[]> = { image: [], video: [], llm: [], audio: [] };
  for (const model of models) {
    groups[model.kind].push(model);
  }
  return groups;
}

export function isModelCode(value: string): boolean {
  return modelRegistryByCode.has(value);
}

export function getModelRegistryEntry(code: string): ModelRegistryEntry | undefined {
  return modelRegistryByCode.get(code);
}
