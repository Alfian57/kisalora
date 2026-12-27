import { createFalClient, type FalClient } from "@fal-ai/client";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { getAuthConfig, isFalWebhookEnabled } from "@/lib/config";
import {
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type AspectRatio,
  type ModelCapabilities,
} from "../model-registry";
import type { ReferenceFileInput } from "./types";

const CURATED_TTS_VOICES: Record<string, string> = {
  default: "Rachel",
  rachel: "Rachel",
  adam: "Adam",
  antoni: "Antoni",
  arnold: "Arnold",
  bella: "Bella",
  charlotte: "Charlotte",
  clyde: "Clyde",
  domi: "Domi",
  elli: "Elli",
  josh: "Josh",
  sam: "Sam",
  narrator: "Adam",
  warm_female: "Rachel",
  warm_male: "Antoni",
  deep_male: "Arnold",
  bright_female: "Bella",
  calm_female: "Charlotte",
};

export function isKnownElevenLabsVoice(code: string) {
  return Object.hasOwn(CURATED_TTS_VOICES, code.trim().toLowerCase().replace(/[\s-]+/g, "_"));
}

export function resolveElevenLabsVoice(voiceProfileCode?: string | null): string {
  const cleaned = voiceProfileCode?.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (cleaned && CURATED_TTS_VOICES[cleaned]) {
    return CURATED_TTS_VOICES[cleaned];
  }
  return process.env.FAL_TTS_VOICE_ID?.trim() || "Rachel";
}

function getFalClient(): FalClient {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw new Error("FAL_KEY is not configured.");
  return createFalClient({ credentials: key });
}

export function assertFalConfigured() {
  if (!process.env.FAL_KEY?.trim()) throw new Error("FAL_KEY is not configured.");
}

export function falEndpoint(modelCode: string): string {
  const entry = getModelRegistryEntry(modelCode);
  if (!entry || entry.provider !== "fal") {
    throw new Error(`Unsupported fal.ai model code: ${modelCode}`);
  }
  return entry.endpoint;
}

export function toFalImageSize(aspectRatio?: AspectRatio): string {
  switch (aspectRatio) {
    case "16:9":
      return "landscape_16_9";
    case "9:16":
      return "portrait_16_9";
    case "4:3":
      return "landscape_4_3";
    case "3:4":
      return "portrait_4_3";
    default:
      return "square_hd";
  }
}

export function toGptImageSize(aspectRatio?: AspectRatio): string {
  switch (aspectRatio) {
    case "16:9":
    case "4:3":
      return "1536x1024";
    case "9:16":
    case "3:4":
      return "1024x1536";
    default:
      return "1024x1024";
  }
}

export function resolveGptImageEndpoint(baseEndpoint: string, hasReferences: boolean): string {
  if (hasReferences && !baseEndpoint.endsWith("/edit")) {
    return `${baseEndpoint}/edit`;
  }
  return baseEndpoint;
}

