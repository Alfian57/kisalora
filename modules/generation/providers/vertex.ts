import { writeFile } from "node:fs/promises";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { getProviderMediaHostSuffixes } from "@/lib/config";
import {
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type ModelCapabilities,
} from "../model-registry";
import { buildVertexApiBaseUrl, getEffectiveProviderConfig } from "./config-store";
import {
  classifyProviderHttpError,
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
import { executeWithVertexAuth, invalidateVertexTokenCache } from "./vertex-auth";
import { attachExecutionTelemetry } from "./usage-logger";

const vertexGenerateContentResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z
            .array(
              z.object({
                text: z.string().optional(),
                inlineData: z
                  .object({
                    mimeType: z.string(),
                    data: z.string(),
                  })
                  .optional(),
              }),
            )
            .min(1),
        }),
      }),
    )
    .min(1),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      cachedContentTokenCount: z.number().optional(),
    })
    .optional(),
});

const SAFETY_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

export function resolveVertexLocationForModel(modelId: string, configuredLocation: string): string {
  const lower = modelId.toLowerCase();
  if (
    lower.startsWith("gemini-nano-banana-")
    || lower.startsWith("gemini-4")
    || lower.startsWith("gemini-3.5")
    || lower.startsWith("gemini-omni")
    || lower.includes("-omni-")
  ) {
    return "global";
  }
  return configuredLocation || "global";
}

