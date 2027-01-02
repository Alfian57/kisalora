import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode } from "@/lib/config";
import { moderateContent } from "../moderation";
import { getModelRegistryEntry, isLlmSupportedProvider } from "../model-registry";
import { completeAlibabaLlm } from "./alibaba";
import { getEffectiveProviderConfig } from "./config-store";
import { completeNexabotLlm } from "./nexabot";
import type { LlmRequest, LlmResponse } from "./types";
import { completeVertexLlm } from "./vertex";

export type LlmProviderMode = "mock" | "live";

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

/**
 * Resolves runtime LLM mode strictly without OpenRouter.
 * - `AI_LLM_PROVIDER_MODE=mock` forces deterministic mock responses.
 * - `AI_LLM_PROVIDER_MODE=live` enables live routing to Vertex AI / Alibaba Model Studio.
 * - When unset, mirrors `AI_PROVIDER_MODE` (`live` -> `live`, otherwise `mock`).
 */
export function getLlmProviderMode(): LlmProviderMode {
  const configured = process.env.AI_LLM_PROVIDER_MODE?.trim().toLowerCase();
  if (configured === "mock") return "mock";
  if (configured === "live") return "live";
  return getGenerationProviderMode() === "live" ? "live" : "mock";
}

/**
 * Routes LLM and multimodal vision completions strictly to the provider bound
 * to the requested model (`vertex` or `alibaba`). Never silently switches models
 * or falls back to OpenRouter.
 */
export async function generateLlmCompletion(
  request: LlmRequest,
  mockFallback: () => string,
): Promise<LlmResponse> {
  const mode = getLlmProviderMode();
  const entry = getModelRegistryEntry(request.modelCode);
  const resolvedProvider = request.provider ?? entry?.provider ?? "mock";
  const nonSystemMessages = request.messages.filter((message) => message.role !== "system");
  const texts = nonSystemMessages.map((message) => message.content);
  const inlineImages = nonSystemMessages.flatMap((message) => message.images ?? []);

  if (request.db && isLlmSupportedProvider(resolvedProvider)) {
    const providerCfg = await getEffectiveProviderConfig(request.db, resolvedProvider);
    if (!providerCfg.enabled) {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
  }

  if (mode === "mock" || resolvedProvider === "mock") {
    await moderateContent({ live: false, stage: "input", texts, inlineImages });
    return { text: mockFallback(), provider: "mock", model: request.modelCode };
  }

  const db = request.db;
  if (!db) {
    throw new Error(`Database handle is required for live LLM call to '${request.modelCode}'.`);
  }

  await moderateContent({ live: true, stage: "input", texts, inlineImages });
  const params = { ...request, endpoint: request.endpoint || entry?.endpoint };
  const result = resolvedProvider === "vertex"
    ? await completeVertexLlm(db, params)
    : resolvedProvider === "alibaba"
      ? await completeAlibabaLlm(db, params)
      : resolvedProvider === "nexabot"
        ? await completeNexabotLlm(db, params)
        : null;
  if (!result) throw new Error(`Unsupported LLM provider '${resolvedProvider}' for model '${request.modelCode}'.`);
  await moderateContent({ live: true, stage: "output", texts: [result.text] });
  return result;
}
