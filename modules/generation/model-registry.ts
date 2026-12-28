export const modelKinds = ["image", "video", "llm", "audio"] as const;
export type ModelKind = (typeof modelKinds)[number];

export const modelProviders = ["elevenlabs", "openrouter", "openai", "anthropic", "google", "deepseek", "mock"] as const;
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

export type EndFrameParamName = "end_frame" | "tail_image_url" | "end_image_url" | "last_frame_url";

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

export type ElevenLabsOperation =
  | "flows_image"
  | "flows_video"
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

export type ModelCapabilities = {
  minReferences?: number;
  maxReferences?: number;
  supportedAspectRatios?: readonly AspectRatio[];
  durationSeconds?: number;
  durationSpec?: ModelDurationSpec;
  creditsPerSecond?: number;
  creditsPerBlockSeconds?: number;
  endFrameParam?: EndFrameParamName | null;
  requiresVideoInput?: boolean;
  requiresAudioInput?: boolean;
  supportsVideoReference?: boolean;
  supportsAudioInput?: boolean;
  supportsMaskInpaint?: boolean;
  supportsNativeAudio?: boolean;
  supportsNegativePrompt?: boolean;
  supportsLoop?: boolean;
  supportsInstrumentalToggle?: boolean;
  language?: "en" | "id";
  maxInputChars?: number;
  maxOutputTokens?: number;
  estimatedBytes?: number;
  resolution?: string;
  supportedResolutions?: readonly string[];
  avatarMode?: boolean;
  operation?: ElevenLabsOperation;
  providerModelId?: string;
  audioCategory?: AudioAssetCategory;
  syncSource?: "static" | "elevenlabs_spec" | "admin_override";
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
  // IMAGE (ElevenLabs Flows Image API — POST /v1/flows/image)
  {
    code: "image-draft",
    version: 2,
    kind: "image",
    displayName: "Gemini 3.1 Flash Lite (Draft)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/gemini-3.1-flash-lite-image",
    tier: "draft",
    credits: 5,
    estimatedCostMicroUsd: 20_000,
    sortOrder: 10,
    capabilities: {
      operation: "flows_image",
      providerModelId: "gemini-3.1-flash-lite-image",
      minReferences: 0,
      maxReferences: 4,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 3_000_000,
      resolution: "1K",
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "image-seedream-lite",
    version: 1,
    kind: "image",
    displayName: "Seedream 5 Lite (2K)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/bytedance-seedream-5-lite",
    tier: "draft",
    credits: 8,
    estimatedCostMicroUsd: 32_000,
    sortOrder: 20,
    capabilities: {
      operation: "flows_image",
      providerModelId: "bytedance-seedream-5-lite",
      minReferences: 0,
      maxReferences: 4,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 5_000_000,
      resolution: "2K",
      supportedResolutions: ["2K", "3K"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "image-reference",
    version: 2,
    kind: "image",
    displayName: "Gemini 2.5 Flash Image (Reference)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/gemini-2.5-flash-image",
    tier: "standard",
    credits: 12,
    estimatedCostMicroUsd: 45_000,
    sortOrder: 30,
    capabilities: {
      operation: "flows_image",
      providerModelId: "gemini-2.5-flash-image",
      minReferences: 1,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 5_000_000,
      resolution: "1K",
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "image-flash-pro",
    version: 1,
    kind: "image",
    displayName: "Gemini 3.1 Flash Image (2K)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/gemini-3.1-flash-image",
    tier: "standard",
    credits: 20,
    estimatedCostMicroUsd: 75_000,
    sortOrder: 35,
    capabilities: {
      operation: "flows_image",
      providerModelId: "gemini-3.1-flash-image",
      minReferences: 0,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 8_000_000,
      resolution: "2K",
      supportedResolutions: ["512", "1K", "2K", "4K"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "image-premium",
    version: 2,
    kind: "image",
    displayName: "Gemini 3 Pro Image (Studio)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/gemini-3-pro-image",
    tier: "premium",
    credits: 30,
    estimatedCostMicroUsd: 120_000,
    sortOrder: 40,
    capabilities: {
      operation: "flows_image",
      providerModelId: "gemini-3-pro-image",
      minReferences: 0,
      maxReferences: 6,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 3500,
      estimatedBytes: 12_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K", "4K"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "image-gpt-2",
    version: 1,
    kind: "image",
    displayName: "GPT Image 2 (Premium)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/image/gpt-image-2",
    tier: "premium",
    credits: 32,
    estimatedCostMicroUsd: 130_000,
    sortOrder: 50,
    capabilities: {
      operation: "flows_image",
      providerModelId: "gpt-image-2",
      minReferences: 0,
      maxReferences: 5,
      supportsMaskInpaint: true,
      supportedAspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      supportsNegativePrompt: false,
      maxInputChars: 3500,
      estimatedBytes: 12_000_000,
      resolution: "2K",
      supportedResolutions: ["1K", "2K", "4K"],
      syncSource: "elevenlabs_spec",
    },
  },

  // VIDEO (ElevenLabs Flows Video API — POST /v1/flows/video & /v1/lipsync)
  {
    code: "video-preview-4s",
    version: 1,
    kind: "video",
    displayName: "Draft Motion Preview (480p · 4s)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2-mini",
    tier: "draft",
    credits: 44,
    estimatedCostMicroUsd: 176_000,
    sortOrder: 105,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2-mini",
      minReferences: 0,
      maxReferences: 2,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 4,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 6,
        stepSeconds: 1,
        defaultSeconds: 4,
        wireType: "number",
        supportsAutoSplit: false,
      },
      creditsPerSecond: 11,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: false,
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 45_000_000,
      resolution: "480p",
      supportedResolutions: ["480p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-seedance-lite-5s",
    version: 2,
    kind: "video",
    displayName: "Seedance v2 Mini (480p–720p)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2-mini",
    tier: "draft",
    credits: 55,
    estimatedCostMicroUsd: 220_000,
    sortOrder: 110,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2-mini",
      minReferences: 1,
      maxReferences: 4,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 11,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 70_000_000,
      resolution: "480p",
      supportedResolutions: ["480p", "720p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-5s",
    version: 3,
    kind: "video",
    displayName: "Seedance v2 Fast (5s / Dynamic)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2-fast",
    tier: "standard",
    credits: 65,
    estimatedCostMicroUsd: 260_000,
    sortOrder: 120,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2-fast",
      minReferences: 1,
      maxReferences: 4,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 13,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 100_000_000,
      resolution: "720p",
      supportedResolutions: ["480p", "720p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-10s",
    version: 3,
    kind: "video",
    displayName: "Seedance v2 Fast (10s)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2-fast",
    tier: "standard",
    credits: 130,
    estimatedCostMicroUsd: 520_000,
    sortOrder: 130,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2-fast",
      minReferences: 1,
      maxReferences: 4,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 10,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 10,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 13,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "720p",
      supportedResolutions: ["480p", "720p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-seedance-pro-5s",
    version: 2,
    kind: "video",
    displayName: "Seedance v2 Pro (1080p)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2",
    tier: "premium",
    credits: 100,
    estimatedCostMicroUsd: 400_000,
    sortOrder: 140,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2",
      minReferences: 1,
      maxReferences: 4,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 20,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 2500,
      estimatedBytes: 140_000_000,
      resolution: "1080p",
      supportedResolutions: ["480p", "720p", "1080p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-premium-5s",
    version: 2,
    kind: "video",
    displayName: "Seedance v2.5 Cinema (5s–15s)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/bytedance-seedance-v2.5",
    tier: "premium",
    credits: 125,
    estimatedCostMicroUsd: 500_000,
    sortOrder: 150,
    capabilities: {
      operation: "flows_video",
      providerModelId: "bytedance-seedance-v2.5",
      minReferences: 1,
      maxReferences: 4,
      supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durationSeconds: 5,
      durationSpec: {
        mode: "range",
        minSeconds: 4,
        maxSeconds: 15,
        stepSeconds: 1,
        defaultSeconds: 5,
        wireType: "number",
        supportsAutoSplit: true,
      },
      creditsPerSecond: 25,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: false,
      maxInputChars: 3000,
      estimatedBytes: 160_000_000,
      resolution: "1080p",
      supportedResolutions: ["480p", "720p", "1080p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-avatar-5s",
    version: 1,
    kind: "video",
    displayName: "Creatify Aurora 2 Talking Avatar",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/creatify-aurora-2",
    tier: "premium",
    credits: 140,
    estimatedCostMicroUsd: 560_000,
    sortOrder: 152,
    capabilities: {
      operation: "flows_video",
      providerModelId: "creatify-aurora-2",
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
      creditsPerSecond: 28,
      supportsAudioInput: true,
      requiresAudioInput: true,
      supportsNegativePrompt: false,
      maxInputChars: 2000,
      estimatedBytes: 140_000_000,
      resolution: "720p",
      supportedResolutions: ["480p", "720p", "1080p"],
      avatarMode: true,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-lipsync",
    version: 2,
    kind: "video",
    displayName: "ElevenLabs Lip Sync v1",
    provider: "elevenlabs",
    endpoint: "elevenlabs/lipsync/eleven_lipsync_v1",
    tier: "standard",
    credits: 75,
    estimatedCostMicroUsd: 300_000,
    sortOrder: 155,
    capabilities: {
      operation: "lipsync",
      providerModelId: "eleven_lipsync_v1",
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
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-veo-fast-8s",
    version: 2,
    kind: "video",
    displayName: "Veo 3.1 Fast (4s–8s)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/veo-3.1-fast-generate-001",
    tier: "premium",
    credits: 200,
    estimatedCostMicroUsd: 800_000,
    sortOrder: 165,
    capabilities: {
      operation: "flows_video",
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
      creditsPerSecond: 25,
      endFrameParam: "end_frame",
      supportsVideoReference: true,
      supportsAudioInput: true,
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 2500,
      estimatedBytes: 180_000_000,
      resolution: "720p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "video-veo-pro-8s",
    version: 1,
    kind: "video",
    displayName: "Veo 3.1 Studio (4s–8s · 1080p)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/flows/video/veo-3.1-generate-001",
    tier: "premium",
    credits: 400,
    estimatedCostMicroUsd: 1_600_000,
    sortOrder: 170,
    capabilities: {
      operation: "flows_video",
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
      endFrameParam: "end_frame",
      supportsNativeAudio: true,
      supportsNegativePrompt: true,
      maxInputChars: 3000,
      estimatedBytes: 220_000_000,
      resolution: "1080p",
      supportedResolutions: ["720p", "1080p"],
      syncSource: "elevenlabs_spec",
    },
  },

  // LLM (OpenRouter — preserved!)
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

  // ADVANCED ELEVENLABS AUDIO SUITE
  {
    code: "voice-flash",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Flash v2.5 (Fast TTS)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_flash_v2_5",
    tier: "draft",
    credits: 20,
    estimatedCostMicroUsd: 80_000,
    sortOrder: 305,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_flash_v2_5",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      maxInputChars: 4000,
      estimatedBytes: 15_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "voice-en",
    version: 3,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (EN)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_multilingual_v2",
    tier: "standard",
    credits: 40,
    estimatedCostMicroUsd: 165_000,
    sortOrder: 310,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_multilingual_v2",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      language: "en",
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "voice-id",
    version: 3,
    kind: "audio",
    displayName: "ElevenLabs Multilingual v2 (ID)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_multilingual_v2",
    tier: "standard",
    credits: 40,
    estimatedCostMicroUsd: 165_000,
    sortOrder: 320,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_multilingual_v2",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      language: "id",
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "voice-v3",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs v3 Expressive TTS",
    provider: "elevenlabs",
    endpoint: "elevenlabs/tts/eleven_v3",
    tier: "premium",
    credits: 45,
    estimatedCostMicroUsd: 180_000,
    sortOrder: 325,
    capabilities: {
      operation: "tts",
      providerModelId: "eleven_v3",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      maxInputChars: 4000,
      estimatedBytes: 20_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-dialogue",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Multi-Speaker Dialogue",
    provider: "elevenlabs",
    endpoint: "elevenlabs/text-to-dialogue/eleven_v3",
    tier: "standard",
    credits: 45,
    estimatedCostMicroUsd: 180_000,
    sortOrder: 330,
    capabilities: {
      operation: "dialogue",
      providerModelId: "eleven_v3",
      audioCategory: "dialogue",
      minReferences: 0,
      maxReferences: 0,
      maxInputChars: 5000,
      estimatedBytes: 25_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-sfx",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Sound Effects v3",
    provider: "elevenlabs",
    endpoint: "elevenlabs/sound-generation/eleven_text_to_sound_v3",
    tier: "standard",
    credits: 15,
    estimatedCostMicroUsd: 60_000,
    sortOrder: 335,
    capabilities: {
      operation: "sfx",
      providerModelId: "eleven_text_to_sound_v3",
      audioCategory: "sfx",
      minReferences: 0,
      maxReferences: 0,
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
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-music",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs AI Music v2.5",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/music_v2_5",
    tier: "standard",
    credits: 30,
    estimatedCostMicroUsd: 120_000,
    sortOrder: 340,
    capabilities: {
      operation: "music",
      providerModelId: "music_v2_5",
      audioCategory: "music",
      minReferences: 0,
      maxReferences: 0,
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
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-video-to-music",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Video-to-Music Soundtrack",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/video-to-music",
    tier: "premium",
    credits: 60,
    estimatedCostMicroUsd: 240_000,
    sortOrder: 345,
    capabilities: {
      operation: "video_to_music",
      providerModelId: "music_v2_5",
      audioCategory: "music",
      minReferences: 0,
      maxReferences: 0,
      requiresVideoInput: true,
      maxInputChars: 1000,
      estimatedBytes: 30_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-stem-separation",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Music Stem Separation",
    provider: "elevenlabs",
    endpoint: "elevenlabs/music/stem-separation",
    tier: "standard",
    credits: 40,
    estimatedCostMicroUsd: 160_000,
    sortOrder: 350,
    capabilities: {
      operation: "stem_separation",
      audioCategory: "stems",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      maxInputChars: 500,
      estimatedBytes: 30_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-scribe",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Scribe v2 (AI Auto Caption)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/speech-to-text/scribe_v2",
    tier: "standard",
    credits: 15,
    estimatedCostMicroUsd: 55_000,
    sortOrder: 355,
    capabilities: {
      operation: "stt",
      providerModelId: "scribe_v2",
      minReferences: 0,
      maxReferences: 0,
      maxInputChars: 0,
      estimatedBytes: 15_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-isolation",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Audio Isolation (Voice Cleaner)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/audio-isolation",
    tier: "standard",
    credits: 40,
    estimatedCostMicroUsd: 165_000,
    sortOrder: 360,
    capabilities: {
      operation: "audio_isolation",
      audioCategory: "isolated",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      maxInputChars: 500,
      estimatedBytes: 25_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-voice-changer",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Voice Changer (Speech-to-Speech)",
    provider: "elevenlabs",
    endpoint: "elevenlabs/voice-changer/eleven_multilingual_sts_v2",
    tier: "premium",
    credits: 45,
    estimatedCostMicroUsd: 180_000,
    sortOrder: 365,
    capabilities: {
      operation: "voice_changer",
      providerModelId: "eleven_multilingual_sts_v2",
      audioCategory: "voice_change",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      maxInputChars: 500,
      estimatedBytes: 25_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-voice-design",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs Custom Voice Design",
    provider: "elevenlabs",
    endpoint: "elevenlabs/text-to-voice/design",
    tier: "premium",
    credits: 65,
    estimatedCostMicroUsd: 260_000,
    sortOrder: 370,
    capabilities: {
      operation: "voice_design",
      providerModelId: "eleven_ttv_v3",
      audioCategory: "voice",
      minReferences: 0,
      maxReferences: 0,
      maxInputChars: 1000,
      estimatedBytes: 15_000_000,
      syncSource: "elevenlabs_spec",
    },
  },
  {
    code: "audio-dubbing",
    version: 1,
    kind: "audio",
    displayName: "ElevenLabs AI Audio Dubbing",
    provider: "elevenlabs",
    endpoint: "elevenlabs/dubbing",
    tier: "premium",
    credits: 150,
    estimatedCostMicroUsd: 600_000,
    sortOrder: 375,
    capabilities: {
      operation: "dubbing",
      audioCategory: "dub",
      minReferences: 0,
      maxReferences: 0,
      requiresAudioInput: true,
      supportsAudioInput: true,
      maxInputChars: 500,
      estimatedBytes: 30_000_000,
      syncSource: "elevenlabs_spec",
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
    "image-seedream-lite",
    "video-preview-4s",
    "video-seedance-lite-5s",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "voice-flash",
    "voice-en",
    "voice-id",
    "audio-sfx",
  ],
  starter: [
    "image-draft",
    "image-seedream-lite",
    "image-reference",
    "image-flash-pro",
    "video-preview-4s",
    "video-seedance-lite-5s",
    "video-5s",
    "video-10s",
    "video-lipsync",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "llm-gpt-mini",
    "llm-claude-haiku",
    "voice-flash",
    "voice-en",
    "voice-id",
    "voice-v3",
    "audio-dialogue",
    "audio-sfx",
    "audio-music",
    "audio-stem-separation",
    "audio-scribe",
    "audio-isolation",
  ],
  creator: [
    "image-draft",
    "image-seedream-lite",
    "image-reference",
    "image-flash-pro",
    "image-premium",
    "image-gpt-2",
    "video-preview-4s",
    "video-seedance-lite-5s",
    "video-5s",
    "video-10s",
    "video-seedance-pro-5s",
    "video-premium-5s",
    "video-avatar-5s",
    "video-lipsync",
    "video-veo-fast-8s",
    "llm-deepseek-v3",
    "llm-gemini-flash",
    "llm-gpt-mini",
    "llm-claude-haiku",
    "llm-gemini-pro",
    "llm-gpt-flagship",
    "voice-flash",
    "voice-en",
    "voice-id",
    "voice-v3",
    "audio-dialogue",
    "audio-sfx",
    "audio-music",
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
    return capabilities.durationSeconds ?? rounded;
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

export function isModelCode(value: string): boolean {
  return modelRegistryByCode.has(value);
}

export function getModelRegistryEntry(code: string): ModelRegistryEntry | undefined {
  return modelRegistryByCode.get(code);
}
