import { z } from "zod";
import { getModelRegistryEntry } from "../model-registry";
import type { LlmRequest, LlmResponse } from "./types";

const openAiCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
    })
    .optional(),
});

const anthropicResponseSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).min(1),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
});

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(z.object({ text: z.string().optional() })).min(1),
        }),
      }),
    )
    .min(1),
});

export type LlmProviderMode = "mock" | "openrouter" | "direct";

export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(candidate.slice(start, end + 1));
  }
  return JSON.parse(candidate);
}

export function getLlmProviderMode(): LlmProviderMode {
  const configured = process.env.AI_LLM_PROVIDER_MODE?.trim().toLowerCase();
  if (configured === "openrouter" || configured === "direct" || configured === "mock") {
    return configured;
  }
  if ((process.env.AI_PROVIDER_MODE ?? "mock").trim().toLowerCase() === "mock") {
    return "mock";
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) return "openrouter";
  return "mock";
}

function directProviderFromEndpoint(endpoint: string): "openai" | "anthropic" | "google" | "deepseek" | null {
  if (endpoint.startsWith("openai/")) return "openai";
  if (endpoint.startsWith("anthropic/")) return "anthropic";
  if (endpoint.startsWith("google/")) return "google";
  if (endpoint.startsWith("deepseek/")) return "deepseek";
  return null;
}

function directModelId(endpoint: string): string {
  const slash = endpoint.indexOf("/");
  return slash >= 0 ? endpoint.slice(slash + 1) : endpoint;
}

const PROMPT_CACHE_SUPPORTED_PREFIXES = ["anthropic/", "google/", "openai/"] as const;

export function supportsOpenRouterPromptCache(endpoint: string): boolean {
  return PROMPT_CACHE_SUPPORTED_PREFIXES.some((prefix) => endpoint.startsWith(prefix));
}

export function buildOpenRouterMessages(
  messages: LlmRequest["messages"],
  endpoint: string,
): Array<
  | { role: LlmRequest["messages"][number]["role"]; content: string }
  | {
      role: LlmRequest["messages"][number]["role"];
      content: Array<{ type: "text"; text: string; cache_control?: { type: "ephemeral" } }>;
    }
> {
  const canCache = supportsOpenRouterPromptCache(endpoint);
  if (!canCache) return messages;
  let marked = false;
  return messages.map((msg) => {
    if (!marked && msg.role === "system" && msg.content.length >= 1024) {
      marked = true;
      return {
        role: msg.role,
        content: [{ type: "text", text: msg.content, cache_control: { type: "ephemeral" } }],
      };
    }
    return msg;
  });
}

