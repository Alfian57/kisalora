import { z } from "zod";
import type { Database } from "@/db/connect";
import { getProviderMediaHostSuffixes } from "@/lib/config";
import {
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type AspectRatio,
  type ModelCapabilities,
} from "../model-registry";
import { buildAlibabaApiBaseUrl, getEffectiveProviderConfig } from "./config-store";
import {
  classifyProviderHttpError,
  executeWithProviderKey,
  getDecryptedProviderCredentialById,
  hasConfiguredProviderCredential,
  ProviderApiError,
} from "./key-pool";
import { optimizeReferenceImageForProvider, readSafeFileBuffer } from "./media-utils";
import type {
  LlmRequest,
  LlmResponse,
  MediaAsyncPollResult,
  MediaExecutionOutcome,
  MediaGenerationInput,
  MediaProviderAdapter,
} from "./types";
import { attachExecutionTelemetry } from "./usage-logger";

const openAiCompatibleSchema = z.object({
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

async function throwAlibabaHttpError(response: Response, context: string): Promise<never> {
  const body = await response.text().catch(() => "");
  const classified = classifyProviderHttpError("alibaba", response.status, body);
  let detail = `${context} failed (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(body) as {
      message?: string;
      error?: { message?: string; code?: string };
      code?: string;
    };
    if (parsed.error?.message) detail = parsed.error.message;
    else if (parsed.message) detail = parsed.message;
  } catch {
    if (body) detail = `${detail}: ${body.slice(0, 200)}`;
  }
  throw new ProviderApiError({
    provider: "alibaba",
    message: detail,
    status: response.status,
    code: classified.code,
    category: classified.category,
    shouldFailover: classified.shouldFailover,
  });
}

function mapAspectRatioToAlibabaSize(aspectRatio?: AspectRatio, resolution?: string): string {
  const is2k = resolution?.toUpperCase() === "2K" || resolution?.toUpperCase() === "4K";
  switch (aspectRatio) {
    case "16:9":
      return is2k ? "1920*1080" : "1280*720";
    case "9:16":
      return is2k ? "1080*1920" : "720*1280";
    case "4:3":
      return is2k ? "1664*1248" : "1152*864";
    case "3:4":
      return is2k ? "1248*1664" : "864*1152";
    case "1:1":
    default:
      return is2k ? "1440*1440" : "1024*1024";
  }
}

function normalizeAlibabaVideoResolution(raw?: string): "480P" | "720P" | "1080P" {
  const upper = (raw ?? "720P").toUpperCase();
  if (upper === "480P") return "480P";
  if (upper === "1080P") return "1080P";
  return "720P";
}

export async function completeAlibabaLlm(
  db: Database,
  request: LlmRequest,
): Promise<LlmResponse> {
  const config = await getEffectiveProviderConfig(db, "alibaba");
  if (!config.enabled) {
    throw new ProviderApiError({
      provider: "alibaba",
      message: "Alibaba Model Studio provider is disabled.",
      status: 503,
      code: "PROVIDER_DISABLED",
      category: "MODEL_PERMISSION",
      shouldFailover: false,
    });
  }
  const baseUrl = buildAlibabaApiBaseUrl(config.endpointConfig);
  const entry = getModelRegistryEntry(request.modelCode);
  const modelId =
    entry?.capabilities.providerModelId
    || (request.endpoint?.startsWith("alibaba/llm/") ? request.endpoint.slice("alibaba/llm/".length) : request.endpoint)
    || "qwen3.8-flash";
  const maxOutputTokens = request.maxOutputTokens ?? entry?.capabilities.maxOutputTokens ?? 2500;
  const temperature = request.temperature ?? 0.6;

  const wireMessages = request.messages.map((msg) => {
    if (!msg.images || msg.images.length === 0) {
      return { role: msg.role, content: msg.content };
    }
    const contentParts: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    > = [];
    if (msg.content) contentParts.push({ type: "text", text: msg.content });
    for (const img of msg.images) {
      contentParts.push({
        type: "image_url",
        image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
      });
    }
    return { role: msg.role, content: contentParts };
  });

  const exec = await executeWithProviderKey(db, "alibaba", async ({ secret: apiKey }) => {
    const response = await fetch(`${baseUrl}/compatible-mode/v1/chat/completions`, {
      method: "POST",
      signal: AbortSignal.timeout(90_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        messages: wireMessages,
        max_tokens: maxOutputTokens,
        temperature,
        ...(request.jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
    });

    if (!response.ok) {
      await throwAlibabaHttpError(response, `Alibaba Qwen LLM (${modelId})`);
    }

    const parsed = openAiCompatibleSchema.parse(await response.json());
    const text = parsed.choices[0]?.message.content?.trim() ?? "";
    if (!text) {
      throw new ProviderApiError({
        provider: "alibaba",
        message: "Alibaba Model Studio returned empty content.",
        status: 502,
        code: "ALIBABA_EMPTY_RESPONSE",
        category: "PROVIDER_OUTAGE",
        shouldFailover: true,
      });
    }
    return {
      text,
      httpStatus: response.status,
      usage: {
        inputTokens: parsed.usage?.prompt_tokens,
        outputTokens: parsed.usage?.completion_tokens,
      },
    };
  });

  const response: LlmResponse = {
    text: exec.result.text,
    provider: "alibaba",
    model: modelId,
    usage: exec.result.usage,
  };
  attachExecutionTelemetry(response, {
    keyId: exec.keyId,
    keyLabel: exec.keyLabel,
    keyPrefix: exec.keyPrefix,
    failoverAttempts: exec.failoverAttempts,
    failoverErrors: exec.failoverErrors,
    authSource: "db_pool",
    region: config.endpointConfig.region ?? config.region,
    httpStatus: exec.result.httpStatus,
    providerModelId: modelId,
  });
  return response;
}

function extractAlibabaImageUrl(data: Record<string, unknown>): string | null {
  const output = data.output as Record<string, unknown> | undefined;
  if (!output) return null;
  const results = output.results as Array<{ url?: string }> | undefined;
  if (results?.[0]?.url) return results[0].url;
  const choices = output.choices as Array<{
    message?: { content?: Array<{ image?: string }> };
  }> | undefined;
  const choiceImg = choices?.[0]?.message?.content?.find((p) => typeof p.image === "string")?.image;
  return choiceImg ?? null;
}

export const alibabaMediaAdapter: MediaProviderAdapter = {
  provider: "alibaba",

  async isConfigured(db: Database): Promise<boolean> {
    const cfg = await getEffectiveProviderConfig(db, "alibaba");
    if (!cfg.enabled) return false;
    return hasConfiguredProviderCredential(db, "alibaba");
  },

  allowedMediaHostSuffixes(): string[] {
    return getProviderMediaHostSuffixes("alibaba");
  },

  async submitOrExecute(
    db: Database,
    input: MediaGenerationInput,
  ): Promise<MediaExecutionOutcome> {
    const config = await getEffectiveProviderConfig(db, "alibaba");
    if (!config.enabled) {
      throw new ProviderApiError({
        provider: "alibaba",
        message: "Alibaba Model Studio provider is disabled.",
        status: 503,
        code: "PROVIDER_DISABLED",
        category: "MODEL_PERMISSION",
        shouldFailover: false,
      });
    }
    const baseUrl = buildAlibabaApiBaseUrl(config.endpointConfig);
    const entry = getModelRegistryEntry(input.modelCode);
    const capabilities: ModelCapabilities = input.capabilitiesOverride ?? entry?.capabilities ?? {};
    const operation = capabilities.operation ?? "alibaba_image";
    const endpoint = input.endpointOverride || entry?.endpoint || `alibaba/${operation}`;

    // 1. Image Generation & Multi-Ref Editing (z-image-turbo, wan2.7-image, qwen-image-3.0, wan2.7-image-pro)
    if (operation === "alibaba_image") {
      const modelId = capabilities.providerModelId ?? "z-image-turbo";
      const isSheet = Boolean(input.parameters.sheetLayout || input.parameters.locationMultiAngle);
      const maxRefs = capabilities.maxReferences ?? 0;

      const exec = await executeWithProviderKey(db, "alibaba", async ({ secret: apiKey }) => {
        const content: Array<{ text: string } | { image: string }> = [];
        for (const ref of input.references.slice(0, maxRefs)) {
          const rawBuf = await readSafeFileBuffer(ref.path, 15_000_000, "alibaba");
          const opt = await optimizeReferenceImageForProvider(rawBuf, ref.mime, { isSheet });
          content.push({ image: `data:${opt.mime};base64,${opt.buffer.toString("base64")}` });
        }

        let promptText = input.parameters.prompt ?? "";
        if (input.maskReference && capabilities.supportsMaskInpaint) {
          const maskBuf = await readSafeFileBuffer(input.maskReference.path, 15_000_000, "alibaba");
          const optMask = await optimizeReferenceImageForProvider(maskBuf, input.maskReference.mime, { format: "png" });
          content.push({ image: `data:${optMask.mime};base64,${optMask.buffer.toString("base64")}` });
          promptText = `Edit ONLY the highlighted white mask region while keeping all other areas identical. Instruction: ${promptText}`;
        }
        content.push({ text: promptText });

        const parameters: Record<string, unknown> = {
          size: mapAspectRatioToAlibabaSize(
            input.parameters.aspectRatio,
            input.parameters.resolution ?? capabilities.resolution,
          ),
          watermark: false,
          ...(modelId === "z-image-turbo" ? { prompt_extend: false } : {}),
          ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
        };

        const isWanImageAsync = modelId.startsWith("wan2.7-image");
        const response = await fetch(
          `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`,
          {
            method: "POST",
            signal: AbortSignal.timeout(120_000),
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
              ...(isWanImageAsync ? { "X-DashScope-Async": "enable" } : {}),
            },
            body: JSON.stringify({
              model: modelId,
              input: {
                messages: [{ role: "user", content }],
              },
              parameters,
            }),
          },
        );

        if (!response.ok) {
          await throwAlibabaHttpError(response, `Alibaba Image (${modelId})`);
        }

        const data = (await response.json()) as Record<string, unknown>;
        const directUrl = extractAlibabaImageUrl(data);
        if (directUrl) {
          return { mode: "url" as const, url: directUrl };
        }
        const taskId = (data.output as { task_id?: string } | undefined)?.task_id;
        if (taskId) {
          return { mode: "async" as const, taskId };
        }
        throw new ProviderApiError({
          provider: "alibaba",
          message: "Alibaba Image generation returned neither image URL nor task_id.",
          status: 502,
          code: "ALIBABA_INVALID_RESPONSE",
          category: "PROVIDER_OUTAGE",
          shouldFailover: true,
        });
      });

      const telemetry = {
        keyId: exec.keyId,
        keyLabel: exec.keyLabel,
        keyPrefix: exec.keyPrefix,
        failoverAttempts: exec.failoverAttempts,
        failoverErrors: exec.failoverErrors,
        authSource: "db_pool" as const,
        region: config.endpointConfig.region ?? config.region,
        httpStatus: 200,
        providerModelId: modelId,
      };
      if (exec.result.mode === "url") {
        return { kind: "url", url: exec.result.url, endpoint, keyId: exec.keyId, telemetry };
      }
      return {
        kind: "async_submitted",
        operation: "alibaba_image",
        requestId: exec.result.taskId,
        endpoint,
        keyId: exec.keyId,
        telemetry: { ...telemetry, providerRequestId: exec.result.taskId },
      };
    }

    // 2. Async Video Generation (wan2.7-i2v / wan2.7-r2v / wan2.7-t2v / happywan)
    if (operation === "alibaba_video") {
      const hasStartImage = input.references.length > 0;
      const baseModelId = capabilities.providerModelId ?? "happywan";
      const isReferenceMode =
        input.parameters.videoInputMode === "reference_ingredients"
        || (input.parameters.videoInputMode === "multi_angle_sequence" && input.references.length > 1 && !input.endReference);
      const isWanStandard = baseModelId === "wan2.7-i2v";
      const modelId = !hasStartImage && capabilities.secondaryProviderModelId
        ? capabilities.secondaryProviderModelId
        : isWanStandard && isReferenceMode
          ? "wan2.7-r2v"
          : baseModelId;
      const duration = resolveEffectiveDurationSeconds(
        capabilities,
        input.parameters.durationSeconds,
      );
      const resolution = normalizeAlibabaVideoResolution(
        input.parameters.resolution ?? capabilities.resolution,
      );

      const exec = await executeWithProviderKey(db, "alibaba", async ({ secret: apiKey }) => {
        const media: Array<{ type: string; url: string }> = [];
        const positionalNotes: string[] = [];

        if (input.references.length > 0) {
          if (modelId === "wan2.7-r2v") {
            for (const [idx, ref] of input.references.slice(0, capabilities.maxReferences ?? 5).entries()) {
              const raw = await readSafeFileBuffer(ref.path, 15_000_000, "alibaba");
              const opt = await optimizeReferenceImageForProvider(raw, ref.mime, { format: "jpeg" });
              media.push({
                type: "reference_image",
                url: `data:${opt.mime};base64,${opt.buffer.toString("base64")}`,
              });
              positionalNotes.push(`Image ${idx + 1} (${ref.role ?? "reference"}${ref.label ? `: ${ref.label}` : ""})`);
            }
          } else {
            const firstRaw = await readSafeFileBuffer(input.references[0]!.path, 15_000_000, "alibaba");
            const firstOpt = await optimizeReferenceImageForProvider(firstRaw, input.references[0]!.mime, { format: "jpeg" });
            media.push({
              type: "first_frame",
              url: `data:${firstOpt.mime};base64,${firstOpt.buffer.toString("base64")}`,
            });

            for (const extraRef of input.references.slice(1, capabilities.maxReferences ?? 12)) {
              const raw = await readSafeFileBuffer(extraRef.path, 15_000_000, "alibaba");
              const opt = await optimizeReferenceImageForProvider(raw, extraRef.mime, { format: "jpeg" });
              media.push({
                type: "reference_image",
                url: `data:${opt.mime};base64,${opt.buffer.toString("base64")}`,
              });
            }
          }
        }

        if (input.endReference && modelId !== "wan2.7-r2v") {
          const endRaw = await readSafeFileBuffer(input.endReference.path, 15_000_000, "alibaba");
          const endOpt = await optimizeReferenceImageForProvider(endRaw, input.endReference.mime, { format: "jpeg" });
          media.push({
            type: "last_frame",
            url: `data:${endOpt.mime};base64,${endOpt.buffer.toString("base64")}`,
          });
        }

        if (input.audioReference && (capabilities.supportsDrivingAudio || capabilities.supportsAudioInput)) {
          const audBuf = await readSafeFileBuffer(input.audioReference.path, 20_000_000, "alibaba");
          media.push({
            type: "driving_audio",
            url: `data:${input.audioReference.mime};base64,${audBuf.toString("base64")}`,
          });
        }

        for (const [vIdx, extraVid] of (input.extraVideoReferences ?? []).slice(0, 4).entries()) {
          const vidBuf = await readSafeFileBuffer(extraVid.path, 50_000_000, "alibaba");
          media.push({
            type: "reference_video",
            url: `data:${extraVid.mime};base64,${vidBuf.toString("base64")}`,
          });
          if (modelId === "wan2.7-r2v") {
            positionalNotes.push(`Video ${vIdx + 1} (motion reference)`);
          }
        }

        for (const extraAud of (input.extraAudioReferences ?? []).slice(0, 4)) {
          const audBuf = await readSafeFileBuffer(extraAud.path, 20_000_000, "alibaba");
          media.push({
            type: "reference_audio",
            url: `data:${extraAud.mime};base64,${audBuf.toString("base64")}`,
          });
        }

        const rawPrompt = input.parameters.prompt ?? "";
        const finalPrompt =
          modelId === "wan2.7-r2v" && positionalNotes.length > 0 && !/\bImage 1\b/.test(rawPrompt)
            ? `References: ${positionalNotes.join("; ")}. ${rawPrompt}`
            : rawPrompt;

        const response = await fetch(
          `${baseUrl}/api/v1/services/aigc/video-generation/video-synthesis`,
          {
            method: "POST",
            signal: AbortSignal.timeout(120_000),
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
              "X-DashScope-Async": "enable",
            },
            body: JSON.stringify({
              model: modelId,
              input: {
                prompt: finalPrompt,
                ...(media.length > 0 ? { media } : {}),
              },
              parameters: {
                resolution,
                duration,
                ratio: input.parameters.aspectRatio ?? "16:9",
                watermark: false,
                ...(input.parameters.generateAudio !== undefined && capabilities.supportsNativeAudio
                  ? { audio: input.parameters.generateAudio }
                  : {}),
                ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
              },
            }),
          },
        );

        if (!response.ok) {
          await throwAlibabaHttpError(response, `Alibaba Video (${modelId})`);
        }

        const data = (await response.json()) as { output?: { task_id?: string } };
        if (!data.output?.task_id) {
          throw new ProviderApiError({
            provider: "alibaba",
            message: "Alibaba Video synthesis did not return a task_id.",
            status: 502,
            code: "ALIBABA_INVALID_RESPONSE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        return data.output.task_id;
      });

      return {
        kind: "async_submitted",
        operation: "alibaba_video",
        requestId: exec.result,
        endpoint,
        keyId: exec.keyId,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: "db_pool",
          region: config.endpointConfig.region ?? config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: modelId,
        },
      };
    }

    throw new ProviderApiError({
      provider: "alibaba",
      message: `Unsupported Alibaba media operation: ${operation}`,
      status: 400,
      code: "UNSUPPORTED_OPERATION",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  },

  async waitForAsyncResult(
    db: Database,
    operation: string,
    taskId: string,
    options,
  ): Promise<MediaAsyncPollResult> {
    const config = await getEffectiveProviderConfig(db, "alibaba");
    const baseUrl = buildAlibabaApiBaseUrl(config.endpointConfig);
    const deadline = Date.now() + 25 * 60_000;
    let delayMs = 3000;
    let polls = 0;

    while (Date.now() < deadline) {
      polls += 1;
      if (polls % 10 === 0 && options.extendLease) {
        await options.extendLease();
      }

      const { result: poll } = await executeWithProviderKey(
        db,
        "alibaba",
        async ({ secret: apiKey }) => {
          const response = await fetch(`${baseUrl}/api/v1/tasks/${encodeURIComponent(taskId)}`, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(30_000),
          });
          if (!response.ok) {
            await throwAlibabaHttpError(response, `Alibaba Task poll (${operation})`);
          }
          const data = (await response.json()) as {
            output?: {
              task_status?: string;
              video_url?: string;
              results?: Array<{ url?: string }>;
              message?: string;
              code?: string;
            };
          };
          const status = data.output?.task_status?.toUpperCase();
          if (status === "SUCCEEDED") {
            const url =
              data.output?.video_url
              || data.output?.results?.[0]?.url
              || extractAlibabaImageUrl(data as Record<string, unknown>);
            if (!url) {
              throw new ProviderApiError({
                provider: "alibaba",
                message: "Alibaba task succeeded without media download URL.",
                status: 502,
                code: "ALIBABA_EMPTY_RESULT",
                category: "PROVIDER_OUTAGE",
                shouldFailover: false,
              });
            }
            return { done: true as const, url };
          }
          if (status === "FAILED" || status === "CANCELED" || status === "UNKNOWN") {
            throw new ProviderApiError({
              provider: "alibaba",
              message: data.output?.message || `Alibaba task ended with status ${status}.`,
              status: 422,
              code: data.output?.code || "ALIBABA_TASK_FAILED",
              category: "BAD_REQUEST",
              shouldFailover: false,
            });
          }
          return { done: false as const };
        },
        { preferredKeyId: options.keyId ?? null },
      );

      if (poll.done) {
        return { kind: "url", url: poll.url, pollCount: polls };
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(10_000, Math.round(delayMs * 1.35));
    }

    throw new ProviderApiError({
      provider: "alibaba",
      message: "Timed out waiting for Alibaba Model Studio task.",
      status: 504,
      code: "ALIBABA_TIMEOUT",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  },
};

/**
 * Free, read-only metadata check against Alibaba Model Studio OpenAI-compatible models endpoint.
 */
export async function testAlibabaConnection(
  db: Database,
  options?: { keyId?: string | null },
): Promise<{
  ok: boolean;
  region: string;
  baseUrl: string;
  status: string;
  error: string | null;
}> {
  const config = await getEffectiveProviderConfig(db, "alibaba");
  const baseUrl = buildAlibabaApiBaseUrl(config.endpointConfig);
  const region = config.endpointConfig.region ?? config.region;

  try {
    let apiKey: string;
    if (options?.keyId) {
      const cred = await getDecryptedProviderCredentialById(db, "alibaba", options.keyId);
      if (!cred) {
        return {
          ok: false,
          region,
          baseUrl,
          status: "KEY_NOT_FOUND",
          error: "Alibaba credential not found or failed decryption.",
        };
      }
      apiKey = cred.secret;
    } else {
      const { result } = await executeWithProviderKey(db, "alibaba", async ({ secret }) => secret);
      apiKey = result;
    }

    const res = await fetch(`${baseUrl}/compatible-mode/v1/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      await throwAlibabaHttpError(res, "Alibaba Model Studio connection check");
    }

    return {
      ok: true,
      region,
      baseUrl,
      status: "CONNECTED",
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      region,
      baseUrl,
      status: err instanceof ProviderApiError ? err.code : "CONNECTION_FAILED",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
