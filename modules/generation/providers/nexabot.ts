import { execFile as execFileCallback } from "node:child_process";
import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { providerApiKeys } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getProviderMediaHostSuffixes } from "@/lib/config";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";
import { fetchSafePublicHttps } from "@/lib/net/ssrf";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { findCuratedVoice } from "@/modules/voice/catalog";
import {
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type AspectRatio,
  type ModelCapabilities,
} from "../model-registry";
import { buildNexabotApiBaseUrl, getEffectiveProviderConfig } from "./config-store";
import { ELEVENLABS_VOICE_NAME_TO_ID } from "./elevenlabs";
import {
  classifyProviderHttpError,
  executeWithProviderKey,
  getDecryptedProviderCredentialById,
  hasConfiguredProviderCredential,
  listProviderKeys,
  ProviderApiError,
  type PublicProviderKey,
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

const execFile = promisify(execFileCallback);

const MAX_NEXABOT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_NEXABOT_VIDEO_BYTES = 55 * 1024 * 1024;
const MAX_NEXABOT_BODY_BYTES = 75 * 1024 * 1024; // Safety headroom under NexaBot's 80 MB JSON body cap
const MAX_NEXABOT_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const MAX_POLL_DURATION_MS = 15 * 60_000;

const nexabotCreditResponseSchema = z.object({
  ok: z.boolean(),
  telegram_id: z.union([z.string(), z.number()]).optional(),
  registered: z.boolean().optional(),
  credit: z.number().optional(),
  muse_unlimited: z.object({
    active: z.boolean(),
    until: z.number().nullable().optional(),
  }).optional(),
  muse_api_unlimited: z.object({
    active: z.boolean(),
    until: z.number().nullable().optional(),
    parallel: z.number().optional(),
  }).optional(),
  api_unlimited: z.object({
    active: z.boolean(),
    until: z.number().nullable().optional(),
    parallel: z.number().optional(),
  }).optional(),
  premium_credit: z.object({
    balance: z.number(),
    active: z.boolean().optional(),
    until: z.number().nullable().optional(),
  }).optional(),
  error: z.string().optional(),
});

const nexabotSubmitSchema = z.object({
  ok: z.boolean(),
  job_id: z.string().min(1).optional(),
  error: z.string().optional(),
});

const nexabotJobStatusSchema = z.object({
  ok: z.boolean().optional(),
  job: z.object({
    id: z.string().optional(),
    status: z.string(),
    error: z.string().nullable().optional(),
    video_url: z.string().nullable().optional(),
    image_url: z.string().nullable().optional(),
    audio_url: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    download_url: z.string().nullable().optional(),
  }).optional(),
  status: z.string().optional(),
  error: z.string().nullable().optional(),
  video_url: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  audio_url: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  download_url: z.string().nullable().optional(),
});

const nexabotVoiceResponseSchema = z.object({
  ok: z.boolean(),
  url: z.string().min(1).optional(),
  error: z.string().optional(),
});

const nexabotSfxResponseSchema = z.object({
  ok: z.boolean(),
  clips: z.array(z.object({ url: z.string().min(1) })).optional(),
  error: z.string().optional(),
});

const nexabotChatResponseSchema = z.object({
  ok: z.boolean(),
  reply: z.string().optional(),
  text: z.string().optional(),
  model: z.string().optional(),
  error: z.string().optional(),
});

const nexabotVoicesListSchema = z.object({
  ok: z.boolean().optional(),
  voices: z.array(z.object({
    voice_id: z.string().optional(),
    id: z.string().optional(),
    name: z.string().optional(),
  })).optional(),
});

function parseNexabotErrorDetail(body: string, fallback: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: string; message?: string };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
  } catch {
    if (body.trim()) return `${fallback}: ${body.trim().slice(0, 200)}`;
  }
  return fallback;
}

async function throwNexabotHttpError(response: Response, context: string): Promise<never> {
  const body = await response.text().catch(() => "");
  const classified = classifyProviderHttpError("nexabot", response.status, body);
  const detail = parseNexabotErrorDetail(body, `${context} failed (HTTP ${response.status})`);
  throw new ProviderApiError({
    provider: "nexabot",
    message: detail,
    status: response.status,
    code: classified.code,
    category: classified.category,
    shouldFailover: classified.shouldFailover,
  });
}

function normalizeNexabotAspectRatio(aspectRatio?: AspectRatio): string {
  switch (aspectRatio) {
    case "9:16":
    case "1:1":
    case "4:3":
    case "3:4":
    case "16:9":
      return aspectRatio;
    default:
      return "16:9";
  }
}

function mapOmniRatio(aspectRatio?: AspectRatio): 1 | 2 {
  return aspectRatio === "9:16" || aspectRatio === "3:4" ? 2 : 1;
}

