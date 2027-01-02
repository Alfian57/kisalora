import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode } from "@/lib/config";
import { calculateLlmActualMicroUsd } from "../budget";
import { moderateContent } from "../moderation";
import { getModelRegistryEntry, isLlmSupportedProvider } from "../model-registry";
import { completeAlibabaLlm } from "./alibaba";
import { getEffectiveProviderConfig } from "./config-store";
import { completeNexabotLlm } from "./nexabot";
import type { LlmRequest, LlmResponse } from "./types";
import { classifyProviderLogError, getExecutionTelemetry, recordAiProviderLog } from "./usage-logger";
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
 * to the requested model (`vertex`, `alibaba`, or `nexabot`). Never silently switches models
 * or falls back to OpenRouter.
 */
export async function generateLlmCompletion(
  request: LlmRequest,
  mockFallback: () => string,
): Promise<LlmResponse> {
  const startedAt = new Date();
  const mode = getLlmProviderMode();
  const entry = getModelRegistryEntry(request.modelCode);
  const resolvedProvider = request.provider ?? entry?.provider ?? "mock";
  const resolvedMode = mode === "mock" || resolvedProvider === "mock" ? "mock" : "live";
  const operation = entry?.capabilities.operation ?? (resolvedProvider === "mock" ? "mock_llm" : `${resolvedProvider}_llm`);
  const resolvedEndpoint = request.endpoint || entry?.endpoint || null;
  const providerModelId = entry?.capabilities.providerModelId ?? null;
  const nonSystemMessages = request.messages.filter((message) => message.role !== "system");
  const texts = nonSystemMessages.map((message) => message.content);
  const inlineImages = nonSystemMessages.flatMap((message) => message.images ?? []);
  const ctx = request.logContext;
  const baseMeta = {
    messageCount: request.messages.length,
    jsonMode: Boolean(request.jsonMode),
    referenceCount: inlineImages.length,
    ...(ctx?.processSource ? { processSource: ctx.processSource } : {}),
  };

  try {
    if (request.db && isLlmSupportedProvider(resolvedProvider)) {
      const providerCfg = await getEffectiveProviderConfig(request.db, resolvedProvider);
      if (!providerCfg.enabled) {
        throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
      }
    }

    if (resolvedMode === "mock") {
      await moderateContent({ live: false, stage: "input", texts, inlineImages });
      const text = mockFallback();
      await recordAiProviderLog(request.db, {
        provider: resolvedProvider,
        providerMode: "mock",
        category: "llm",
        operation,
        feature: ctx?.feature ?? "llm",
        modelCode: request.modelCode,
        providerModelId,
        endpoint: resolvedEndpoint,
        status: "SUCCESS",
        httpStatus: 200,
        startedAt,
        jobId: ctx?.jobId ?? null,
        ownerUserId: ctx?.ownerUserId ?? null,
        estimatedCostMicroUsd: 0,
        actualCostMicroUsd: 0,
        metadata: {
          ...baseMeta,
          authSource: "mock",
          outputKind: "text",
        },
      });
      return { text, provider: "mock", model: request.modelCode };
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

    const actualCostMicroUsd = calculateLlmActualMicroUsd(request.modelCode, result.usage);
    const telemetry = result.telemetry ?? getExecutionTelemetry(result);
    await recordAiProviderLog(db, {
      provider: resolvedProvider,
      providerMode: "live",
      category: "llm",
      operation,
      feature: ctx?.feature ?? "llm",
      modelCode: request.modelCode,
      providerModelId: telemetry?.providerModelId ?? result.model ?? providerModelId,
      endpoint: resolvedEndpoint,
      status: "SUCCESS",
      httpStatus: telemetry?.httpStatus ?? 200,
      startedAt,
      providerKeyId: telemetry?.keyId ?? null,
      keyLabelSnapshot: telemetry?.keyLabel ?? null,
      keyPrefixSnapshot: telemetry?.keyPrefix ?? null,
      failoverAttempts: telemetry?.failoverAttempts ?? 0,
      jobId: ctx?.jobId ?? null,
      ownerUserId: ctx?.ownerUserId ?? null,
      providerRequestId: telemetry?.providerRequestId ?? null,
      inputTokens: result.usage?.inputTokens ?? null,
      outputTokens: result.usage?.outputTokens ?? null,
      cachedTokens: result.usage?.cachedTokens ?? null,
      estimatedCostMicroUsd: ctx?.estimatedCostMicroUsd ?? entry?.estimatedCostMicroUsd ?? null,
      actualCostMicroUsd: actualCostMicroUsd ?? null,
      metadata: {
        ...baseMeta,
        outputKind: "text",
        ...(telemetry?.region ? { region: telemetry.region } : {}),
        ...(telemetry?.authSource ? { authSource: telemetry.authSource } : {}),
        ...(telemetry?.failoverErrors?.length
          ? { failoverErrors: telemetry.failoverErrors }
          : {}),
      },
    });
    return result;
  } catch (error) {
    const classified = classifyProviderLogError(error);
    await recordAiProviderLog(request.db, {
      provider: resolvedProvider,
      providerMode: resolvedMode,
      category: "llm",
      operation,
      feature: ctx?.feature ?? "llm",
      modelCode: request.modelCode,
      providerModelId,
      endpoint: resolvedEndpoint,
      status: classified.status,
      httpStatus: classified.httpStatus,
      startedAt,
      providerKeyId: classified.telemetry?.keyId ?? null,
      keyLabelSnapshot: classified.telemetry?.keyLabel ?? null,
      keyPrefixSnapshot: classified.telemetry?.keyPrefix ?? null,
      failoverAttempts: classified.telemetry?.failoverAttempts ?? 0,
      jobId: ctx?.jobId ?? null,
      ownerUserId: ctx?.ownerUserId ?? null,
      estimatedCostMicroUsd: resolvedMode === "live" ? (ctx?.estimatedCostMicroUsd ?? entry?.estimatedCostMicroUsd ?? null) : 0,
      errorCode: classified.errorCode,
      errorCategory: classified.errorCategory,
      errorMessage: classified.errorMessage,
      metadata: {
        ...baseMeta,
        ...(resolvedMode === "mock" ? { authSource: "mock" } : {}),
        ...(classified.telemetry?.region ? { region: classified.telemetry.region } : {}),
        ...(classified.telemetry?.authSource ? { authSource: classified.telemetry.authSource } : {}),
        ...(classified.telemetry?.failoverErrors?.length
          ? { failoverErrors: classified.telemetry.failoverErrors }
          : {}),
      },
    });
    throw error;
  }
}
