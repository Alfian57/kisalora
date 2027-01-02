export const modelKinds = ["image", "video", "llm", "audio"] as const;
export type ModelKind = (typeof modelKinds)[number];

export const activeAiProviders = ["elevenlabs", "vertex", "alibaba", "nexabot"] as const;
export type ActiveAiProvider = (typeof activeAiProviders)[number];

export const llmSupportedProviders = ["vertex", "alibaba", "nexabot"] as const;
export type LlmSupportedProvider = (typeof llmSupportedProviders)[number];

export function isLlmSupportedProvider(value: string): value is LlmSupportedProvider {
  return value === "vertex" || value === "alibaba" || value === "nexabot";
}

export const PROVIDER_DISPLAY_NAMES: Readonly<Record<ActiveAiProvider, string>> = {
  elevenlabs: "ElevenLabs Creator",
  vertex: "Google Vertex AI",
  alibaba: "Alibaba Cloud Model Studio",
  nexabot: "NexaBot",
};

export const PROVIDER_SHORT_LABELS: Readonly<Record<ActiveAiProvider, string>> = {
  elevenlabs: "ElevenLabs",
  vertex: "Vertex AI",
  alibaba: "Alibaba",
  nexabot: "NexaBot",
};

export function getProviderDisplayName(provider: string | null | undefined, options?: { short?: boolean }): string {
  if (!provider) return "AI";
  if (provider === "mock") return "Mock";
  if (provider === "elevenlabs" || provider === "vertex" || provider === "alibaba" || provider === "nexabot") {
    return options?.short ? PROVIDER_SHORT_LABELS[provider] : PROVIDER_DISPLAY_NAMES[provider];
  }
  return provider;
}

export const modelProviders = ["elevenlabs", "vertex", "alibaba", "nexabot", "mock"] as const;
export type ModelProvider = (typeof modelProviders)[number];

export const modelTiers = ["draft", "standard", "premium"] as const;
export type ModelTier = (typeof modelTiers)[number];

export const aspectRatios = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
export type AspectRatio = (typeof aspectRatios)[number];

export const audioAssetCategories = [
  "voice",
  "sfx",
  "music",
  "dialogue",
  "dub",
  "isolated",
  "voice_change",
  "stems",
] as const;
export type AudioAssetCategory = (typeof audioAssetCategories)[number];

export type EndFrameParamName =
  | "end_frame"
  | "last_frame"
  | "end_image"
  | "tail_image_url"
  | "end_image_url"
  | "last_frame_url";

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

export type ModelOperation =
  | "vertex_image"
  | "alibaba_image"
  | "vertex_veo"
  | "vertex_omni"
  | "alibaba_video"
  | "vertex_llm"
  | "alibaba_llm"
  | "nexabot_premium_image"
  | "nexabot_premium_video"
  | "nexabot_omni_video"
  | "nexabot_voice"
  | "nexabot_sfx"
  | "nexabot_music"
  | "nexabot_llm"
  | "lipsync"
  | "tts"
  | "dialogue"
  | "sfx"
  | "music"
  | "video_to_music"
  | "stem_separation"
  | "stt"
  | "audio_isolation"
  | "voice_changer"
  | "voice_design"
  | "dubbing";

export type ResolutionPriceTier = {
  credits: number;
  costMicroUsd: number;
};

export type VideoResolutionRate = {
  creditsPerSecond: number;
  costMicroUsdPerSecond: number;
  audioCreditsPerSecond?: number;
  audioCostMicroUsdPerSecond?: number;
};

export type ModelCapabilities = {
  minReferences?: number;
  maxReferences?: number;
  supportedAspectRatios?: readonly AspectRatio[];
  durationSeconds?: number;
  durationSpec?: ModelDurationSpec;
  flatPerGeneration?: boolean;
  creditsPerSecond?: number;
  costMicroUsdPerSecond?: number;
  minBillableSeconds?: number;
  creditsPerBlockSeconds?: number;
  creditsPerMinute?: number;
  resolutionPricing?: Readonly<Record<string, ResolutionPriceTier>>;
  videoRateByResolution?: Readonly<Record<string, VideoResolutionRate>>;
  chargesVideoReferenceSeconds?: boolean;
  endFrameParam?: EndFrameParamName | null;
  requiresVideoInput?: boolean;
  requiresAudioInput?: boolean;
  supportsVideoReference?: boolean;
  supportsAudioInput?: boolean;
  supportsDrivingAudio?: boolean;
  supportsMaskInpaint?: boolean;
  supportsNativeAudio?: boolean;
  supportsNegativePrompt?: boolean;
  supportsLoop?: boolean;
  supportsInstrumentalToggle?: boolean;
  supportsVision?: boolean;
  supportsStructuredOutput?: boolean;
  allowWelcomeCredits?: boolean;
  hiddenFromGenericPicker?: boolean;
  language?: "en" | "id";
  maxInputChars?: number;
  maxOutputTokens?: number;
  estimatedBytes?: number;
  resolution?: string;
  supportedResolutions?: readonly string[];
  avatarMode?: boolean;
  operation?: ModelOperation;
  providerModelId?: string;
  secondaryProviderModelId?: string;
  audioCategory?: AudioAssetCategory;
  stemVariations?: readonly ("two_stems_v1" | "six_stems_v1")[];
  syncSource?: "static" | "provider_spec" | "admin_override";
  lastSyncedAt?: string;
};