function mapOmniResolution(resolution?: string): 720 | 1080 {
  return resolution?.toLowerCase() === "1080p" ? 1080 : 720;
}

async function encodeImageAsDataUri(
  path: string,
  mime: string,
  slot?: string,
): Promise<string> {
  const raw = await readSafeFileBuffer(path, MAX_NEXABOT_IMAGE_BYTES, "nexabot");
  const isSheet = slot === "masterSheet" || slot === "accessoriesSheet";
  const optimized = await optimizeReferenceImageForProvider(raw, mime, {
    isSheet,
    format: "jpeg",
  });
  if (optimized.buffer.length > MAX_NEXABOT_IMAGE_BYTES) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "Reference image exceeds NexaBot 8 MB limit.",
      status: 422,
      code: "REFERENCE_TOO_LARGE",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  }
  return `data:${optimized.mime};base64,${optimized.buffer.toString("base64")}`;
}

async function encodeVideoAsDataUri(path: string, mime: string): Promise<string> {
  const raw = await readSafeFileBuffer(path, MAX_NEXABOT_VIDEO_BYTES, "nexabot");
  const safeMime = mime.startsWith("video/") ? mime : "video/mp4";
  return `data:${safeMime};base64,${raw.toString("base64")}`;
}

function assertBodyWithinNexabotLimit(payload: string): void {
  if (Buffer.byteLength(payload, "utf8") > MAX_NEXABOT_BODY_BYTES) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "Encoded media payload exceeds NexaBot 80 MB request body limit. Reduce reference count or clip size.",
      status: 422,
      code: "PAYLOAD_TOO_LARGE",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  }
}

async function fetchMediaStream(
  rawUrl: string,
  options?: { apiKey?: string },
): Promise<{ response: Response; contentType: string }> {
  const baseUrl = buildNexabotApiBaseUrl();
  const allowedHosts = getProviderMediaHostSuffixes("nexabot");
  const isRelative = rawUrl.startsWith("/");
  const resolvedUrl = isRelative ? `${baseUrl}${rawUrl}` : rawUrl;
  const isSameOrigin = resolvedUrl.startsWith(`${baseUrl}/`) || resolvedUrl === baseUrl;
  const headers: Record<string, string> = {};
  if (options?.apiKey && isSameOrigin) {
    headers["x-api-key"] = options.apiKey;
  }

  // Non-production mock HTTP servers (e.g. unit/integration tests with NEXABOT_BASE_URL=http://127.0.0.1:...)
  const useDirectFetch =
    process.env.NODE_ENV === "test"
    || (process.env.NODE_ENV !== "production" && !resolvedUrl.startsWith("https://"));

  let response: Response;
  if (useDirectFetch) {
    let currentTarget = resolvedUrl;
    response = await fetch(currentTarget, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(120_000),
    });
    // Follow at most 2 redirects, stripping x-api-key whenever crossing origins (e.g. nexabot.id -> supabase.co)
    for (let hop = 0; hop < 2 && response.status >= 300 && response.status < 400; hop += 1) {
      const location = response.headers.get("location");
      if (!location) break;
      currentTarget = new URL(location, currentTarget).toString();
      const nextSameOrigin = currentTarget.startsWith(`${baseUrl}/`);
      response = await fetch(currentTarget, {
        method: "GET",
        headers: nextSameOrigin ? headers : {},
        redirect: "manual",
        signal: AbortSignal.timeout(120_000),
      });
    }
  } else {
    // Production: fetchSafePublicHttps enforces DNS pinning, allowlist validation,
    // and automatic cross-origin auth-header stripping across up to 2 redirects.
    response = await fetchSafePublicHttps(resolvedUrl, allowedHosts, {
      headers,
      signal: AbortSignal.timeout(120_000),
      maxRedirects: 2,
    });
  }

  if (!response.ok || !response.body) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: `NexaBot media download failed (HTTP ${response.status}).`,
      status: response.status,
      code: `NEXABOT_DOWNLOAD_HTTP_${response.status}`,
      category: response.status >= 500 ? "PROVIDER_OUTAGE" : "BAD_REQUEST",
      shouldFailover: false,
    });
  }

  return {
    response,
    contentType: (response.headers.get("content-type") ?? "").toLowerCase(),
  };
}