async function uploadReference(client: FalClient, ref: ReferenceFileInput): Promise<string> {
  const handle = await open(ref.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes: Buffer;
  try {
    const lowerMime = ref.mime.toLowerCase();
    const isImage = lowerMime.startsWith("image/");
    const isVideo = lowerMime.startsWith("video/");
    const maxBytes = isVideo ? 100_000_000 : isImage ? 15_000_000 : 20_000_000;
    if ((await handle.stat()).size > maxBytes) {
      throw new Error(
        isVideo
          ? "Reference video exceeds its upload limit."
          : isImage
            ? "Reference image exceeds its upload limit."
            : "Reference audio exceeds its upload limit.",
      );
    }
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  return client.storage.upload(new Blob([new Uint8Array(bytes)], { type: ref.mime }), {
    lifecycle: { expiresIn: "1d" },
  });
}

function resolveOptionalFalWebhookUrl(): string | undefined {
  if (!isFalWebhookEnabled()) return undefined;
  try {
    const appUrl = new URL(getAuthConfig().url);
    if (appUrl.protocol !== "https:" || appUrl.hostname === "localhost" || appUrl.hostname === "127.0.0.1") {
      return undefined;
    }
    return new URL("/api/webhooks/fal", appUrl).href;
  } catch {
    return undefined;
  }
}

export async function cancelFalGeneration(endpoint: string, requestId: string): Promise<boolean> {
  if (!process.env.FAL_KEY?.trim() || !endpoint || !requestId) return false;
  try {
    const client = getFalClient();
    await client.queue.cancel(endpoint, { requestId });
    return true;
  } catch {
    return false;
  }
}

function formatDurationWire(durationSeconds: number, caps?: ModelCapabilities): string | number {
  return caps?.durationSpec?.wireType === "number" ? durationSeconds : String(durationSeconds);
}

export async function submitFalGeneration(input: {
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
    voiceSpeed?: number;
    aspectRatio?: AspectRatio;
    durationSeconds?: number;
    resolution?: string;
    seed?: number;
    generateAudio?: boolean;
  };
  references?: ReferenceFileInput[];
  endReference?: ReferenceFileInput | null;
  audioReference?: ReferenceFileInput | null;
  videoReference?: ReferenceFileInput | null;
  referencePath?: string;
  referenceMime?: string;
}) {
  assertFalConfigured();
  const client = getFalClient();
  const entry = getModelRegistryEntry(input.modelCode);
  const caps: ModelCapabilities = {
    ...(entry?.capabilities ?? {}),
    ...(input.capabilitiesOverride ?? {}),
  };
  let endpoint = input.endpointOverride || falEndpoint(input.modelCode);
  const tags = { application: "kisalora", kisalora_job_id: input.jobId };
  const webhookUrl = resolveOptionalFalWebhookUrl();
  const queueMeta = {
    storageSettings: { expiresIn: "1d" as const },
    tags,
    ...(webhookUrl ? { webhookUrl } : {}),
  };

  const refs: ReferenceFileInput[] = input.references && input.references.length > 0
    ? input.references
    : input.referencePath && input.referenceMime
      ? [{ path: input.referencePath, mime: input.referenceMime }]
      : [];

  if (entry?.kind === "video" && refs.length > 1) throw new Error("Video accepts only one starting image.");
  if (input.endReference && (!caps.endFrameParam || entry?.kind !== "video" || input.modelCode === "video-lipsync" || input.modelCode === "video-omni-5s" || !refs.length)) {
    throw new Error("This model does not accept an ending frame.");
  }
  if (input.parameters.generateAudio && !caps.supportsNativeAudio) throw new Error("This model does not support native audio.");
  const uploadAll = () => Promise.all(refs.map((ref) => uploadReference(client, ref)));
  const prompt = (input.parameters.prompt ?? "").slice(0, caps.maxInputChars ?? 3000);
  const negativePrompt = input.parameters.negativePrompt?.trim();
  const effectiveDuration = resolveEffectiveDurationSeconds(caps, input.parameters.durationSeconds);
  const durationWire = formatDurationWire(effectiveDuration, caps);
  const endFrameUrl = input.endReference && caps.endFrameParam
    ? await uploadReference(client, input.endReference)
    : null;
  const endFrameField = endFrameUrl && caps.endFrameParam
    ? { [caps.endFrameParam]: endFrameUrl }
    : {};
  const seedField = typeof input.parameters.seed === "number" ? { seed: input.parameters.seed } : {};

  let response: { request_id: string };
  switch (input.modelCode) {
    case "image-draft":
      response = await client.queue.submit(endpoint, {
        input: {
          prompt,
          image_size: toFalImageSize(input.parameters.aspectRatio),
          output_format: "png",
          sync_mode: false,
          ...seedField,
        },
        ...queueMeta,
      });
      break;
    case "image-gpt-mini":
    case "image-gpt-1-5": {
      endpoint = resolveGptImageEndpoint(endpoint, refs.length > 0);
      const payload: Record<string, unknown> = {
        prompt,
        image_size: toGptImageSize(input.parameters.aspectRatio),
        output_format: "png",
        num_images: 1,
        quality: input.modelCode === "image-gpt-1-5" ? "medium" : "auto",
      };
      if (refs.length > 0) payload.image_urls = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: payload,
        ...queueMeta,
      });
      break;
    }
    case "image-reference":
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          image_urls: await uploadAll(),
          prompt,
          num_images: 1,
          output_format: "png",
          aspect_ratio: input.parameters.aspectRatio ?? "1:1",
          limit_generations: true,
        },
        ...queueMeta,
      });
      break;
    case "image-premium":
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      response = await client.queue.submit(endpoint, {
        input: {
          image_urls: await uploadAll(),
          prompt,
          num_images: 1,
          output_format: "png",
          resolution: "1K",
          aspect_ratio: input.parameters.aspectRatio ?? "1:1",
          limit_generations: true,
          enable_web_search: false,
          enable_image_search: false,
        },
        ...queueMeta,
      });
      break;
    case "video-seedance-lite-5s":
    case "video-seedance-pro-5s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
          duration: durationWire,
          resolution: caps.resolution ?? (input.modelCode === "video-seedance-pro-5s" ? "720p" : "480p"),
          ...(input.parameters.aspectRatio ? { aspect_ratio: input.parameters.aspectRatio } : {}),
          ...endFrameField,
          ...(caps.supportsNativeAudio ? { generate_audio: Boolean(input.parameters.generateAudio) } : {}),
          ...seedField,
        },
        ...queueMeta,
      });
      break;
    }
    case "video-omni-5s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      if (!input.audioReference) throw new Error("Avatar generation requires an audio reference.");
      const audioUrl = await uploadReference(client, input.audioReference);
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          audio_url: audioUrl,
          prompt,
        },
        ...queueMeta,
      });
      break;
    }
    case "video-5s":
    case "video-10s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
          duration: durationWire,
          ...(input.parameters.aspectRatio ? { aspect_ratio: input.parameters.aspectRatio } : {}),
          ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
          ...endFrameField,
          ...(caps.supportsNativeAudio ? { generate_audio: Boolean(input.parameters.generateAudio) } : {}),
          enable_safety_checker: true,
        },
        ...queueMeta,
      });
      break;
    }
    case "video-premium-5s":
    case "video-premium-10s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      response = await client.queue.submit(endpoint, {
        input: {
          start_image_url: firstUrl,
          prompt,
          duration: durationWire,
          ...(input.parameters.aspectRatio ? { aspect_ratio: input.parameters.aspectRatio } : {}),
          ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
          ...endFrameField,
          generate_audio: Boolean(input.parameters.generateAudio && caps.supportsNativeAudio),
          enable_safety_checker: true,
        },
        ...queueMeta,
      });
      break;
    }
    case "video-veo-fast-8s": {
      if (refs.length === 0) throw new Error("Approved image reference is required.");
      const [firstUrl] = await uploadAll();
      const veoAspect = input.parameters.aspectRatio === "9:16" ? "9:16" : "16:9";
      const veoRes = input.parameters.resolution === "1080p" ? "1080p" : "720p";
      response = await client.queue.submit(endpoint, {
        input: {
          image_url: firstUrl,
          prompt,
          duration: `${effectiveDuration}s`,
          aspect_ratio: veoAspect,
          resolution: veoRes,
          ...endFrameField,
          generate_audio: Boolean(input.parameters.generateAudio && caps.supportsNativeAudio),
        },
        ...queueMeta,
      });
      break;
    }
    case "video-lipsync": {
      if (!input.videoReference || !input.audioReference) {
        throw new Error("Both source video and source audio references are required for lip sync.");
      }
      const [videoUrl, audioUrl] = await Promise.all([
        uploadReference(client, input.videoReference),
        uploadReference(client, input.audioReference),
      ]);
      response = await client.queue.submit(endpoint, {
        input: {
          video_url: videoUrl,
          audio_url: audioUrl,
          enable_safety_checker: true,
        },
        ...queueMeta,
      });
      break;
    }
    case "voice-en":
    case "voice-id":
      response = await client.queue.submit(endpoint, {
        input: {
          text: input.parameters.text ?? "",
          language_code: input.modelCode === "voice-id" ? "id" : "en",
          voice: resolveElevenLabsVoice(input.parameters.voiceProfileCode),
          ...(input.parameters.voiceSpeed !== undefined ? { speed: input.parameters.voiceSpeed } : {}),
        },
        ...queueMeta,
      });
      break;
    default:
      throw new Error(`Unsupported fal.ai model code: ${input.modelCode}`);
  }
  if (!response.request_id) {
    throw new Error("fal.ai did not return a queue request identifier.");
  }
  return { endpoint, requestId: response.request_id };
}