async function callOpenAiCompatible(input: {
  url: string;
  apiKey: string;
  model: string;
  messages: LlmRequest["messages"];
  maxOutputTokens: number;
  temperature: number;
  jsonMode: boolean;
  enableOpenRouterCache?: boolean;
  extraHeaders?: Record<string, string>;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const wireMessages = input.enableOpenRouterCache
    ? buildOpenRouterMessages(input.messages, input.model)
    : input.messages;
  const response = await fetch(input.url, {
    method: "POST",
    signal: AbortSignal.timeout(60_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.apiKey}`,
      ...input.extraHeaders,
    },
    body: JSON.stringify({
      model: input.model,
      messages: wireMessages,
      max_tokens: input.maxOutputTokens,
      temperature: input.temperature,
      ...(input.jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!response.ok) {
    throw new Error(`LLM provider returned HTTP ${response.status}.`);
  }
  const parsed = openAiCompletionSchema.parse(await response.json());
  const content = parsed.choices[0]?.message.content?.trim() ?? "";
  if (!content) throw new Error("LLM provider returned empty content.");
  return {
    text: content,
    inputTokens: parsed.usage?.prompt_tokens,
    outputTokens: parsed.usage?.completion_tokens,
  };
}

async function callAnthropicDirect(input: {
  apiKey: string;
  model: string;
  messages: LlmRequest["messages"];
  maxOutputTokens: number;
  temperature: number;
}): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const system = input.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const messages = input.messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role, content: m.content }));
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: AbortSignal.timeout(60_000),
    headers: {
      "Content-Type": "application/json",
      "x-api-key": input.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: input.model,
      ...(system ? { system } : {}),
      messages,
      max_tokens: input.maxOutputTokens,
      temperature: input.temperature,
    }),
  });
  if (!response.ok) {
    throw new Error(`Anthropic returned HTTP ${response.status}.`);
  }
  const parsed = anthropicResponseSchema.parse(await response.json());
  const text = parsed.content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  if (!text) throw new Error("Anthropic returned empty content.");
  return {
    text,
    inputTokens: parsed.usage?.input_tokens,
    outputTokens: parsed.usage?.output_tokens,
  };
}

async function callGeminiDirect(input: {
  apiKey: string;
  model: string;
  messages: LlmRequest["messages"];
  maxOutputTokens: number;
  temperature: number;
  jsonMode: boolean;
}): Promise<{ text: string }> {
  const system = input.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const contents = input.messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent?key=${encodeURIComponent(input.apiKey)}`;
  const response = await fetch(url, {
    method: "POST",
    signal: AbortSignal.timeout(60_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents,
      generationConfig: {
        maxOutputTokens: input.maxOutputTokens,
        temperature: input.temperature,
        ...(input.jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`Gemini returned HTTP ${response.status}.`);
  }
  const parsed = geminiResponseSchema.parse(await response.json());
  const text = parsed.candidates[0]?.content.parts
    .map((part) => part.text ?? "")
    .join("")
    .trim() ?? "";
  if (!text) throw new Error("Gemini returned empty content.");
  return { text };
}

export async function generateLlmCompletion(
  request: LlmRequest,
  mockFallback: () => string,
): Promise<LlmResponse> {
  const mode = getLlmProviderMode();
  const entry = getModelRegistryEntry(request.modelCode);
  const endpoint = request.endpoint || entry?.endpoint || "deepseek/deepseek-chat-v3";
  const maxOutputTokens = request.maxOutputTokens ?? entry?.capabilities.maxOutputTokens ?? 2048;
  const temperature = request.temperature ?? 0.6;
  const jsonMode = Boolean(request.jsonMode);

  if (mode === "mock") {
    return { text: mockFallback(), provider: "mock", model: request.modelCode };
  }

  if (mode === "openrouter") {
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key) {
      return { text: mockFallback(), provider: "mock", model: request.modelCode };
    }
    const result = await callOpenAiCompatible({
      url: process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1/chat/completions",
      apiKey: key,
      model: endpoint,
      messages: request.messages,
      maxOutputTokens,
      temperature,
      jsonMode,
      enableOpenRouterCache: true,
      extraHeaders: {
        "HTTP-Referer": process.env.APP_URL?.trim() || "https://kisalora.app",
        "X-Title": "Kisalora Studio",
      },
    });
    return {
      text: result.text,
      provider: "openrouter",
      model: endpoint,
      usage: { inputTokens: result.inputTokens, outputTokens: result.outputTokens },
    };
  }

  // Direct provider mode with optional OpenRouter fallback
  const target = directProviderFromEndpoint(endpoint);
  const rawModel = directModelId(endpoint);
  if (target === "openai" && process.env.OPENAI_API_KEY?.trim()) {
    const result = await callOpenAiCompatible({
      url: "https://api.openai.com/v1/chat/completions",
      apiKey: process.env.OPENAI_API_KEY.trim(),
      model: rawModel,
      messages: request.messages,
      maxOutputTokens,
      temperature,
      jsonMode,
    });
    return { text: result.text, provider: "openai", model: rawModel };
  }
  if (target === "deepseek" && process.env.DEEPSEEK_API_KEY?.trim()) {
    const result = await callOpenAiCompatible({
      url: "https://api.deepseek.com/v1/chat/completions",
      apiKey: process.env.DEEPSEEK_API_KEY.trim(),
      model: rawModel === "deepseek-chat-v3" ? "deepseek-chat" : rawModel,
      messages: request.messages,
      maxOutputTokens,
      temperature,
      jsonMode,
    });
    return { text: result.text, provider: "deepseek", model: rawModel };
  }
  if (target === "anthropic" && process.env.ANTHROPIC_API_KEY?.trim()) {
    const result = await callAnthropicDirect({
      apiKey: process.env.ANTHROPIC_API_KEY.trim(),
      model: rawModel,
      messages: request.messages,
      maxOutputTokens,
      temperature,
    });
    return { text: result.text, provider: "anthropic", model: rawModel };
  }
  const geminiKey = process.env.GOOGLE_AI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (target === "google" && geminiKey) {
    const result = await callGeminiDirect({
      apiKey: geminiKey,
      model: rawModel,
      messages: request.messages,
      maxOutputTokens,
      temperature,
      jsonMode,
    });
    return { text: result.text, provider: "google", model: rawModel };
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    const result = await callOpenAiCompatible({
      url: process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1/chat/completions",
      apiKey: process.env.OPENROUTER_API_KEY.trim(),
      model: endpoint,
      messages: request.messages,
      maxOutputTokens,
      temperature,
      jsonMode,
    });
    return { text: result.text, provider: "openrouter", model: endpoint };
  }
  return { text: mockFallback(), provider: "mock", model: request.modelCode };
}
