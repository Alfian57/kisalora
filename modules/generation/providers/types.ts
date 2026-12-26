import type { AspectRatio, ModelKind, ModelProvider } from "../model-registry";

export type ReferenceFileInput = {
  path: string;
  mime: string;
  slot?: string;
};

export type MediaSubmissionInput = {
  jobId: string;
  modelCode: string;
  endpoint: string;
  kind: Exclude<ModelKind, "llm">;
  parameters: {
    prompt?: string;
    negativePrompt?: string;
    text?: string;
    language?: "en" | "id";
    aspectRatio?: AspectRatio;
    durationSeconds?: number;
    voiceProfileCode?: string;
    seed?: number;
    generateAudio?: boolean;
  };
  references: ReferenceFileInput[];
};

export type ProviderSubmission = {
  endpoint: string;
  requestId: string;
};

export type LlmMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type LlmRequest = {
  modelCode: string;
  endpoint: string;
  provider: ModelProvider;
  messages: LlmMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
};

export type LlmResponse = {
  text: string;
  provider: "mock" | "openrouter" | "openai" | "anthropic" | "google" | "deepseek";
  model: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
};
