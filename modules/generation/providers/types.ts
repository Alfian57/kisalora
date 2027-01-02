import type { Database } from "@/db/connect";
import type {
  ActiveAiProvider,
  AspectRatio,
  ModelCapabilities,
  ModelKind,
  ModelProvider,
} from "../model-registry";

export type ReferenceFileInput = {
  path: string;
  mime: string;
  slot?: string;
  role?: string;
  label?: string;
};

export type MediaGenerationInput = {
  jobId: string;
  modelCode: string;
  endpointOverride?: string;
  capabilitiesOverride?: ModelCapabilities;
  parameters: {
    prompt?: string;
    negativePrompt?: string;
    text?: string;
    language?: string;
    voiceProfileCode?: string;
    aspectRatio?: AspectRatio;
    durationSeconds?: number;
    resolution?: string;
    voiceSpeed?: number;
    voiceStability?: number;
    voiceSimilarityBoost?: number;
    voiceStyle?: number;
    voiceSpeakerBoost?: boolean;
    seed?: number;
    generateAudio?: boolean;
    videoInputMode?: "start_frame" | "start_end_frame" | "reference_ingredients" | "multi_angle_sequence" | "text_only";
    referenceRoles?: Array<{ assetId: string; role: string; label?: string; cutTimeSec?: number }>;
    audioMode?: "silent" | "diegetic_only" | "diegetic_and_dialogue" | "full_score";
    loop?: boolean;
    promptInfluence?: number;
    forceInstrumental?: boolean;
    lyricsText?: string;
    dialogueInputs?: Array<{ text: string; voiceId: string; speaker?: string }>;
    targetLanguage?: string;
    sourceLanguage?: string;
    voiceDescription?: string;
    sampleText?: string;
    removeBackgroundNoise?: boolean;
    targetSlot?: string;
    sheetLayout?: { cols: number; rows: number };
    locationMultiAngle?: boolean;
    stemVariation?: "two_stems_v1" | "six_stems_v1";
  };
  references: ReferenceFileInput[];
  endReference: ReferenceFileInput | null;
  audioReference: ReferenceFileInput | null;
  videoReference: ReferenceFileInput | null;
  maskReference?: ReferenceFileInput | null;
  extraVideoReferences?: ReferenceFileInput[];
  extraAudioReferences?: ReferenceFileInput[];
};

export type ExtractedStemFile = {
  label: string;
  tempPath: string;
  ext: string;
  bytes: number;
};

export type ProviderExecutionTelemetry = {
  keyId?: string | null;
  keyLabel?: string | null;
  keyPrefix?: string | null;
  failoverAttempts?: number;
  failoverErrors?: string[];
  authSource?: "db_pool" | "adc_env" | "mock";
  region?: string;
  httpStatus?: number | null;
  providerRequestId?: string | null;
  providerModelId?: string | null;
};

export type AiProviderCallContext = {
  feature?: string;
  ownerUserId?: string | null;
  jobId?: string | null;
  estimatedCostMicroUsd?: number | null;
  processSource?: "web" | "worker";
};

export type MediaExecutionOutcome =
  | {
      kind: "async_submitted";
      operation: string;
      requestId: string;
      endpoint: string;
      keyId: string | null;
      targetLanguage?: string;
      telemetry?: ProviderExecutionTelemetry;
    }
  | {
      kind: "direct_file";
      endpoint: string;
      keyId: string | null;
      bytesWritten: number;
      extraMeta?: Record<string, unknown>;
      additionalStems?: ExtractedStemFile[];
      telemetry?: ProviderExecutionTelemetry;
    }
  | {
      kind: "url";
      url: string;
      endpoint: string;
      keyId: string | null;
      extraMeta?: Record<string, unknown>;
      telemetry?: ProviderExecutionTelemetry;
    };

export type MediaAsyncPollResult =
  | { kind: "url"; url: string; authBearerToken?: string; pollCount?: number }
  | { kind: "direct_file"; bytesWritten: number; pollCount?: number };

export interface MediaProviderAdapter {
  readonly provider: ActiveAiProvider;
  isConfigured(db: Database): Promise<boolean>;
  allowedMediaHostSuffixes(): string[];
  submitOrExecute(
    db: Database,
    input: MediaGenerationInput,
    directOutputPath: string,
  ): Promise<MediaExecutionOutcome>;
  waitForAsyncResult?(
    db: Database,
    operation: string,
    requestId: string,
    options: {
      modelCode: string;
      capabilities: ModelCapabilities;
      keyId: string | null;
      targetLanguage?: string;
      directOutputPath: string;
      extendLease?: () => Promise<void>;
    },
  ): Promise<MediaAsyncPollResult>;
}

export type LlmImageInput = {
  mimeType: string;
  base64Data: string;
};

export type LlmAudioInput = {
  mimeType: string;
  base64Data: string;
};

export type LlmMessage = {
  role: "system" | "user" | "assistant";
  content: string;
  images?: LlmImageInput[];
  audio?: LlmAudioInput[];
};

export type LlmRequest = {
  modelCode: string;
  endpoint?: string;
  provider?: ModelProvider;
  messages: LlmMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  responseSchema?: Record<string, unknown>;
  /** Database handle for reading dynamic provider configs & encrypted keys. */
  db?: Database;
  /** Optional safe caller metadata for AI provider usage logs. */
  logContext?: AiProviderCallContext;
};

export type LlmResponse = {
  text: string;
  provider: "mock" | "vertex" | "alibaba" | "nexabot";
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
  };
  telemetry?: ProviderExecutionTelemetry;
};

export type MediaKind = Exclude<ModelKind, "llm">;