async function writeResponseStreamToFile(
  response: Response,
  targetPath: string,
  maxBytes = MAX_NEXABOT_DOWNLOAD_BYTES,
): Promise<number> {
  if (!response.body) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "NexaBot returned an empty media stream.",
      status: 502,
      code: "NEXABOT_EMPTY_STREAM",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "NexaBot media file exceeds allowed size limit.",
      status: 502,
      code: "NEXABOT_FILE_TOO_LARGE",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  }

  let bytes = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        callback(new Error("NexaBot media file exceeds allowed size limit."));
        return;
      }
      callback(null, chunk);
    },
  });

  await pipeline(
    Readable.from(response.body as unknown as AsyncIterable<Uint8Array>),
    meter,
    createWriteStream(targetPath, { flags: "w", mode: 0o640 }),
  );

  if (bytes === 0) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "NexaBot returned a 0-byte media file.",
      status: 502,
      code: "NEXABOT_EMPTY_FILE",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  }

  return bytes;
}

async function downloadAndEnsureMp3(
  rawUrl: string,
  directOutputPath: string,
  apiKey?: string,
): Promise<number> {
  const { response, contentType } = await fetchMediaStream(rawUrl, { apiKey });
  const isAlreadyMp3 = contentType.includes("audio/mpeg") || rawUrl.toLowerCase().endsWith(".mp3");
  if (isAlreadyMp3) {
    return writeResponseStreamToFile(response, directOutputPath);
  }

  const tempRawPath = `${directOutputPath}.nexabot-raw`;
  try {
    await writeResponseStreamToFile(response, tempRawPath);
    await execFile(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-y",
        "-i",
        tempRawPath,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "192k",
        directOutputPath,
      ],
      { timeout: 60_000, maxBuffer: 512_000 },
    );
    const info = await stat(/* turbopackIgnore: true */ directOutputPath);
    if (!info.size) {
      throw new Error("Transcoded NexaBot audio file is empty.");
    }
    return info.size;
  } finally {
    await rm(tempRawPath, { force: true }).catch(() => undefined);
  }
}