export type ModelRegistryEntry = {
  code: string;
  version: number;
  kind: ModelKind;
  displayName: string;
  provider: ActiveAiProvider;
  endpoint: string;
  tier: ModelTier;
  credits: number;
  estimatedCostMicroUsd: number;
  sortOrder: number;
  capabilities: ModelCapabilities;
};

export const MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT = 4_200; // $0.0042 / credit

/**
 * Verified 4-provider model catalog (official provider pricing re-verified 2026-12-31 + opt-in NexaBot):
 * - Alibaba Cloud Model Studio (Singapore ap-southeast-1): 3 image, 2 video, 3 LLM
 * - Google Vertex AI: 2 image, 4 video, 3 LLM
 * - ElevenLabs Creator: 14 audio + 1 optional per-second lipsync
 * - NexaBot (opt-in, disabled by default): 1 image, 2 video, 1 LLM, 3 audio
 * Total: 40 active models (all <= $0.0042/cr ceiling; zero OpenRouter; zero ElevenLabs Flows).
 */
export const modelRegistry: readonly ModelRegistryEntry[] = [
  // ── IMAGE MODELS (6: 3 Alibaba + 2 Vertex Nano Banana + 1 Alibaba Pro) ──
  {
    code: "image-draft",
    version: 3,
    kind: "image",
    displayName: "Z-Image Turbo (Fast Draft)",
    provider: "alibaba",
    endpoint: "alibaba/image/z-image-turbo",
    tier: "draft",
    credits: 4,
    estimatedCostMicroUsd: 15_000,
    sortOrder: 10,
    capabilities: {
      operation: "alibaba_image",
      providerModelId: "z-image-turbo",
      minReferences: 0,
      maxReferences: 0,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 2500,
      estimatedBytes: 3_000_000,
      resolution: "1K",
      supportedResolutions: ["1K", "2K"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-wan-standard",
    version: 1,
    kind: "image",
    displayName: "Wan 2.7 Image (2K Sheets)",
    provider: "alibaba",
    endpoint: "alibaba/image/wan2.7-image",
    tier: "draft",
    credits: 7,
    estimatedCostMicroUsd: 27_500,
    sortOrder: 20,
    capabilities: {
      operation: "alibaba_image",
      providerModelId: "wan2.7-image",
      minReferences: 0,
      maxReferences: 9,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 3000,
      estimatedBytes: 5_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-qwen-text",
    version: 1,
    kind: "image",
    displayName: "Qwen-Image 3.0 (Typography & Edit)",
    provider: "alibaba",
    endpoint: "alibaba/image/qwen-image-3.0",
    tier: "standard",
    credits: 8,
    estimatedCostMicroUsd: 30_000,
    sortOrder: 30,
    capabilities: {
      operation: "alibaba_image",
      providerModelId: "qwen-image-3.0",
      minReferences: 0,
      maxReferences: 3,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 3000,
      estimatedBytes: 6_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-reference",
    version: 3,
    kind: "image",
    displayName: "Nano Banana 2.1 (Character Ref)",
    provider: "vertex",
    endpoint: "vertex/image/gemini-nano-banana-2.1",
    tier: "standard",
    credits: 9,
    estimatedCostMicroUsd: 34_000,
    sortOrder: 40,
    capabilities: {
      operation: "vertex_image",
      providerModelId: "gemini-nano-banana-2.1",
      minReferences: 1,
      maxReferences: 14,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 3500,
      estimatedBytes: 6_000_000,
      resolution: "1K",
      supportedResolutions: ["1K", "2K", "4K"],
      resolutionPricing: {
        "1K": { credits: 9, costMicroUsd: 34_000 },
        "2K": { credits: 13, costMicroUsd: 50_000 },
        "4K": { credits: 28, costMicroUsd: 113_000 },
      },
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-nano-banana-3",
    version: 1,
    kind: "image",
    displayName: "Nano Banana 3 (Studio & Mask Edit)",
    provider: "vertex",
    endpoint: "vertex/image/gemini-nano-banana-3",
    tier: "premium",
    credits: 14,
    estimatedCostMicroUsd: 50_000,
    sortOrder: 50,
    capabilities: {
      operation: "vertex_image",
      providerModelId: "gemini-nano-banana-3",
      minReferences: 0,
      maxReferences: 14,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      supportsMaskInpaint: true,
      allowWelcomeCredits: true,
      maxInputChars: 3500,
      estimatedBytes: 12_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K", "4K"],
      resolutionPricing: {
        "1K": { credits: 10, costMicroUsd: 34_000 },
        "2K": { credits: 14, costMicroUsd: 50_000 },
        "4K": { credits: 28, costMicroUsd: 113_000 },
      },
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-wan-pro",
    version: 1,
    kind: "image",
    displayName: "Wan 2.7 Image Pro (4K Multi-Edit)",
    provider: "alibaba",
    endpoint: "alibaba/image/wan2.7-image-pro",
    tier: "premium",
    credits: 19,
    estimatedCostMicroUsd: 75_000,
    sortOrder: 60,
    capabilities: {
      operation: "alibaba_image",
      providerModelId: "wan2.7-image-pro",
      minReferences: 0,
      maxReferences: 9,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      supportsMaskInpaint: true,
      allowWelcomeCredits: true,
      maxInputChars: 3500,
      estimatedBytes: 12_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K", "4K"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "image-nexabot-muse2",
    version: 1,
    kind: "image",
    displayName: "NexaVids 2.0 Image (Muse 2)",
    provider: "nexabot",
    endpoint: "nexabot/premium/nexavids-img",
    tier: "standard",
    credits: 3,
    estimatedCostMicroUsd: 7_000,
    sortOrder: 70,
    capabilities: {
      operation: "nexabot_premium_image",
      providerModelId: "nexavids",
      minReferences: 0,
      maxReferences: 10,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 3500,
      estimatedBytes: 8_000_000,
      resolution: "2K",
      supportedResolutions: ["2K"],
      syncSource: "provider_spec",
    },
  },

  // ── VIDEO MODELS (9: 4 Vertex + 2 Alibaba + 2 NexaBot + 1 ElevenLabs Lip Sync) ──
  {
    code: "video-preview-4s",
    version: 2,
    kind: "video",
    displayName: "Veo 3.1 Lite (Draft 720p · 4s)",
    provider: "vertex",
    endpoint: "vertex/video/veo-3.1-lite-generate-001",
    tier: "draft",
    credits: 29,
    estimatedCostMicroUsd: 120_000,
    sortOrder: 105,
    capabilities: {
      operation: "vertex_veo",
      providerModelId: "veo-3.1-lite-generate-001",
      minReferences: 0,
      maxReferences: 1,
      supportedAspectRatios: ["16:9", "9:16"],
      durationSeconds: 4,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [4, 6, 8],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 4,
        wireType: "number",
        supportsAutoSplit: false,
      },
      creditsPerSecond: 7.25,
      costMicroUsdPerSecond: 30_000,
      videoRateByResolution: {
        "720p": {
          creditsPerSecond: 7.25,
          costMicroUsdPerSecond: 30_000,
          audioCreditsPerSecond: 12,
          audioCostMicroUsdPerSecond: 50_000,
        },
        "1080p": {
          creditsPerSecond: 10,
          costMicroUsdPerSecond: 40_000,
          audioCreditsPerSecond: 20,
          audioCostMicroUsdPerSecond: 80_000,
        },
      },
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      allowWelcomeCredits: true,
      maxInputChars: 2000,
      estimatedBytes: 60_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-happywan-draft",
    version: 1,
    kind: "video",
    displayName: "HappyWan Multi-Ref (480p–1080p)",
    provider: "alibaba",
    endpoint: "alibaba/video/happywan",
    tier: "draft",
    credits: 50,
    estimatedCostMicroUsd: 206_500,
    sortOrder: 115,
    capabilities: {
      operation: "alibaba_video",
      providerModelId: "happywan",
      minReferences: 0,
      maxReferences: 12,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 2,
        maxSeconds: 45,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 10,
      costMicroUsdPerSecond: 41_300,
      videoRateByResolution: {
        "480p": { creditsPerSecond: 10, costMicroUsdPerSecond: 41_300 },
        "720p": { creditsPerSecond: 20, costMicroUsdPerSecond: 82_500 },
        "1080p": { creditsPerSecond: 40, costMicroUsdPerSecond: 165_000 },
      },
      chargesVideoReferenceSeconds: true,
      endFrameParam: "last_frame",
      supportsNativeAudio: true,
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsDrivingAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 140_000_000,
      resolution: "480p",
      supportedResolutions: ["480p", "720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-omni-flash",
    version: 1,
    kind: "video",
    displayName: "Gemini Omni 1.2 Flash (Native Audio)",
    provider: "vertex",
    endpoint: "vertex/video/gemini-omni-1.2-flash",
    tier: "standard",
    credits: 85,
    estimatedCostMicroUsd: 350_000,
    sortOrder: 125,
    capabilities: {
      operation: "vertex_omni",
      providerModelId: "gemini-omni-1.2-flash",
      minReferences: 0,
      maxReferences: 3,
      supportedAspectRatios: ["16:9", "9:16", "1:1"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 3,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 17,
      costMicroUsdPerSecond: 70_000,
      videoRateByResolution: {
        "720p": { creditsPerSecond: 17, costMicroUsdPerSecond: 70_000 },
        "1080p": { creditsPerSecond: 25, costMicroUsdPerSecond: 100_000 },
      },
      endFrameParam: "last_frame",
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 140_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-wan-standard",
    version: 1,
    kind: "video",
    displayName: "Wan 2.7 Production (2s–15s · Audio Sync)",
    provider: "alibaba",
    endpoint: "alibaba/video/wan2.7-i2v",
    tier: "standard",
    credits: 125,
    estimatedCostMicroUsd: 500_000,
    sortOrder: 135,
    capabilities: {
      operation: "alibaba_video",
      providerModelId: "wan2.7-i2v",
      secondaryProviderModelId: "wan2.7-t2v",
      minReferences: 0,
      maxReferences: 5,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 2,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 25,
      costMicroUsdPerSecond: 100_000,
      videoRateByResolution: {
        "720p": { creditsPerSecond: 25, costMicroUsdPerSecond: 100_000 },
        "1080p": { creditsPerSecond: 38, costMicroUsdPerSecond: 150_000 },
      },
      endFrameParam: "last_frame",
      supportsAudioInput: true,
      supportsDrivingAudio: true,
      avatarMode: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 150_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-nexabot-omni",
    version: 1,
    kind: "video",
    displayName: "NexaBot Omni Flash 1.2 (3–15s)",
    provider: "nexabot",
    endpoint: "nexabot/api/omni_flash",
    tier: "draft",
    credits: 6,
    estimatedCostMicroUsd: 20_000,
    sortOrder: 140,
    capabilities: {
      operation: "nexabot_omni_video",
      providerModelId: "omni_flash",
      minReferences: 0,
      maxReferences: 5,
      supportedAspectRatios: ["16:9", "9:16"],
      durationSeconds: 8,
      durationSpec: {
        mode: "range",
        minSeconds: 3,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 8,
        wireType: "number",
        supportsAutoSplit: true,
      },
      flatPerGeneration: true,
      supportsVideoReference: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 2500,
      estimatedBytes: 120_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-nexabot-muse2",
    version: 1,
    kind: "video",
    displayName: "NexaVids 2.0 · Muse 2 (4–30s)",
    provider: "nexabot",
    endpoint: "nexabot/premium/nexavids",
    tier: "standard",
    credits: 10,
    estimatedCostMicroUsd: 32_000,
    sortOrder: 145,
    capabilities: {
      operation: "nexabot_premium_video",
      providerModelId: "nexavids",
      minReferences: 0,
      maxReferences: 14,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 10,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 30,
        stepSeconds: 1,
        defaultSeconds: 10,
        wireType: "number",
        supportsAutoSplit: true,
      },
      flatPerGeneration: true,
      endFrameParam: "end_image",
      supportsVideoReference: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      allowWelcomeCredits: true,
      maxInputChars: 3500,
      estimatedBytes: 160_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-veo-fast-8s",
    version: 3,
    kind: "video",
    displayName: "Veo 3.1 Fast (4s–8s)",
    provider: "vertex",
    endpoint: "vertex/video/veo-3.1-fast-generate-001",
    tier: "premium",
    credits: 200,
    estimatedCostMicroUsd: 800_000,
    sortOrder: 155,
    capabilities: {
      operation: "vertex_veo",
      providerModelId: "veo-3.1-fast-generate-001",
      minReferences: 0,
      maxReferences: 3,
      supportedAspectRatios: ["16:9", "9:16"],
      durationSeconds: 8,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [4, 6, 8],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 8,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 20,
      costMicroUsdPerSecond: 80_000,
      videoRateByResolution: {
        "720p": {
          creditsPerSecond: 20,
          costMicroUsdPerSecond: 80_000,
          audioCreditsPerSecond: 25,
          audioCostMicroUsdPerSecond: 100_000,
        },
        "1080p": {
          creditsPerSecond: 20,
          costMicroUsdPerSecond: 80_000,
          audioCreditsPerSecond: 30,
          audioCostMicroUsdPerSecond: 120_000,
        },
      },
      endFrameParam: "last_frame",
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-veo-pro-8s",
    version: 2,
    kind: "video",
    displayName: "Veo 3.1 Studio (4s–8s · Cinema)",
    provider: "vertex",
    endpoint: "vertex/video/veo-3.1-generate-001",
    tier: "premium",
    credits: 400,
    estimatedCostMicroUsd: 1_600_000,
    sortOrder: 165,
    capabilities: {
      operation: "vertex_veo",
      providerModelId: "veo-3.1-generate-001",
      minReferences: 0,
      maxReferences: 3,
      supportedAspectRatios: ["16:9", "9:16"],
      durationSeconds: 8,
      durationSpec: {
        mode: "enum",
        allowedSeconds: [4, 6, 8],
        minSeconds: 4,
        maxSeconds: 8,
        defaultSeconds: 8,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 50,
      costMicroUsdPerSecond: 200_000,
      videoRateByResolution: {
        "720p": {
          creditsPerSecond: 50,
          costMicroUsdPerSecond: 200_000,
          audioCreditsPerSecond: 98,
          audioCostMicroUsdPerSecond: 400_000,
        },
        "1080p": {
          creditsPerSecond: 50,
          costMicroUsdPerSecond: 200_000,
          audioCreditsPerSecond: 98,
          audioCostMicroUsdPerSecond: 400_000,
        },
      },
      endFrameParam: "last_frame",
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 3000,
      estimatedBytes: 220_000_000,
      resolution: "1080p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "provider_spec",
    },
  },
  {
    code: "video-lipsync",
    version: 3,
    kind: "video",
    displayName: "ElevenLabs Lip Sync v1 (Per-Second)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/lipsync/eleven_lipsync_v1",
    tier: "premium",
    credits: 70,
    estimatedCostMicroUsd: 275_000,
    sortOrder: 175,
    capabilities: {
      operation: "lipsync",
      providerModelId: "eleven_lipsync_v1",
      minReferences: 0,
      maxReferences: 0,
      requiresVideoInput: true,
      requiresAudioInput: true,
      supportsAudioInput: true,
      hiddenFromGenericPicker: true,
      durationSeconds: 5,
      creditsPerSecond: 14,
      costMicroUsdPerSecond: 55_000,
      minBillableSeconds: 5,
      supportsNegativePrompt: false,
      maxInputChars: 500,
      estimatedBytes: 120_000_000,
      resolution: "720p",
      avatarMode: true,
      syncSource: "provider_spec",
    },
  },

  // ── LLM & MULTIMODAL VISION MODELS (6: 3 Alibaba Qwen + 3 Google Vertex Gemini) ──
  {
    code: "llm-qwen-flash",
    version: 1,
    kind: "llm",
    displayName: "Qwen 3.8 Flash (Fast & Vision)",
    provider: "alibaba",
    endpoint: "alibaba/llm/qwen3.8-flash",
    tier: "draft",
    credits: 1,
    estimatedCostMicroUsd: 2_000,
    sortOrder: 205,
    capabilities: {
      operation: "alibaba_llm",
      providerModelId: "qwen3.8-flash",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 32_000,
      maxOutputTokens: 2_500,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-gemini-flash-lite",
    version: 1,
    kind: "llm",
    displayName: "Gemini 3.5 Flash-Lite",
    provider: "vertex",
    endpoint: "vertex/llm/gemini-3.5-flash-lite",
    tier: "draft",
    credits: 2,
    estimatedCostMicroUsd: 5_000,
    sortOrder: 215,
    capabilities: {
      operation: "vertex_llm",
      providerModelId: "gemini-3.5-flash-lite",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 32_000,
      maxOutputTokens: 2_500,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-qwen-plus",
    version: 1,
    kind: "llm",
    displayName: "Qwen 3.7 Plus (Balanced)",
    provider: "alibaba",
    endpoint: "alibaba/llm/qwen3.7-plus",
    tier: "standard",
    credits: 2,
    estimatedCostMicroUsd: 5_000,
    sortOrder: 225,
    capabilities: {
      operation: "alibaba_llm",
      providerModelId: "qwen3.7-plus",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 32_000,
      maxOutputTokens: 3_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-gemini-flash",
    version: 2,
    kind: "llm",
    displayName: "Gemini 3.8 Flash (Multimodal QA)",
    provider: "vertex",
    endpoint: "vertex/llm/gemini-3.8-flash",
    tier: "standard",
    credits: 5,
    estimatedCostMicroUsd: 18_000,
    sortOrder: 235,
    capabilities: {
      operation: "vertex_llm",
      providerModelId: "gemini-3.8-flash",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 48_000,
      maxOutputTokens: 3_500,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-qwen-max",
    version: 1,
    kind: "llm",
    displayName: "Qwen 4 Max (Flagship)",
    provider: "alibaba",
    endpoint: "alibaba/llm/qwen4-max",
    tier: "premium",
    credits: 4,
    estimatedCostMicroUsd: 15_000,
    sortOrder: 245,
    capabilities: {
      operation: "alibaba_llm",
      providerModelId: "qwen4-max",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 48_000,
      maxOutputTokens: 4_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-gemini-pro",
    version: 2,
    kind: "llm",
    displayName: "Gemini 4 Neon (Studio Pro)",
    provider: "vertex",
    endpoint: "vertex/llm/gemini-4-neon",
    tier: "premium",
    credits: 10,
    estimatedCostMicroUsd: 38_000,
    sortOrder: 255,
    capabilities: {
      operation: "vertex_llm",
      providerModelId: "gemini-4-neon",
      supportsVision: true,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 48_000,
      maxOutputTokens: 4_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "llm-nexabot-chat",
    version: 1,
    kind: "llm",
    displayName: "Nexa LLM (Text)",
    provider: "nexabot",
    endpoint: "nexabot/chat/nexa-llm",
    tier: "draft",
    credits: 1,
    estimatedCostMicroUsd: 2_000,
    sortOrder: 260,
    capabilities: {
      operation: "nexabot_llm",
      providerModelId: "nexa-llm",
      supportsVision: false,
      supportsStructuredOutput: true,
      allowWelcomeCredits: true,
      maxInputChars: 12_000,
      maxOutputTokens: 2_500,
      syncSource: "provider_spec",
    },
  },

  // ── AUDIO MODELS (17: 14 ElevenLabs Creator + 3 NexaBot) ──
  {
    code: "voice-flash",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs v4 Turbo (Fast TTS)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_v4_turbo",
    tier: "draft",
    credits: 21,
    estimatedCostMicroUsd: 84_000,
    sortOrder: 305,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_v4_turbo",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 4000,
      estimatedBytes: 15_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "voice-en",
    version: 4,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (EN)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_multilingual_v2",
    tier: "standard",
    credits: 42,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 310,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_multilingual_v2",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      language: "en",
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "voice-id",
    version: 4,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (ID)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_multilingual_v2",
    tier: "standard",
    credits: 42,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 320,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_multilingual_v2",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      language: "id",
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "voice-v3",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs v4 Expressive TTS",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_v4",
    tier: "premium",
    credits: 45,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 325,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_v4",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-dialogue",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Multi-Speaker Dialogue",
    provider: "elevenlabs",
    endpoint: "elevenlabs/text-to-dialogue/eleven_v3",
    tier: "standard",
    credits: 45,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 330,
    capabilities: {
      operation: "dialogue",
      providerModelId: "eleven_v3",
      audioCategory: "dialogue",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 5000,
      estimatedBytes: 25_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-sfx",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Sound Effects v3",
    provider: "elevenlabs",
    endpoint: "elevenlabs/sound-generation/eleven_text_to_sound_v3",
    tier: "standard",
    credits: 10,
    estimatedCostMicroUsd: 40_000,
    sortOrder: 335,
    capabilities: {
      operation: "sfx",
      providerModelId: "eleven_text_to_sound_v3",
      audioCategory: "sfx",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 1,
        maxSeconds: 30,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: false,
      },
      supportsLoop: true,
      maxInputChars: 1000,
      estimatedBytes: 10_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-music",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs AI Music v2.5",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/music_v2_5",
    tier: "standard",
    credits: 25,
    estimatedCostMicroUsd: 90_000,
    sortOrder: 340,
    capabilities: {
      operation: "music",
      providerModelId: "music_v2_5",
      audioCategory: "music",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      durationSeconds: 30,
      durationSpec: {
        mode: "range",
        minSeconds: 5,
        maxSeconds: 180,
        stepSeconds: 5,
        defaultSeconds: 30,
        wireType: "number",
        supportsAutoSplit: false,
      },
      creditsPerBlockSeconds: 30,
      supportsInstrumentalToggle: true,
      maxInputChars: 2000,
      estimatedBytes: 30_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-video-to-music",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Video-to-Music Soundtrack",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/video-to-music",
    tier: "premium",
    credits: 45,
    estimatedCostMicroUsd: 180_000,
    sortOrder: 345,
    capabilities: {
      operation: "video_to_music",
      providerModelId: "music_v2_5",
      audioCategory: "music",
      minReferences: 0,
      maxReferences: 0,
      requiresVideoInput: true,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 45,
      maxInputChars: 1000,
      estimatedBytes: 30_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-stem-separation",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Music Stem Separation",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/stem-separation",
    tier: "standard",
    credits: 38,
    estimatedCostMicroUsd: 150_000,
    sortOrder: 350,
    capabilities: {
      operation: "stem_separation",
      providerModelId: "six_stems_v1",
      audioCategory: "stems",
      stemVariations: ["two_stems_v1", "six_stems_v1"],
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 38,
      maxInputChars: 500,
      estimatedBytes: 30_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-scribe",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Scribe v3 (AI Auto Caption)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/speech-to-text/scribe_v3",
    tier: "standard",
    credits: 6,
    estimatedCostMicroUsd: 20_000,
    sortOrder: 355,
    capabilities: {
      operation: "stt",
      providerModelId: "scribe_v3",
      minReferences: 0,
      maxReferences: 0,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 6,
      maxInputChars: 0,
      estimatedBytes: 15_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-isolation",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Audio Isolation (Voice Cleaner)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/audio-isolation",
    tier: "standard",
    credits: 42,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 360,
    capabilities: {
      operation: "audio_isolation",
      audioCategory: "isolated",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 42,
      maxInputChars: 500,
      estimatedBytes: 25_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-voice-changer",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Voice Changer v2 (STS)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/speech-to-speech/eleven_voice_changer_v2",
    tier: "premium",
    credits: 42,
    estimatedCostMicroUsd: 168_000,
    sortOrder: 365,
    capabilities: {
      operation: "voice_changer",
      providerModelId: "eleven_voice_changer_v2",
      audioCategory: "voice_change",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 42,
      maxInputChars: 500,
      estimatedBytes: 25_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-voice-design",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs Custom Voice Design v4",
    provider: "elevenlabs",
    endpoint: "elevenlabs/text-to-voice/design",
    tier: "premium",
    credits: 62,
    estimatedCostMicroUsd: 250_000,
    sortOrder: 370,
    capabilities: {
      operation: "voice_design",
      providerModelId: "eleven_ttv_v4",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 1000,
      estimatedBytes: 15_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-dubbing",
    version: 2,
    kind: "audio",
    displayName: "ElevenLabs AI Audio Dubbing",
    provider: "elevenlabs",
    endpoint: "elevenlabs/dubbing",
    tier: "premium",
    credits: 85,
    estimatedCostMicroUsd: 330_000,
    sortOrder: 375,
    capabilities: {
      operation: "dubbing",
      providerModelId: "dubbing_v1",
      audioCategory: "dub",
      minReferences: 0,
      maxReferences: 0,
      supportsAudioInput: true,
      supportsVideoReference: true,
      hiddenFromGenericPicker: true,
      creditsPerMinute: 85,
      maxInputChars: 500,
      estimatedBytes: 30_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "voice-nexabot",
    version: 1,
    kind: "audio",
    displayName: "NexaBot Voice (ElevenLabs v4)",
    provider: "nexabot",
    endpoint: "nexabot/voice/eleven_v4",
    tier: "draft",
    credits: 2,
    estimatedCostMicroUsd: 2_000,
    sortOrder: 380,
    capabilities: {
      operation: "nexabot_voice",
      providerModelId: "eleven_v4",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 4000,
      estimatedBytes: 15_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-nexabot-sfx",
    version: 1,
    kind: "audio",
    displayName: "NexaBot Sound Effects v3",
    provider: "nexabot",
    endpoint: "nexabot/sound-effect/eleven_v3",
    tier: "draft",
    credits: 2,
    estimatedCostMicroUsd: 2_000,
    sortOrder: 385,
    capabilities: {
      operation: "nexabot_sfx",
      providerModelId: "eleven_text_to_sound_v3",
      audioCategory: "sfx",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 1,
        maxSeconds: 22,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: false,
      },
      supportsLoop: true,
      maxInputChars: 500,
      estimatedBytes: 10_000_000,
      syncSource: "provider_spec",
    },
  },
  {
    code: "audio-nexabot-music",
    version: 1,
    kind: "audio",
    displayName: "NexaBot AI Music",
    provider: "nexabot",
    endpoint: "nexabot/api/music",
    tier: "draft",
    credits: 4,
    estimatedCostMicroUsd: 10_000,
    sortOrder: 390,
    capabilities: {
      operation: "nexabot_music",
      providerModelId: "music",
      audioCategory: "music",
      minReferences: 0,
      maxReferences: 0,
      allowWelcomeCredits: true,
      maxInputChars: 1500,
      estimatedBytes: 25_000_000,
      syncSource: "provider_spec",
    },
  },
] as const;

export const allModelCodes = modelRegistry.map((m) => m.code);

export const modelRegistryByCode = new Map<string, ModelRegistryEntry>(
  modelRegistry.map((entry) => [entry.code, entry]),
);

export const defaultPlanAllowedModels = {
  explorer: [
    "image-draft",
    "image-wan-standard",
    "video-preview-4s",
    "llm-qwen-flash",
    "llm-gemini-flash-lite",
    "voice-flash",
    "voice-en",
    "voice-id",
    "audio-sfx",
  ],
  starter: [
    "image-draft",
    "image-wan-standard",
    "image-qwen-text",
    "image-reference",
    "image-nexabot-muse2",
    "video-preview-4s",
    "video-happywan-draft",
    "video-omni-flash",
    "video-wan-standard",
    "video-nexabot-omni",
    "video-nexabot-muse2",
    "llm-qwen-flash",
    "llm-gemini-flash-lite",
    "llm-qwen-plus",
    "llm-gemini-flash",
    "llm-nexabot-chat",
    "voice-flash",
    "voice-en",
    "voice-id",
    "voice-v3",
    "voice-nexabot",
    "audio-dialogue",
    "audio-sfx",
    "audio-nexabot-sfx",
    "audio-music",
    "audio-nexabot-music",
    "audio-stem-separation",
    "audio-scribe",
    "audio-isolation",
  ],
  creator: [
    "image-draft",
    "image-wan-standard",
    "image-qwen-text",
    "image-reference",
    "image-nano-banana-3",
    "image-wan-pro",
    "image-nexabot-muse2",
    "video-preview-4s",
    "video-happywan-draft",
    "video-omni-flash",
    "video-wan-standard",
    "video-nexabot-omni",
    "video-nexabot-muse2",
    "video-veo-fast-8s",
    "video-lipsync",
    "llm-qwen-flash",
    "llm-gemini-flash-lite",
    "llm-qwen-plus",
    "llm-gemini-flash",
    "llm-qwen-max",
    "llm-nexabot-chat",
    "voice-flash",
    "voice-en",
    "voice-id",
    "voice-v3",
    "voice-nexabot",
    "audio-dialogue",
    "audio-sfx",
    "audio-nexabot-sfx",
    "audio-music",
    "audio-nexabot-music",
    "audio-video-to-music",
    "audio-stem-separation",
    "audio-scribe",
    "audio-isolation",
    "audio-voice-changer",
    "audio-voice-design",
    "audio-dubbing",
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
    return Math.max(capabilities.minBillableSeconds ?? 1, rounded);
  }
  if (spec.mode === "enum" && spec.allowedSeconds && spec.allowedSeconds.length > 0) {
    const sorted = [...spec.allowedSeconds].sort((a, b) => a - b);
    if (sorted.includes(rounded)) return rounded;
    const ceilMatch = sorted.find((s) => s >= rounded);
    return ceilMatch ?? sorted[sorted.length - 1] ?? fallback;
  }
  const clamped = Math.max(spec.minSeconds, Math.min(spec.maxSeconds, rounded));
  const step = spec.stepSeconds && spec.stepSeconds > 0 ? spec.stepSeconds : 1;
  return spec.minSeconds + Math.round((clamped - spec.minSeconds) / step) * step;
}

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
  const maxSegments = 60;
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

export function getModelRegistryEntry(code: string): ModelRegistryEntry | undefined {
  return modelRegistryByCode.get(code);
}