export async function waitForFalResult(endpoint: string, requestId: string) {
  const client = getFalClient();
  await client.queue.subscribeToStatus(endpoint, {
    requestId,
    mode: "polling",
    timeout: 25 * 60_000,
    pollBackoff: { initial: 1000, maximum: 10_000, multiplier: 1.5, jitter: 0.2 },
  });
  const result = await client.queue.result(endpoint, { requestId });
  const data: unknown = result.data;
  if (typeof data !== "object" || data === null) {
    throw new Error("fal.ai returned an invalid media result.");
  }
  const file = extractOutputFile(data as Record<string, unknown>);
  return file.url;
}

function extractOutputFile(record: Record<string, unknown>) {
  const candidate =
    record.video ??
    record.audio ??
    (Array.isArray(record.images) ? record.images[0] : null);
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !("url" in candidate) ||
    typeof candidate.url !== "string"
  ) {
    throw new Error("fal.ai result did not include an output file.");
  }
  return { url: candidate.url };
}

export type WhisperWordChunk = {
  text: string;
  startMs: number;
  endMs: number;
};

export async function transcribeFalWhisper(input: {
  audioPath?: string;
  mime: string;
  language?: string;
  endpointOverride?: string;
  requestId?: string | null;
  onSubmitted?: (requestId: string, endpoint: string) => Promise<void>;
}): Promise<{ text: string; words: WhisperWordChunk[] }> {
  assertFalConfigured();
  const client = getFalClient();
  const endpoint = input.endpointOverride || falEndpoint("audio-whisper");
  let requestId = input.requestId;
  if (!requestId) {
    if (!input.audioPath) throw new Error("Missing transcription audio.");
    const audioUrl = await uploadReference(client, { path: input.audioPath, mime: input.mime });
    const payload: Record<string, unknown> = { audio_url: audioUrl, task: "transcribe", chunk_level: "word", version: "3" };
    if (input.language && input.language !== "auto") payload.language = input.language;
    const submitted = await client.queue.submit(endpoint, { input: payload, storageSettings: { expiresIn: "1d" } });
    if (!submitted.request_id) throw new Error("fal.ai did not return a queue request identifier for transcription.");
    requestId = submitted.request_id;
    await input.onSubmitted?.(requestId, endpoint);
  }
  await client.queue.subscribeToStatus(endpoint, {
    requestId, mode: "polling", timeout: 10 * 60_000,
    pollBackoff: { initial: 1000, maximum: 5_000, multiplier: 1.4, jitter: 0.2 },
  });
  const result = await client.queue.result(endpoint, { requestId });
  const data = result.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") {
    throw new Error("fal.ai returned an invalid transcription result.");
  }
  const text = typeof data.text === "string" ? data.text.trim() : "";
  const rawChunks = Array.isArray(data.chunks) ? data.chunks : [];
  const words: WhisperWordChunk[] = [];
  for (const item of rawChunks) {
    if (!item || typeof item !== "object") continue;
    const chunk = item as { text?: unknown; timestamp?: unknown };
    const chunkText = typeof chunk.text === "string" ? chunk.text.trim() : "";
    if (!chunkText) continue;
    const ts = Array.isArray(chunk.timestamp) ? chunk.timestamp : [];
    const startSec = typeof ts[0] === "number" && Number.isFinite(ts[0]) ? Math.max(0, ts[0]) : 0;
    const endSec = typeof ts[1] === "number" && Number.isFinite(ts[1])
      ? Math.max(startSec + 0.08, ts[1])
      : startSec + 0.28;
    words.push({
      text: chunkText,
      startMs: Math.round(startSec * 1000),
      endMs: Math.round(endSec * 1000),
    });
  }
  return { text, words };
}