async function resolveNexabotVoiceId(
  baseUrl: string,
  apiKey: string,
  requestedVoice?: string,
  language?: string,
): Promise<string> {
  const trimmed = requestedVoice?.trim();
  if (trimmed && trimmed.toLowerCase() !== "default") {
    const mappedByName = ELEVENLABS_VOICE_NAME_TO_ID[trimmed.toLowerCase()];
    if (mappedByName) return mappedByName;
    const curated = findCuratedVoice(trimmed);
    if (curated) {
      return ELEVENLABS_VOICE_NAME_TO_ID[curated.code] ?? curated.providerVoiceId;
    }
    if (/^[A-Za-z0-9_-]{16,64}$/.test(trimmed)) {
      return trimmed;
    }
  }
  const langQuery = language === "id" ? "id" : "en";
  try {
    const res = await fetch(`${baseUrl}/api/v1/voices?language=${encodeURIComponent(langQuery)}`, {
      method: "GET",
      headers: { "x-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const parsed = nexabotVoicesListSchema.safeParse(await res.json());
      const first = parsed.success ? parsed.data.voices?.[0] : undefined;
      const id = first?.voice_id || first?.id;
      if (id) return id;
    }
  } catch {
    // Fall back to standard ElevenLabs Rachel ID supported by NexaBot
  }
  return "21m00Tcm4TlvDq8ikWAM";
}

function buildNexabotChatBody(request: LlmRequest): {
  prompt: string;
  model: "nexa-llm";
  stream: false;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
} {
  const systemParts: string[] = [];
  const turns: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (const msg of request.messages) {
    if (msg.role === "system") {
      if (msg.content.trim()) systemParts.push(msg.content.trim());
    } else if (msg.content.trim()) {
      turns.push({ role: msg.role, content: msg.content.trim() });
    }
  }

  let latestPrompt = "";
  let history: Array<{ role: "user" | "assistant"; content: string }> = [];

  if (turns.length > 0 && turns[turns.length - 1]!.role === "user") {
    latestPrompt = turns[turns.length - 1]!.content;
    history = turns.slice(0, -1);
  } else if (turns.length > 0) {
    latestPrompt = turns.map((t) => `${t.role}: ${t.content}`).join("\n");
  }

  const systemPrefix = systemParts.length > 0
    ? `[SYSTEM INSTRUCTIONS]\n${systemParts.join("\n\n")}\n\n[USER REQUEST]\n`
    : "";
  const jsonHint = request.jsonMode
    ? "\n\nRespond strictly with a single valid JSON object and no extra commentary."
    : "";
  const prompt = `${systemPrefix}${latestPrompt}${jsonHint}`.slice(0, 12_000);

  // Trim history to stay safely under NexaBot's 20 turns / ~12,000 char ceiling
  const boundedHistory: Array<{ role: "user" | "assistant"; content: string }> = [];
  let charTotal = 0;
  for (let i = history.length - 1; i >= 0 && boundedHistory.length < 18; i -= 1) {
    const turn = history[i]!;
    if (charTotal + turn.content.length > 10_000) break;
    boundedHistory.unshift(turn);
    charTotal += turn.content.length;
  }

  return {
    prompt,
    model: "nexa-llm",
    stream: false,
    ...(boundedHistory.length > 0 ? { history: boundedHistory } : {}),
  };
}

export async function completeNexabotLlm(
  db: Database,
  request: LlmRequest,
): Promise<LlmResponse> {
  const config = await getEffectiveProviderConfig(db, "nexabot");
  if (!config.enabled) {
    throw new ProviderApiError({
      provider: "nexabot",
      message: "NexaBot provider is disabled.",
      status: 503,
      code: "PROVIDER_DISABLED",
      category: "MODEL_PERMISSION",
      shouldFailover: false,
    });
  }
  const baseUrl = buildNexabotApiBaseUrl();
  const body = buildNexabotChatBody(request);

  const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
    const response = await fetch(`${baseUrl}/api/v1/chat`, {
      method: "POST",
      signal: AbortSignal.timeout(90_000),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      await throwNexabotHttpError(response, "NexaBot Nexa LLM");
    }

    const parsed = nexabotChatResponseSchema.parse(await response.json());
    if (!parsed.ok) {
      throw new ProviderApiError({
        provider: "nexabot",
        message: parsed.error || "NexaBot LLM request failed.",
        status: 502,
        code: "NEXABOT_LLM_FAILED",
        category: "PROVIDER_OUTAGE",
        shouldFailover: true,
      });
    }

    const text = (parsed.reply ?? parsed.text ?? "").trim();
    if (!text) {
      throw new ProviderApiError({
        provider: "nexabot",
        message: "NexaBot LLM returned empty content.",
        status: 502,
        code: "NEXABOT_EMPTY_RESPONSE",
        category: "PROVIDER_OUTAGE",
        shouldFailover: true,
      });
    }

    return { text, model: parsed.model || "nexa-llm", httpStatus: response.status };
  });

  const response: LlmResponse = {
    text: exec.result.text,
    provider: "nexabot",
    model: exec.result.model,
  };
  attachExecutionTelemetry(response, {
    keyId: exec.keyId,
    keyLabel: exec.keyLabel,
    keyPrefix: exec.keyPrefix,
    failoverAttempts: exec.failoverAttempts,
    failoverErrors: exec.failoverErrors,
    authSource: "db_pool",
    region: config.region,
    httpStatus: exec.result.httpStatus,
    providerModelId: exec.result.model,
  });
  return response;
}

function summarizeNexabotTier(data: z.infer<typeof nexabotCreditResponseSchema>): {
  tierLabel: string;
  remainingScaled: number | null;
  metadataPatch: {
    nexabotRegularCredit?: number;
    nexabotPremiumCredit?: number;
    nexabotMuseApiUnlimitedActive?: boolean;
    nexabotMuseApiParallel?: number;
  };
} {
  const regular = typeof data.credit === "number" ? data.credit : undefined;
  const premium = typeof data.premium_credit?.balance === "number" ? data.premium_credit.balance : undefined;
  const museApiActive = Boolean(data.muse_api_unlimited?.active);
  const museApiParallel = data.muse_api_unlimited?.parallel;
  const apiUnlimitedActive = Boolean(data.api_unlimited?.active);

  const tierLabel = museApiActive
    ? `Muse API Unlimited${museApiParallel ? ` (${museApiParallel}p)` : ""}`
    : apiUnlimitedActive
      ? "API Unlimited"
      : `Credits (${regular?.toFixed(2) ?? "0"} / PC ${premium?.toFixed(2) ?? "0"})`;

  return {
    tierLabel: tierLabel.slice(0, 48),
    remainingScaled: premium !== undefined ? Math.round(premium * 100) : regular !== undefined ? Math.round(regular * 100) : null,
    metadataPatch: {
      ...(regular !== undefined ? { nexabotRegularCredit: regular } : {}),
      ...(premium !== undefined ? { nexabotPremiumCredit: premium } : {}),
      nexabotMuseApiUnlimitedActive: museApiActive,
      ...(museApiParallel !== undefined ? { nexabotMuseApiParallel: museApiParallel } : {}),
    },
  };
}

export const nexabotMediaAdapter: MediaProviderAdapter = {
  provider: "nexabot",

  async isConfigured(db: Database): Promise<boolean> {
    const cfg = await getEffectiveProviderConfig(db, "nexabot");
    if (!cfg.enabled) return false;
    return hasConfiguredProviderCredential(db, "nexabot");
  },

  allowedMediaHostSuffixes(): string[] {
    return getProviderMediaHostSuffixes("nexabot");
  },

  async submitOrExecute(
    db: Database,
    input: MediaGenerationInput,
    directOutputPath: string,
  ): Promise<MediaExecutionOutcome> {
    const config = await getEffectiveProviderConfig(db, "nexabot");
    if (!config.enabled) {
      throw new ProviderApiError({
        provider: "nexabot",
        message: "NexaBot provider is disabled.",
        status: 503,
        code: "PROVIDER_DISABLED",
        category: "MODEL_PERMISSION",
        shouldFailover: false,
      });
    }

    const baseUrl = buildNexabotApiBaseUrl();
    const reg = getModelRegistryEntry(input.modelCode);
    const caps: ModelCapabilities = { ...(reg?.capabilities ?? {}), ...(input.capabilitiesOverride ?? {}) };
    const operation = caps.operation ?? "nexabot_premium_video";
    const endpoint = input.endpointOverride ?? reg?.endpoint ?? `nexabot/${operation}`;

    if (operation === "nexabot_premium_video") {
      const prompt = (input.parameters.prompt ?? "").trim().slice(0, 12_000);
      const durationSec = resolveEffectiveDurationSeconds(caps, input.parameters.durationSeconds);
      const aspectRatio = normalizeNexabotAspectRatio(input.parameters.aspectRatio);

      const videoRefs = [
        ...(input.videoReference ? [input.videoReference] : []),
        ...(input.extraVideoReferences ?? []),
      ];

      let mode: "t2v" | "i2v" | "r2v" | "extend" = "t2v";
      const bodyObj: Record<string, unknown> = {
        model: "nexavids",
        prompt,
        aspect_ratio: aspectRatio,
        duration_sec: durationSec,
      };

      if (
        videoRefs.length === 1
        && input.references.length === 0
        && !input.endReference
        && (videoRefs[0]?.role === "extend" || input.parameters.videoInputMode === "start_frame")
      ) {
        mode = "extend";
        bodyObj.previous_video = await encodeVideoAsDataUri(videoRefs[0]!.path, videoRefs[0]!.mime);
      } else if (videoRefs.length > 0) {
        mode = "r2v";
        const encodedVideos: string[] = [];
        for (const vid of videoRefs.slice(0, 5)) {
          encodedVideos.push(await encodeVideoAsDataUri(vid.path, vid.mime));
        }
        bodyObj.reference_videos = encodedVideos;
        if (input.references.length > 0) {
          const encodedImgs: string[] = [];
          for (const ref of input.references.slice(0, 14)) {
            encodedImgs.push(await encodeImageAsDataUri(ref.path, ref.mime, ref.slot));
          }
          bodyObj.images = encodedImgs;
        }
      } else if (input.references.length > 0) {
        mode = "i2v";
        const firstImg = await encodeImageAsDataUri(input.references[0]!.path, input.references[0]!.mime, input.references[0]!.slot);
        if (input.endReference) {
          bodyObj.image = firstImg;
          bodyObj.end_image = await encodeImageAsDataUri(input.endReference.path, input.endReference.mime, input.endReference.slot);
        } else {
          const encodedImgs: string[] = [firstImg];
          for (const ref of input.references.slice(1, 14)) {
            encodedImgs.push(await encodeImageAsDataUri(ref.path, ref.mime, ref.slot));
          }
          bodyObj.images = encodedImgs;
        }
      }

      bodyObj.mode = mode;
      const serialized = JSON.stringify(bodyObj);
      assertBodyWithinNexabotLimit(serialized);

      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const res = await fetch(`${baseUrl}/api/v1/premium`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: serialized,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot NexaVids 2.0 video");
        const parsed = nexabotSubmitSchema.parse(await res.json());
        if (!parsed.ok || !parsed.job_id) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot did not return a job_id.",
            status: 502,
            code: "NEXABOT_MISSING_JOB_ID",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return parsed.job_id;
      });

      return {
        kind: "async_submitted",
        operation,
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
          region: config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: "nexavids",
        },
      };
    }

    if (operation === "nexabot_premium_image") {
      const prompt = (input.parameters.prompt ?? "").trim().slice(0, 12_000);
      const aspectRatio = normalizeNexabotAspectRatio(input.parameters.aspectRatio);
      const bodyObj: Record<string, unknown> = {
        model: "nexavids",
        mode: "img",
        prompt,
        aspect_ratio: aspectRatio,
      };
      if (input.references.length > 0) {
        const encodedImgs: string[] = [];
        for (const ref of input.references.slice(0, 10)) {
          encodedImgs.push(await encodeImageAsDataUri(ref.path, ref.mime, ref.slot));
        }
        bodyObj.images = encodedImgs;
      }
      const serialized = JSON.stringify(bodyObj);
      assertBodyWithinNexabotLimit(serialized);

      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const res = await fetch(`${baseUrl}/api/v1/premium`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: serialized,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot NexaVids 2.0 image");
        const parsed = nexabotSubmitSchema.parse(await res.json());
        if (!parsed.ok || !parsed.job_id) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot did not return a job_id.",
            status: 502,
            code: "NEXABOT_MISSING_JOB_ID",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return parsed.job_id;
      });

      return {
        kind: "async_submitted",
        operation,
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
          region: config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: "nexavids",
        },
      };
    }

    if (operation === "nexabot_omni_video") {
      const prompt = (input.parameters.prompt ?? "").trim().slice(0, 2500);
      const duration = resolveEffectiveDurationSeconds(caps, input.parameters.durationSeconds);
      const ratio = mapOmniRatio(input.parameters.aspectRatio);
      const resolution = mapOmniResolution(input.parameters.resolution);

      let mode: "t2v" | "sfv" | "i2v" | "r2v" = "t2v";
      const media: string[] = [];

      if (input.videoReference) {
        mode = "r2v";
        media.push(await encodeVideoAsDataUri(input.videoReference.path, input.videoReference.mime));
        if (input.references[0]) {
          media.push(await encodeImageAsDataUri(input.references[0].path, input.references[0].mime, input.references[0].slot));
        }
      } else if (input.references.length === 1) {
        mode = "sfv";
        media.push(await encodeImageAsDataUri(input.references[0]!.path, input.references[0]!.mime, input.references[0]!.slot));
      } else if (input.references.length > 1) {
        mode = "i2v";
        for (const ref of input.references.slice(0, 5)) {
          media.push(await encodeImageAsDataUri(ref.path, ref.mime, ref.slot));
        }
      }

      const bodyObj: Record<string, unknown> = {
        model: "omni_flash",
        mode,
        prompt,
        ratio,
        resolution,
        ...(mode !== "r2v" ? { duration } : {}),
        ...(media.length > 0 ? { media } : {}),
      };
      const serialized = JSON.stringify(bodyObj);
      assertBodyWithinNexabotLimit(serialized);

      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const res = await fetch(`${baseUrl}/api/v1/api`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: serialized,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot Omni Flash 1.2 video");
        const parsed = nexabotSubmitSchema.parse(await res.json());
        if (!parsed.ok || !parsed.job_id) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot Omni Flash did not return a job_id.",
            status: 502,
            code: "NEXABOT_MISSING_JOB_ID",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return parsed.job_id;
      });

      return {
        kind: "async_submitted",
        operation,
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
          region: config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: "omni_flash",
        },
      };
    }

    if (operation === "nexabot_music") {
      const prompt = (input.parameters.prompt ?? input.parameters.text ?? "").trim().slice(0, 1500);
      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const res = await fetch(`${baseUrl}/api/v1/api`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({ mode: "music", prompt }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot AI Music");
        const parsed = nexabotSubmitSchema.parse(await res.json());
        if (!parsed.ok || !parsed.job_id) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot music job failed to submit.",
            status: 502,
            code: "NEXABOT_MISSING_JOB_ID",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return parsed.job_id;
      });

      return {
        kind: "async_submitted",
        operation,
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
          region: config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: "music",
        },
      };
    }

    if (operation === "nexabot_voice") {
      const text = (input.parameters.text ?? input.parameters.prompt ?? "").trim().slice(0, 5000);
      const languageCode = input.parameters.language === "id" ? "id-ID" : "en-US";
      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const voiceId = await resolveNexabotVoiceId(baseUrl, apiKey, input.parameters.voiceProfileCode, input.parameters.language);
        const res = await fetch(`${baseUrl}/api/v1/voice`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({
            text,
            voice_id: voiceId,
            language_code: languageCode,
            model: "eleven_v4",
            ...(typeof input.parameters.voiceSpeed === "number" ? { speed: input.parameters.voiceSpeed } : {}),
            ...(typeof input.parameters.voiceStability === "number" ? { stability: input.parameters.voiceStability } : {}),
            ...(typeof input.parameters.voiceStyle === "number" ? { style: input.parameters.voiceStyle } : {}),
            ...(typeof input.parameters.voiceSimilarityBoost === "number"
              ? { similarity_boost: input.parameters.voiceSimilarityBoost }
              : {}),
          }),
          signal: AbortSignal.timeout(180_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot Voice Generator");
        const parsed = nexabotVoiceResponseSchema.parse(await res.json());
        if (!parsed.ok || !parsed.url) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot Voice returned no audio URL.",
            status: 502,
            code: "NEXABOT_EMPTY_AUDIO",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return { url: parsed.url, apiKey };
      });

      const bytesWritten = await downloadAndEnsureMp3(exec.result.url, directOutputPath, exec.result.apiKey);
      return {
        kind: "direct_file",
        endpoint,
        keyId: exec.keyId,
        bytesWritten,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: "db_pool",
          region: config.region,
          httpStatus: 200,
          providerModelId: "eleven_v4",
        },
      };
    }

    if (operation === "nexabot_sfx") {
      const text = (input.parameters.prompt ?? input.parameters.text ?? "").trim().slice(0, 500);
      const duration = Math.max(0.5, Math.min(22, input.parameters.durationSeconds ?? 5));
      const exec = await executeWithProviderKey(db, "nexabot", async ({ secret: apiKey }) => {
        const res = await fetch(`${baseUrl}/api/v1/sound-effect`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({
            text,
            duration,
            model: "eleven_text_to_sound_v3",
            ...(typeof input.parameters.promptInfluence === "number"
              ? { prompt_influence: input.parameters.promptInfluence }
              : {}),
            ...(typeof input.parameters.loop === "boolean" ? { loop: input.parameters.loop } : {}),
          }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await throwNexabotHttpError(res, "NexaBot Sound Effect");
        const parsed = nexabotSfxResponseSchema.parse(await res.json());
        const clipUrl = parsed.clips?.[0]?.url;
        if (!parsed.ok || !clipUrl) {
          throw new ProviderApiError({
            provider: "nexabot",
            message: parsed.error || "NexaBot Sound Effect returned no clips.",
            status: 502,
            code: "NEXABOT_EMPTY_SFX",
            category: "PROVIDER_OUTAGE",
            shouldFailover: false,
          });
        }
        return { url: clipUrl, apiKey };
      });

      const bytesWritten = await downloadAndEnsureMp3(exec.result.url, directOutputPath, exec.result.apiKey);
      return {
        kind: "direct_file",
        endpoint,
        keyId: exec.keyId,
        bytesWritten,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: "db_pool",
          region: config.region,
          httpStatus: 200,
          providerModelId: "eleven_text_to_sound_v3",
        },
      };
    }

    throw new ProviderApiError({
      provider: "nexabot",
      message: `Unsupported NexaBot operation '${operation}'.`,
      status: 400,
      code: "NEXABOT_UNSUPPORTED_OPERATION",
      category: "BAD_REQUEST",
      shouldFailover: false,
    });
  },

  async waitForAsyncResult(
    db: Database,
    operation: string,
    requestId: string,
    options,
  ): Promise<MediaAsyncPollResult> {
    const baseUrl = buildNexabotApiBaseUrl();
    const isPremium = operation === "nexabot_premium_video" || operation === "nexabot_premium_image";
    const statusPath = isPremium ? `/api/v1/premium/${encodeURIComponent(requestId)}` : `/api/v1/jobs/${encodeURIComponent(requestId)}`;
    const defaultDownloadPath = `${statusPath}/download`;

    const deadline = Date.now() + MAX_POLL_DURATION_MS;
    let delayMs = isPremium ? 5_000 : 4_000;
    let polls = 0;

    while (Date.now() < deadline) {
      polls += 1;
      if (options.extendLease) {
        await options.extendLease();
      }

      const { result: poll } = await executeWithProviderKey(
        db,
        "nexabot",
        async ({ secret: apiKey }) => {
          const res = await fetch(`${baseUrl}${statusPath}`, {
            method: "GET",
            headers: { "x-api-key": apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(30_000),
          });
          if (!res.ok) await throwNexabotHttpError(res, "NexaBot job status poll");
          const parsed = nexabotJobStatusSchema.parse(await res.json());
          const job = parsed.job;
          const status = (job?.status ?? parsed.status ?? "").toLowerCase();
          const error = job?.error ?? parsed.error ?? null;
          const mediaUrl =
            job?.download_url
            ?? parsed.download_url
            ?? job?.video_url
            ?? parsed.video_url
            ?? job?.image_url
            ?? parsed.image_url
            ?? job?.audio_url
            ?? parsed.audio_url
            ?? job?.url
            ?? parsed.url
            ?? defaultDownloadPath;
          return { status, error, mediaUrl, apiKey };
        },
        { preferredKeyId: options.keyId },
      );

      if (poll.status === "failed" || poll.status === "error" || poll.status === "cancelled") {
        throw new ProviderApiError({
          provider: "nexabot",
          message: poll.error || `NexaBot job ${requestId} failed.`,
          status: 422,
          code: "NEXABOT_JOB_FAILED",
          category: "BAD_REQUEST",
          shouldFailover: false,
        });
      }

      if (poll.status === "done" || poll.status === "completed" || poll.status === "succeeded") {
        if (operation === "nexabot_music") {
          const bytesWritten = await downloadAndEnsureMp3(poll.mediaUrl, options.directOutputPath, poll.apiKey);
          return { kind: "direct_file", bytesWritten, pollCount: polls };
        }
        const { response } = await fetchMediaStream(poll.mediaUrl, { apiKey: poll.apiKey });
        const bytesWritten = await writeResponseStreamToFile(response, options.directOutputPath);
        return { kind: "direct_file", bytesWritten, pollCount: polls };
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(10_000, Math.round(delayMs * 1.25));
    }

    throw new ProviderApiError({
      provider: "nexabot",
      message: `Timed out waiting for NexaBot job ${requestId}.`,
      status: 504,
      code: "NEXABOT_TIMEOUT",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  },
};

/**
 * Free, read-only connection check against NexaBot `GET /api/v1/api/credit`.
 */
export async function testNexabotConnection(
  db: Database,
  options?: { keyId?: string | null },
): Promise<{
  ok: boolean;
  baseUrl: string;
  status: string;
  error: string | null;
  creditSummary?: ReturnType<typeof summarizeNexabotTier>;
}> {
  const baseUrl = buildNexabotApiBaseUrl();

  try {
    let apiKey: string;
    if (options?.keyId) {
      const cred = await getDecryptedProviderCredentialById(db, "nexabot", options.keyId);
      if (!cred) {
        return {
          ok: false,
          baseUrl,
          status: "KEY_NOT_FOUND",
          error: "NexaBot credential not found or failed decryption.",
        };
      }
      apiKey = cred.secret;
    } else {
      const { result } = await executeWithProviderKey(db, "nexabot", async ({ secret }) => secret);
      apiKey = result;
    }

    const res = await fetch(`${baseUrl}/api/v1/api/credit`, {
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      await throwNexabotHttpError(res, "NexaBot connection check");
    }

    const parsed = nexabotCreditResponseSchema.parse(await res.json());
    if (!parsed.ok) {
      return {
        ok: false,
        baseUrl,
        status: "API_REJECTED",
        error: parsed.error || "NexaBot rejected the credit check request.",
      };
    }

    return {
      ok: true,
      baseUrl,
      status: "CONNECTED",
      error: null,
      creditSummary: summarizeNexabotTier(parsed),
    };
  } catch (err) {
    return {
      ok: false,
      baseUrl,
      status: err instanceof ProviderApiError ? err.code : "CONNECTION_FAILED",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Checks a specific NexaBot API key against `GET /api/v1/api/credit` (free) and caches
 * regular credits, premium credits, and active API Unlimited / Muse API Unlimited status.
 */
export async function checkNexabotKeyCredits(
  db: Database,
  actorId: string | null,
  keyId: string,
): Promise<{
  ok: boolean;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  key: PublicProviderKey;
}> {
  const [existing] = await db
    .select()
    .from(providerApiKeys)
    .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, "nexabot")))
    .limit(1);
  if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const checkRes = await testNexabotConnection(db, { keyId });
  const now = new Date();
  const sanitizedError = checkRes.error ? sanitizeProviderErrorMessage(checkRes.error) : null;

  await db.transaction(async (tx) => {
    const nextMeta = {
      ...(existing.credentialMetadata ?? {}),
      ...(checkRes.creditSummary?.metadataPatch ?? {}),
    };
    await tx
      .update(providerApiKeys)
      .set(
        checkRes.ok
          ? {
              cachedTier: checkRes.creditSummary?.tierLabel ?? null,
              cachedRemainingCredits: checkRes.creditSummary?.remainingScaled ?? null,
              credentialMetadata: nextMeta,
              creditsCheckedAt: now,
              lastErrorCode: null,
              lastErrorMessage: null,
              consecutiveErrors: 0,
              cooldownUntil: null,
              updatedAt: now,
            }
          : {
              creditsCheckedAt: now,
              lastErrorCode: checkRes.status.slice(0, 48),
              lastErrorMessage: sanitizedError,
              lastErrorAt: now,
              updatedAt: now,
            },
      )
      .where(and(eq(providerApiKeys.id, keyId), eq(providerApiKeys.provider, "nexabot")));

    if (actorId) {
      await recordConfigAudit(tx, {
        actorUserId: actorId,
        action: "admin.ai_provider_key.check",
        entityType: "provider_api_key",
        entityId: keyId,
        extra: { provider: "nexabot", ok: checkRes.ok, status: checkRes.status },
      });
    }
  });

  const keys = await listProviderKeys(db, "nexabot");
  const publicKey = keys.find((k) => k.id === keyId);
  if (!publicKey) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  return {
    ok: checkRes.ok,
    status: checkRes.status,
    errorCode: checkRes.ok ? null : checkRes.status,
    errorMessage: sanitizedError,
    key: publicKey,
  };
}