function parseVertexGenerateContentResponse(raw: unknown, context: string) {
  if (raw && typeof raw === "object") {
    const rec = raw as {
      promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
      candidates?: Array<{ finishReason?: string }>;
    };
    const promptBlock = rec.promptFeedback?.blockReason;
    if (promptBlock && promptBlock !== "BLOCK_REASON_UNSPECIFIED") {
      throw new ProviderApiError({
        provider: "vertex",
        message: rec.promptFeedback?.blockReasonMessage || `${context} was blocked by safety filters (${promptBlock}).`,
        status: 422,
        code: "CONTENT_POLICY_BLOCKED",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }
    const finishReason = rec.candidates?.[0]?.finishReason;
    if (finishReason && SAFETY_FINISH_REASONS.has(finishReason)) {
      throw new ProviderApiError({
        provider: "vertex",
        message: `${context} was stopped by safety filters (${finishReason}).`,
        status: 422,
        code: "CONTENT_POLICY_BLOCKED",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }
  }
  const parsed = vertexGenerateContentResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderApiError({
      provider: "vertex",
      message: `${context} returned an empty or invalid response payload.`,
      status: 502,
      code: "VERTEX_INVALID_RESPONSE",
      category: "PROVIDER_OUTAGE",
      shouldFailover: true,
    });
  }
  return parsed.data;
}

async function throwVertexHttpError(response: Response, context: string, keyId: string | null): Promise<never> {
  if (response.status === 401) {
    invalidateVertexTokenCache(keyId);
  }
  const body = await response.text().catch(() => "");
  const classified = classifyProviderHttpError("vertex", response.status, body);
  let detail = `${context} failed (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; status?: string } };
    if (parsed.error?.message) detail = parsed.error.message;
  } catch {
    if (body) detail = `${detail}: ${body.slice(0, 200)}`;
  }
  throw new ProviderApiError({
    provider: "vertex",
    message: detail,
    status: response.status,
    code: classified.code,
    category: classified.category,
    shouldFailover: classified.shouldFailover,
  });
}

function gcsUriToHttpsMediaUrl(gcsUri: string): string {
  const match = /^gs:\/\/([^/]+)\/(.+)$/.exec(gcsUri.trim());
  if (!match) {
    throw new ProviderApiError({
      provider: "vertex",
      message: "Vertex AI returned an unsupported GCS URI.",
      status: 502,
      code: "VERTEX_INVALID_GCS_URI",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  }
  const [, bucket, objectPath] = match;
  return `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket!)}/o/${encodeURIComponent(objectPath!)}?alt=media`;
}

export async function completeVertexLlm(
  db: Database,
  request: LlmRequest,
): Promise<LlmResponse> {
  const entry = getModelRegistryEntry(request.modelCode);
  const modelId =
    entry?.capabilities.providerModelId
    || (request.endpoint?.startsWith("vertex/llm/") ? request.endpoint.slice("vertex/llm/".length) : request.endpoint)
    || "gemini-3.5-flash-lite";
  const maxOutputTokens = request.maxOutputTokens ?? entry?.capabilities.maxOutputTokens ?? 2500;
  const temperature = request.temperature ?? 0.6;

  const systemParts = request.messages
    .filter((m) => m.role === "system")
    .map((m) => ({ text: m.content }));

  const contents = request.messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (m.content) parts.push({ text: m.content });
      for (const img of m.images ?? []) {
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64Data } });
      }
      for (const aud of m.audio ?? []) {
        parts.push({ inlineData: { mimeType: aud.mimeType, data: aud.base64Data } });
      }
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts,
      };
    });

  const exec = await executeWithVertexAuth(db, async (ctx) => {
    const location = resolveVertexLocationForModel(modelId, ctx.location);
    const baseUrl = buildVertexApiBaseUrl(location);
    const url = `${baseUrl}/v1/projects/${encodeURIComponent(ctx.projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(modelId)}:generateContent`;

    const response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(90_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ctx.accessToken}`,
      },
      body: JSON.stringify({
        ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
        contents,
        generationConfig: {
          maxOutputTokens,
          temperature,
          ...(request.jsonMode ? { responseMimeType: "application/json" } : {}),
          ...(request.jsonMode && request.responseSchema ? { responseSchema: request.responseSchema } : {}),
        },
      }),
    });

    if (!response.ok) {
      await throwVertexHttpError(response, `Vertex Gemini LLM (${modelId})`, ctx.keyId);
    }

    const parsed = parseVertexGenerateContentResponse(await response.json(), `Vertex Gemini LLM (${modelId})`);
    const text = parsed.candidates[0]!.content.parts
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (!text) {
      throw new ProviderApiError({
        provider: "vertex",
        message: "Vertex Gemini returned empty text content.",
        status: 502,
        code: "VERTEX_EMPTY_RESPONSE",
        category: "PROVIDER_OUTAGE",
        shouldFailover: true,
      });
    }

    return {
      text,
      location,
      httpStatus: response.status,
      usage: {
        inputTokens: parsed.usageMetadata?.promptTokenCount,
        outputTokens: parsed.usageMetadata?.candidatesTokenCount,
        cachedTokens: parsed.usageMetadata?.cachedContentTokenCount,
      },
    };
  });

  const response: LlmResponse = {
    text: exec.result.text,
    provider: "vertex",
    model: modelId,
    usage: exec.result.usage,
  };
  attachExecutionTelemetry(response, {
    keyId: exec.keyId,
    keyLabel: exec.keyLabel,
    keyPrefix: exec.keyPrefix,
    failoverAttempts: exec.failoverAttempts,
    failoverErrors: exec.failoverErrors,
    authSource: exec.authSource,
    region: exec.result.location ?? exec.region,
    httpStatus: exec.result.httpStatus,
    providerModelId: modelId,
  });
  return response;
}

function normalizeImageSizeForVertex(raw?: string): "1K" | "2K" | "4K" {
  const upper = (raw ?? "1K").toUpperCase();
  if (upper === "4K") return "4K";
  if (upper === "2K") return "2K";
  return "1K";
}

function normalizeVeoResolution(raw?: string): "720p" | "1080p" {
  return raw?.toLowerCase() === "1080p" ? "1080p" : "720p";
}

export const vertexMediaAdapter: MediaProviderAdapter = {
  provider: "vertex",

  async isConfigured(db: Database): Promise<boolean> {
    const cfg = await getEffectiveProviderConfig(db, "vertex");
    if (!cfg.enabled) return false;
    return hasConfiguredProviderCredential(db, "vertex");
  },

  allowedMediaHostSuffixes(): string[] {
    return getProviderMediaHostSuffixes("vertex");
  },

  async submitOrExecute(
    db: Database,
    input: MediaGenerationInput,
    directOutputPath: string,
  ): Promise<MediaExecutionOutcome> {
    const entry = getModelRegistryEntry(input.modelCode);
    const capabilities: ModelCapabilities = input.capabilitiesOverride ?? entry?.capabilities ?? {};
    const operation = capabilities.operation ?? "vertex_image";
    const modelId = capabilities.providerModelId ?? "gemini-nano-banana-2.1";
    const endpoint = input.endpointOverride || entry?.endpoint || `vertex/${operation}/${modelId}`;

    // 1. Nano Banana Image Generation & Localized Mask Editing (sync inline base64)
    if (operation === "vertex_image") {
      const exec = await executeWithVertexAuth(db, async (ctx) => {
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        const isSheet = Boolean(input.parameters.sheetLayout || input.parameters.locationMultiAngle);
        const maxRefs = capabilities.maxReferences ?? 14;

        for (const ref of input.references.slice(0, maxRefs)) {
          const rawBuf = await readSafeFileBuffer(ref.path, 15_000_000, "vertex");
          const optimized = await optimizeReferenceImageForProvider(rawBuf, ref.mime, { isSheet });
          parts.push({
            inlineData: {
              mimeType: optimized.mime,
              data: optimized.buffer.toString("base64"),
            },
          });
        }

        let promptText = input.parameters.prompt ?? "";
        if (input.maskReference) {
          const maskBuf = await readSafeFileBuffer(input.maskReference.path, 15_000_000, "vertex");
          const optMask = await optimizeReferenceImageForProvider(maskBuf, input.maskReference.mime, { format: "png" });
          parts.push({
            inlineData: {
              mimeType: optMask.mime,
              data: optMask.buffer.toString("base64"),
            },
          });
          promptText = `Apply the edit ONLY inside the white highlighted mask region of the final mask image while preserving all unmasked pixels, identity, framing, and lighting from the original image. Edit instruction: ${promptText}`;
        }

        parts.push({ text: promptText });

        const location = resolveVertexLocationForModel(modelId, ctx.location);
        const baseUrl = buildVertexApiBaseUrl(location);
        const url = `${baseUrl}/v1/projects/${encodeURIComponent(ctx.projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(modelId)}:generateContent`;

        const response = await fetch(url, {
          method: "POST",
          signal: AbortSignal.timeout(120_000),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ctx.accessToken}`,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              responseModalities: ["IMAGE"],
              imageConfig: {
                aspectRatio: input.parameters.aspectRatio ?? "16:9",
                imageSize: normalizeImageSizeForVertex(input.parameters.resolution ?? capabilities.resolution),
              },
            },
          }),
        });

        if (!response.ok) {
          await throwVertexHttpError(response, `Vertex Image (${modelId})`, ctx.keyId);
        }

        const parsed = parseVertexGenerateContentResponse(await response.json(), `Vertex Image (${modelId})`);
        const imagePart = parsed.candidates[0]!.content.parts.find(
          (p) => p.inlineData && p.inlineData.mimeType.startsWith("image/"),
        );
        if (!imagePart?.inlineData?.data) {
          throw new ProviderApiError({
            provider: "vertex",
            message: "Vertex Image generation returned no image data.",
            status: 502,
            code: "VERTEX_EMPTY_IMAGE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        const bytes = Buffer.from(imagePart.inlineData.data, "base64");
        if (!bytes.length) {
          throw new ProviderApiError({
            provider: "vertex",
            message: "Vertex Image returned empty image buffer.",
            status: 502,
            code: "VERTEX_EMPTY_IMAGE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        await writeFile(directOutputPath, bytes, { flag: "wx", mode: 0o640 });
        return { bytesWritten: bytes.length };
      });

      return {
        kind: "direct_file",
        endpoint,
        keyId: exec.keyId,
        bytesWritten: exec.result.bytesWritten,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: exec.authSource,
          region: resolveVertexLocationForModel(modelId, exec.region ?? "global"),
          httpStatus: 200,
          providerModelId: modelId,
        },
      };
    }

    // 2. Gemini Omni 1.2 Flash Video Generation (multimodal generateContent returning inline video)
    if (operation === "vertex_omni") {
      const durationSeconds = resolveEffectiveDurationSeconds(
        capabilities,
        input.parameters.durationSeconds,
      );
      const exec = await executeWithVertexAuth(db, async (ctx) => {
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        const roleLabels: string[] = [];
        const omniRefs = input.references.slice(0, capabilities.maxReferences ?? 3);
        for (const [idx, ref] of omniRefs.entries()) {
          const rawBuf = await readSafeFileBuffer(ref.path, 15_000_000, "vertex");
          const optimized = await optimizeReferenceImageForProvider(rawBuf, ref.mime);
          parts.push({ inlineData: { mimeType: optimized.mime, data: optimized.buffer.toString("base64") } });
          if (ref.role || ref.label) {
            roleLabels.push(`Image ${idx + 1} [${ref.role ?? "reference"}]: ${ref.label ?? "visual anchor"}`);
          }
        }
        if (input.endReference) {
          const rawEnd = await readSafeFileBuffer(input.endReference.path, 15_000_000, "vertex");
          const optEnd = await optimizeReferenceImageForProvider(rawEnd, input.endReference.mime);
          parts.push({ inlineData: { mimeType: optEnd.mime, data: optEnd.buffer.toString("base64") } });
          roleLabels.push(`Image ${omniRefs.length + 1} [end_frame]: target closing keyframe`);
        }
        const rawPrompt = input.parameters.prompt ?? "";
        const labeledPrompt = roleLabels.length > 0 && !rawPrompt.includes("Image 1")
          ? `${roleLabels.join("; ")}.\n\n${rawPrompt}`
          : rawPrompt;
        parts.push({ text: labeledPrompt });

        const location = resolveVertexLocationForModel(modelId, ctx.location);
        const baseUrl = buildVertexApiBaseUrl(location);
        const url = `${baseUrl}/v1/projects/${encodeURIComponent(ctx.projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(modelId)}:generateContent`;

        const response = await fetch(url, {
          method: "POST",
          signal: AbortSignal.timeout(300_000),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ctx.accessToken}`,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              responseModalities: ["VIDEO", "AUDIO"],
              videoConfig: {
                task: input.references.length > 0 || input.endReference ? "IMAGE_TO_VIDEO" : "TEXT_TO_VIDEO",
                aspectRatio: input.parameters.aspectRatio ?? "16:9",
                durationSeconds,
                resolution: normalizeVeoResolution(input.parameters.resolution ?? capabilities.resolution),
              },
            },
          }),
        });

        if (!response.ok) {
          await throwVertexHttpError(response, `Vertex Gemini Omni (${modelId})`, ctx.keyId);
        }

        const parsed = parseVertexGenerateContentResponse(await response.json(), `Vertex Gemini Omni (${modelId})`);
        const videoPart = parsed.candidates[0]!.content.parts.find(
          (p) => p.inlineData && p.inlineData.mimeType.startsWith("video/"),
        );
        if (!videoPart?.inlineData?.data) {
          throw new ProviderApiError({
            provider: "vertex",
            message: "Vertex Gemini Omni returned no video data.",
            status: 502,
            code: "VERTEX_EMPTY_VIDEO",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        const bytes = Buffer.from(videoPart.inlineData.data, "base64");
        await writeFile(directOutputPath, bytes, { flag: "wx", mode: 0o640 });
        return { bytesWritten: bytes.length };
      });

      return {
        kind: "direct_file",
        endpoint,
        keyId: exec.keyId,
        bytesWritten: exec.result.bytesWritten,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: exec.authSource,
          region: resolveVertexLocationForModel(modelId, exec.region ?? "global"),
          httpStatus: 200,
          providerModelId: modelId,
        },
      };
    }

    // 3. Veo 3.1 Video Generation (async predictLongRunning + fetchPredictOperation)
    if (operation === "vertex_veo") {
      const durationSeconds = resolveEffectiveDurationSeconds(
        capabilities,
        input.parameters.durationSeconds,
      );
      const resolution = normalizeVeoResolution(input.parameters.resolution ?? capabilities.resolution);
      const generateAudio = input.parameters.generateAudio === true;
      const inputMode = input.parameters.videoInputMode;
      const useReferenceIngredients =
        inputMode === "reference_ingredients" || (inputMode !== "start_frame" && inputMode !== "start_end_frame" && input.references.length > 1);

      // Hard API contract enforcement: Vertex Veo does NOT allow mixing referenceImages with image/lastFrame
      if (useReferenceIngredients && input.endReference) {
        throw new ProviderApiError({
          provider: "vertex",
          message: "Vertex Veo does not allow combining referenceImages (ingredients mode) with lastFrame (end reference).",
          status: 422,
          code: "INVALID_VIDEO_INPUT_MODE",
          category: "BAD_REQUEST",
          shouldFailover: false,
        });
      }

      const exec = await executeWithVertexAuth(db, async (ctx) => {
        const instance: Record<string, unknown> = {
          prompt: input.parameters.prompt ?? "",
        };

        if (useReferenceIngredients && input.references.length > 0) {
          const refImages = [];
          for (const ref of input.references.slice(0, 3)) {
            const rawBuf = await readSafeFileBuffer(ref.path, 20_000_000, "vertex");
            const opt = await optimizeReferenceImageForProvider(rawBuf, ref.mime, { format: "jpeg" });
            refImages.push({
              image: {
                bytesBase64Encoded: opt.buffer.toString("base64"),
                mimeType: opt.mime,
              },
              referenceType: "asset",
            });
          }
          instance.referenceImages = refImages;
        } else if (input.references.length >= 1) {
          const rawBuf = await readSafeFileBuffer(input.references[0]!.path, 20_000_000, "vertex");
          const opt = await optimizeReferenceImageForProvider(rawBuf, input.references[0]!.mime, { format: "jpeg" });
          instance.image = {
            bytesBase64Encoded: opt.buffer.toString("base64"),
            mimeType: opt.mime,
          };
        }

        if (input.endReference && !useReferenceIngredients) {
          const rawEnd = await readSafeFileBuffer(input.endReference.path, 20_000_000, "vertex");
          const optEnd = await optimizeReferenceImageForProvider(rawEnd, input.endReference.mime, { format: "jpeg" });
          instance.lastFrame = {
            bytesBase64Encoded: optEnd.buffer.toString("base64"),
            mimeType: optEnd.mime,
          };
        }

        const parameters: Record<string, unknown> = {
          aspectRatio: input.parameters.aspectRatio === "9:16" ? "9:16" : "16:9",
          durationSeconds,
          resolution,
          generateAudio,
          sampleCount: 1,
          ...(input.parameters.negativePrompt ? { negativePrompt: input.parameters.negativePrompt } : {}),
          ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
          ...(ctx.videoStorageUri ? { storageUri: ctx.videoStorageUri } : {}),
        };

        const baseUrl = buildVertexApiBaseUrl(ctx.videoLocation);
        const url = `${baseUrl}/v1/projects/${encodeURIComponent(ctx.projectId)}/locations/${encodeURIComponent(ctx.videoLocation)}/publishers/google/models/${encodeURIComponent(modelId)}:predictLongRunning`;

        const response = await fetch(url, {
          method: "POST",
          signal: AbortSignal.timeout(120_000),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ctx.accessToken}`,
          },
          body: JSON.stringify({ instances: [instance], parameters }),
        });

        if (!response.ok) {
          await throwVertexHttpError(response, `Vertex Veo (${modelId})`, ctx.keyId);
        }

        const data = (await response.json()) as { name?: string };
        if (!data.name) {
          throw new ProviderApiError({
            provider: "vertex",
            message: "Vertex Veo predictLongRunning did not return operation name.",
            status: 502,
            code: "VERTEX_INVALID_OPERATION",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        return data.name;
      });

      return {
        kind: "async_submitted",
        operation: "vertex_veo",
        requestId: exec.result,
        endpoint,
        keyId: exec.keyId,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: exec.authSource,
          region: exec.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: modelId,
        },
      };
    }

    throw new ProviderApiError({
      provider: "vertex",
      message: `Unsupported Vertex media operation: ${operation}`,
      status: 400,
      code: "UNSUPPORTED_OPERATION",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  },

  async waitForAsyncResult(
    db: Database,
    _operation: string,
    operationName: string,
    options,
  ): Promise<MediaAsyncPollResult> {
    const entry = getModelRegistryEntry(options.modelCode);
    const modelId = options.capabilities.providerModelId ?? entry?.capabilities.providerModelId ?? "veo-3.1-fast-generate-001";
    const deadline = Date.now() + 25 * 60_000;
    let delayMs = 3000;
    let polls = 0;

    while (Date.now() < deadline) {
      polls += 1;
      if (polls % 10 === 0 && options.extendLease) {
        await options.extendLease();
      }

      const { result: poll } = await executeWithVertexAuth(
        db,
        async (ctx) => {
          const baseUrl = buildVertexApiBaseUrl(ctx.videoLocation);
          const url = `${baseUrl}/v1/projects/${encodeURIComponent(ctx.projectId)}/locations/${encodeURIComponent(ctx.videoLocation)}/publishers/google/models/${encodeURIComponent(modelId)}:fetchPredictOperation`;

          const response = await fetch(url, {
            method: "POST",
            signal: AbortSignal.timeout(45_000),
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${ctx.accessToken}`,
            },
            body: JSON.stringify({ operationName }),
          });

          if (!response.ok) {
            await throwVertexHttpError(response, `Vertex Veo poll (${modelId})`, ctx.keyId);
          }

          const data = (await response.json()) as {
            done?: boolean;
            error?: { code?: number; message?: string };
            response?: {
              videos?: Array<{ bytesBase64Encoded?: string; gcsUri?: string; mimeType?: string }>;
            };
          };

          if (data.error) {
            throw new ProviderApiError({
              provider: "vertex",
              message: data.error.message || "Vertex Veo operation failed.",
              status: 422,
              code: "VERTEX_VEO_FAILED",
              category: "BAD_REQUEST",
              shouldFailover: false,
            });
          }

          if (!data.done) return { done: false as const };

          const firstVideo = data.response?.videos?.[0];
          if (firstVideo?.bytesBase64Encoded) {
            const bytes = Buffer.from(firstVideo.bytesBase64Encoded, "base64");
            await writeFile(options.directOutputPath, bytes, { flag: "wx", mode: 0o640 });
            return { done: true as const, kind: "direct_file" as const, bytesWritten: bytes.length };
          }
          if (firstVideo?.gcsUri) {
            return {
              done: true as const,
              kind: "url" as const,
              url: gcsUriToHttpsMediaUrl(firstVideo.gcsUri),
              authBearerToken: ctx.accessToken,
            };
          }

          throw new ProviderApiError({
            provider: "vertex",
            message: "Vertex Veo completed without video bytes or GCS URI.",
            status: 502,
            code: "VERTEX_EMPTY_VIDEO",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        },
        { preferredKeyId: options.keyId ?? null, allowDisabled: true },
      );

      if (poll.done) {
        if (poll.kind === "direct_file") {
          return { kind: "direct_file", bytesWritten: poll.bytesWritten, pollCount: polls };
        }
        return { kind: "url", url: poll.url, authBearerToken: poll.authBearerToken, pollCount: polls };
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(10_000, Math.round(delayMs * 1.35));
    }

    throw new ProviderApiError({
      provider: "vertex",
      message: "Timed out waiting for Vertex Veo operation.",
      status: 504,
      code: "VERTEX_TIMEOUT",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  },
};
