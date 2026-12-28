import { constants } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import sharp from "sharp";
import type { Database } from "@/db/connect";
import { getElevenLabsWebhookSecret, isElevenLabsWebhookEnabled } from "@/lib/config";
import { findCuratedVoice } from "@/modules/voice/catalog";
import {
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type AspectRatio,
  type ElevenLabsOperation,
  type ModelCapabilities,
} from "../model-registry";
import {
  ElevenLabsApiError,
  executeWithElevenLabsKey,
  isElevenLabsFailoverStatus,
} from "./elevenlabs-key-pool";

export type ModelCode = string;

const ELEVENLABS_BASE_URL = () =>
  (process.env.ELEVENLABS_BASE_URL?.trim() || "https://api.elevenlabs.io").replace(/\/+$/, "");

const DEFAULT_ELEVENLABS_VOICE_ID = () =>
  process.env.ELEVENLABS_DEFAULT_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";

export const ELEVENLABS_VOICE_NAME_TO_ID: Record<string, string> = {
  rachel: "21m00Tcm4TlvDq8ikWAM",
  adam: "pNInz6obpgDQGcFmaJgB",
  antoni: "ErXwobaYiN019PkySvjV",
  arnold: "VR6AewLTigWG4xSOukaG",
  bella: "EXAVITQu4vr4xnSDxMaL",
  charlotte: "XB0fDUnXU5powFXDhCwa",
  clyde: "2EiwWnXFnvU5JabPnv8n",
  domi: "AZnzlk1XvdvUeBnXmlld",
  elli: "MF3mGyEYCl7XYWbV9V6O",
  josh: "TxGEqnHWrfWFTfGW9XjX",
  sam: "yoZ06aMxZJJ28mfd3POQ",
};

export function resolveElevenLabsVoiceId(raw?: string | null): string {
  const value = raw?.trim();
  if (!value || value.toLowerCase() === "default") return DEFAULT_ELEVENLABS_VOICE_ID();
  const mapped = ELEVENLABS_VOICE_NAME_TO_ID[value.toLowerCase()];
  if (mapped) return mapped;
  const curated = findCuratedVoice(value);
  if (curated) {
    return ELEVENLABS_VOICE_NAME_TO_ID[curated.code] ?? curated.providerVoiceId;
  }
  // Allow raw ElevenLabs 16-32 char alphanumeric voice IDs (including custom designed voices)
  if (/^[A-Za-z0-9]{16,36}$/.test(value)) return value;
  return DEFAULT_ELEVENLABS_VOICE_ID();
}

export function isKnownElevenLabsVoice(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "default") return true;
  if (ELEVENLABS_VOICE_NAME_TO_ID[trimmed.toLowerCase()]) return true;
  if (findCuratedVoice(trimmed)) return true;
  return /^[A-Za-z0-9]{16,36}$/.test(trimmed);
}

export function elevenLabsEndpoint(modelCode: ModelCode): string {
  const entry = getModelRegistryEntry(modelCode);
  if (!entry || entry.provider !== "elevenlabs") {
    throw new Error(`Unsupported ElevenLabs model code: ${modelCode}`);
  }
  return entry.endpoint;
}

async function readSafeFileBuffer(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size <= 0 || info.size > maxBytes) {
      throw new ElevenLabsApiError("Reference media exceeds allowed size limits.", 422, "REFERENCE_TOO_LARGE", false);
    }
    const buf = Buffer.allocUnsafe(info.size);
    const { bytesRead } = await handle.read(buf, 0, info.size, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function parseErrorAndThrow(response: Response, context: string): Promise<never> {
  const body = await response.text().catch(() => "");
  const shouldFailover = isElevenLabsFailoverStatus(response.status, body);
  let detail = `${context} failed (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(body) as { detail?: string | { message?: string; status?: string } };
    if (typeof parsed.detail === "string") detail = parsed.detail;
    else if (parsed.detail?.message) detail = parsed.detail.message;
  } catch {
    if (body) detail = `${detail}: ${body.slice(0, 200)}`;
  }
  throw new ElevenLabsApiError(detail.slice(0, 300), response.status, `ELEVENLABS_HTTP_${response.status}`, shouldFailover);
}

async function uploadElevenLabsAsset(
  apiKey: string,
  filePath: string,
  mime: string,
  filename: string,
  maxBytes: number,
): Promise<string> {
  const buf = await readSafeFileBuffer(filePath, maxBytes);
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buf)], { type: mime }), filename);
  form.append("name", filename);
  const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/assets`, {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs asset upload");
  const data = (await res.json()) as { asset_id?: string };
  if (!data.asset_id) {
    throw new ElevenLabsApiError("ElevenLabs asset upload did not return an asset_id.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
  }
  return data.asset_id;
}

/**
 * Strips invisible characters, collapses redundant whitespace, and removes non-spoken bracketed
 * stage cues like [pause] or (whispers) when targeting non-v3 TTS models so ElevenLabs characters
 * are never wasted or read aloud literally.
 */
export function sanitizeTtsText(rawText: string, modelId = "eleven_multilingual_v2"): string {
  let cleaned = rawText
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n");
  const supportsAudioTags = modelId.includes("v3");
  if (!supportsAudioTags) {
    cleaned = cleaned
      .replace(/\[[^\]]{1,48}\]/g, " ")
      .replace(/\((?:pause|beat|sighs?|laughs?|whispers?|silence|sfx|music)[^)]{0,32}\)/gi, " ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Downscales oversized reference images in-memory (<=1536px regular, <=2048px consolidated sheets)
 * to crisp WebP q88 before uploading/inlining to ElevenLabs Flows, reducing multimodal payload & vision tokens
 * by ~60-80% while keeping the original high-res asset untouched in private storage.
 */
export async function optimizeReferenceImageForProvider(
  buf: Buffer,
  mime: string,
  options?: { isSheet?: boolean },
): Promise<{ buffer: Buffer; mime: string }> {
  const maxDim = options?.isSheet ? 2048 : 1536;
  try {
    const meta = await sharp(buf).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const needsResize = width > maxDim || height > maxDim;
    const needsCompress = buf.length > 750_000 || mime === "image/png";
    if (!needsResize && !needsCompress) {
      return { buffer: buf, mime };
    }
    const optimized = await sharp(buf)
      .rotate()
      .resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();
    if (optimized.length > 0 && optimized.length < buf.length) {
      return { buffer: optimized, mime: "image/webp" };
    }
    return { buffer: buf, mime };
  } catch {
    return { buffer: buf, mime };
  }
}

async function buildImageReference(
  apiKey: string,
  ref: { path: string; mime: string },
  options?: { isSheet?: boolean },
): Promise<{ type: "asset"; asset_id: string } | { type: "inline_base64"; content_base64: string; mime_type: string }> {
  const rawBuf = await readSafeFileBuffer(ref.path, 15_000_000);
  const { buffer: buf, mime } = await optimizeReferenceImageForProvider(rawBuf, ref.mime, options);
  const allowedInline = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
  if (buf.length <= 8_000_000 && allowedInline.includes(mime)) {
    return { type: "inline_base64", content_base64: buf.toString("base64"), mime_type: mime };
  }
  const assetId = await uploadElevenLabsAsset(apiKey, ref.path, ref.mime, "reference.png", 15_000_000);
  return { type: "asset", asset_id: assetId };
}

function resolveWebhookPayload(): { type: "all" } | undefined {
  if (!isElevenLabsWebhookEnabled() || !getElevenLabsWebhookSecret()) return undefined;
  return { type: "all" };
}

export type ElevenLabsGenerationInput = {
  jobId: string;
  modelCode: ModelCode;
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
  };
  references: Array<{ path: string; mime: string }>;
  endReference: { path: string; mime: string } | null;
  audioReference: { path: string; mime: string } | null;
  videoReference: { path: string; mime: string } | null;
  maskReference?: { path: string; mime: string } | null;
  extraVideoReferences?: Array<{ path: string; mime: string }>;
  extraAudioReferences?: Array<{ path: string; mime: string }>;
};

export type ElevenLabsExecutionOutcome =
  | {
      kind: "async_submitted";
      operation: "flows_image" | "flows_video" | "lipsync" | "dubbing";
      requestId: string;
      endpoint: string;
      keyId: string | null;
      targetLanguage?: string;
    }
  | {
      kind: "direct_file";
      endpoint: string;
      keyId: string | null;
      bytesWritten: number;
      extraMeta?: Record<string, unknown>;
    };

export function resolveOperation(modelCode: string, caps?: ModelCapabilities): ElevenLabsOperation {
  if (caps?.operation) return caps.operation;
  const reg = getModelRegistryEntry(modelCode);
  if (reg?.capabilities.operation) return reg.capabilities.operation;
  if (reg?.kind === "image") return "flows_image";
  if (reg?.kind === "video") return modelCode === "video-lipsync" ? "lipsync" : "flows_video";
  return "tts";
}

export function isAsyncElevenLabsOperation(op: ElevenLabsOperation): op is "flows_image" | "flows_video" | "lipsync" | "dubbing" {
  return op === "flows_image" || op === "flows_video" || op === "lipsync" || op === "dubbing";
}

export async function submitOrExecuteElevenLabs(
  db: Database,
  input: ElevenLabsGenerationInput,
  directOutputPath?: string,
): Promise<ElevenLabsExecutionOutcome> {
  const registry = getModelRegistryEntry(input.modelCode);
  const caps: ModelCapabilities = { ...(registry?.capabilities ?? {}), ...(input.capabilitiesOverride ?? {}) };
  const operation = resolveOperation(input.modelCode, caps);
  const providerModelId = caps.providerModelId ?? registry?.capabilities.providerModelId ?? "";
  const endpoint = input.endpointOverride || elevenLabsEndpoint(input.modelCode);

  if (operation === "flows_image") {
    const isSheet = Boolean(
      input.parameters.targetSlot?.includes("Sheet")
      || input.parameters.sheetLayout
      || input.parameters.locationMultiAngle,
    );
    const { result, keyId } = await executeWithElevenLabsKey(db, async (apiKey) => {
      const images = await Promise.all(
        input.references
          .slice(0, caps.maxReferences ?? 4)
          .map((ref) => buildImageReference(apiKey, ref, { isSheet })),
      );
      const mask = input.maskReference && providerModelId.startsWith("gpt-image")
        ? await buildImageReference(apiKey, input.maskReference, { isSheet: true })
        : undefined;
      const body: Record<string, unknown> = {
        model_id: providerModelId || "gemini-3.1-flash-lite-image",
        prompt: input.parameters.prompt ?? "",
        ...(images.length > 0 ? { images } : {}),
        ...(mask ? { mask } : {}),
        ...(input.parameters.aspectRatio ? { aspect_ratio: input.parameters.aspectRatio } : {}),
        ...(input.parameters.seed !== undefined && providerModelId.startsWith("bytedance-") ? { seed: input.parameters.seed } : {}),
        ...(resolveWebhookPayload() ? { webhook: resolveWebhookPayload() } : {}),
      };
      if (caps.resolution && ["gemini-3-pro-image", "gemini-3.1-flash-image", "bytedance-seedream-5-lite", "bytedance-seedream-5-pro", "gpt-image-2"].includes(providerModelId)) {
        body.resolution = caps.resolution;
      }
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/flows/image`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Flows Image");
      const data = (await res.json()) as { id?: string };
      if (!data.id) throw new ElevenLabsApiError("Missing generation id from ElevenLabs image flow.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
      return data.id;
    });
    return { kind: "async_submitted", operation: "flows_image", requestId: result, endpoint, keyId };
  }

  if (operation === "flows_video") {
    const { result, keyId } = await executeWithElevenLabsKey(db, async (apiKey) => {
      const modelId = providerModelId || "bytedance-seedance-v2-fast";
      const body: Record<string, unknown> = {
        model_id: modelId,
        ...(resolveWebhookPayload() ? { webhook: resolveWebhookPayload() } : {}),
      };

      if (modelId === "creatify-aurora" || modelId === "creatify-aurora-2") {
        if (!input.references[0] || !input.audioReference) {
          throw new ElevenLabsApiError("Creatify Aurora requires an image and audio reference.", 422, "INVALID_REFERENCE", false);
        }
        body.image = await buildImageReference(apiKey, input.references[0]);
        const audioAssetId = await uploadElevenLabsAsset(apiKey, input.audioReference.path, input.audioReference.mime, "avatar-audio.mp3", 20_000_000);
        body.audio = { type: "asset", asset_id: audioAssetId };
        body.resolution = input.parameters.resolution ?? caps.resolution ?? "720p";
      } else {
        body.prompt = input.parameters.prompt ?? "";
        const duration = resolveEffectiveDurationSeconds(caps, input.parameters.durationSeconds);
        body.duration_secs = duration;
        if (input.parameters.aspectRatio) {
          const allowedRatios = caps.supportedAspectRatios;
          if (!allowedRatios || allowedRatios.includes(input.parameters.aspectRatio)) {
            body.aspect_ratio = input.parameters.aspectRatio;
          }
        }
        if (input.parameters.resolution || caps.resolution) {
          body.resolution = input.parameters.resolution ?? caps.resolution;
        }
        if (caps.supportsNativeAudio) {
          body.generate_audio = input.parameters.generateAudio === true;
        }
        if (input.parameters.negativePrompt && caps.supportsNegativePrompt) {
          body.negative_prompt = input.parameters.negativePrompt;
        }
        if (input.parameters.seed !== undefined && !modelId.includes("v2.5")) {
          body.seed = input.parameters.seed;
        }
        if (input.references[0]) {
          body.start_frame = await buildImageReference(apiKey, input.references[0]);
        }
        if (input.endReference) {
          body.end_frame = await buildImageReference(apiKey, input.endReference);
        }
        if (input.references.length > 1) {
          body.images = await Promise.all(input.references.slice(1, 4).map((ref) => buildImageReference(apiKey, ref)));
        }
        // Native Seedance v2/v2.5 `videos` & `audios` references (Character Video ID, Prop Mechanics, Gray-Box 3D Previs)
        if (modelId.startsWith("bytedance-seedance-v2")) {
          const allVideoRefs = [
            ...(input.videoReference ? [input.videoReference] : []),
            ...(input.extraVideoReferences ?? []),
          ].slice(0, 3);
          if (allVideoRefs.length > 0) {
            const uploadedVideoIds = await Promise.all(
              allVideoRefs.map((v, idx) =>
                uploadElevenLabsAsset(apiKey, v.path, v.mime, `ref-video-${idx + 1}.mp4`, 60_000_000),
              ),
            );
            body.videos = uploadedVideoIds.map((assetId) => ({ type: "asset", asset_id: assetId }));
          }
          const allAudioRefs = [
            ...(input.audioReference ? [input.audioReference] : []),
            ...(input.extraAudioReferences ?? []),
          ].slice(0, 3);
          if (allAudioRefs.length > 0) {
            const uploadedAudioIds = await Promise.all(
              allAudioRefs.map((a, idx) =>
                uploadElevenLabsAsset(apiKey, a.path, a.mime, `ref-audio-${idx + 1}.mp3`, 20_000_000),
              ),
            );
            body.audios = uploadedAudioIds.map((assetId) => ({ type: "asset", asset_id: assetId }));
          }
        }
      }

      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/flows/video`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Flows Video");
      const data = (await res.json()) as { id?: string };
      if (!data.id) throw new ElevenLabsApiError("Missing generation id from ElevenLabs video flow.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
      return data.id;
    });
    return { kind: "async_submitted", operation: "flows_video", requestId: result, endpoint, keyId };
  }

  if (operation === "lipsync") {
    const { result, keyId } = await executeWithElevenLabsKey(db, async (apiKey) => {
      if (!input.videoReference || !input.audioReference) {
        throw new ElevenLabsApiError("Lip sync requires both video and audio files.", 422, "INVALID_REFERENCE", false);
      }
      const videoBuf = await readSafeFileBuffer(input.videoReference.path, 100_000_000);
      const audioBuf = await readSafeFileBuffer(input.audioReference.path, 25_000_000);
      const form = new FormData();
      form.append("model_id", "eleven_lipsync_v1");
      form.append("video_file", new Blob([new Uint8Array(videoBuf)], { type: input.videoReference.mime }), "source.mp4");
      form.append("audio_file", new Blob([new Uint8Array(audioBuf)], { type: input.audioReference.mime }), "dialogue.mp3");
      form.append("reference", input.jobId);
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/lipsync`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Lip Sync");
      const data = (await res.json()) as { lipsync_id?: string };
      if (!data.lipsync_id) throw new ElevenLabsApiError("Missing lipsync_id from ElevenLabs.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
      return data.lipsync_id;
    });
    return { kind: "async_submitted", operation: "lipsync", requestId: result, endpoint, keyId };
  }

  if (operation === "dubbing") {
    const targetLanguage = (input.parameters.targetLanguage || input.parameters.language || "en").slice(0, 10);
    const { result, keyId } = await executeWithElevenLabsKey(db, async (apiKey) => {
      if (!input.audioReference && !input.videoReference) {
        throw new ElevenLabsApiError("Dubbing requires a source audio or video file.", 422, "INVALID_REFERENCE", false);
      }
      const src = input.audioReference ?? input.videoReference!;
      const buf = await readSafeFileBuffer(src.path, 50_000_000);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(buf)], { type: src.mime }), "source.mp3");
      form.append("target_lang", targetLanguage);
      if (input.parameters.sourceLanguage) form.append("source_lang", input.parameters.sourceLanguage);
      form.append("mode", "automatic");
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/dubbing`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Dubbing");
      const data = (await res.json()) as { dubbing_id?: string };
      if (!data.dubbing_id) throw new ElevenLabsApiError("Missing dubbing_id from ElevenLabs.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
      return data.dubbing_id;
    });
    return { kind: "async_submitted", operation: "dubbing", requestId: result, endpoint, keyId, targetLanguage };
  }

  // Synchronous direct-audio operations (write binary MP3 directly to directOutputPath)
  if (!directOutputPath) {
    throw new ElevenLabsApiError("Direct output path required for synchronous ElevenLabs audio operation.", 500, "INTERNAL_ERROR", false);
  }

  const { result, keyId } = await executeWithElevenLabsKey(db, async (apiKey) => {
    let audioBytes: Buffer;
    let extraMeta: Record<string, unknown> | undefined;

    if (operation === "tts") {
      const voiceId = resolveElevenLabsVoiceId(input.parameters.voiceProfileCode);
      const ttsModel = providerModelId || "eleven_multilingual_v2";
      const ttsText = sanitizeTtsText(input.parameters.text ?? input.parameters.prompt ?? "", ttsModel);
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          text: ttsText,
          model_id: ttsModel,
          ...(input.parameters.language ? { language_code: input.parameters.language } : {}),
          voice_settings: {
            stability: input.parameters.voiceStability ?? 0.5,
            similarity_boost: input.parameters.voiceSimilarityBoost ?? 0.75,
            style: input.parameters.voiceStyle ?? 0.0,
            use_speaker_boost: input.parameters.voiceSpeakerBoost ?? true,
            ...(input.parameters.voiceSpeed !== undefined ? { speed: input.parameters.voiceSpeed } : {}),
          },
          ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Text-to-Speech");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "dialogue") {
      const dialogueModel = providerModelId || "eleven_v3";
      const inputs = (input.parameters.dialogueInputs?.length
        ? input.parameters.dialogueInputs
        : [{ text: input.parameters.text ?? input.parameters.prompt ?? "", voiceId: input.parameters.voiceProfileCode ?? "Rachel" }]
      ).map((line) => ({
        text: sanitizeTtsText(line.text, dialogueModel),
        voice_id: resolveElevenLabsVoiceId(line.voiceId),
      }));
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/text-to-dialogue?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          inputs,
          model_id: dialogueModel,
          ...(input.parameters.language ? { language_code: input.parameters.language } : {}),
          ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Text-to-Dialogue");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "sfx") {
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/sound-generation?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          text: input.parameters.text ?? input.parameters.prompt ?? "",
          model_id: providerModelId || "eleven_text_to_sound_v3",
          ...(input.parameters.durationSeconds ? { duration_seconds: Math.min(30, Math.max(0.5, input.parameters.durationSeconds)) } : {}),
          ...(input.parameters.loop !== undefined ? { loop: input.parameters.loop } : {}),
          prompt_influence: input.parameters.promptInfluence ?? 0.35,
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Sound Effects");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "music") {
      const durationSec = Math.min(180, Math.max(5, input.parameters.durationSeconds ?? 30));
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/music?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({
          prompt: input.parameters.text ?? input.parameters.prompt ?? "",
          model_id: providerModelId || "music_v2_5",
          music_length_ms: durationSec * 1000,
          force_instrumental: input.parameters.forceInstrumental ?? true,
          ...(input.parameters.lyricsText ? { lyrics_text: input.parameters.lyricsText } : {}),
          ...(input.parameters.seed !== undefined ? { seed: input.parameters.seed } : {}),
        }),
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Music Generation");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "video_to_music") {
      if (!input.videoReference) throw new ElevenLabsApiError("Video reference required for video-to-music.", 422, "INVALID_REFERENCE", false);
      const vidBuf = await readSafeFileBuffer(input.videoReference.path, 100_000_000);
      const form = new FormData();
      form.append("videos", new Blob([new Uint8Array(vidBuf)], { type: input.videoReference.mime }), "clip.mp4");
      if (input.parameters.text || input.parameters.prompt) {
        form.append("description", input.parameters.text ?? input.parameters.prompt ?? "");
      }
      form.append("model_id", providerModelId || "music_v2_5");
      form.append("add_sfx", "true");
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/music/video-to-music?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Video-to-Music");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "stem_separation") {
      if (!input.audioReference) throw new ElevenLabsApiError("Audio reference required for stem separation.", 422, "INVALID_REFERENCE", false);
      const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "track.mp3");
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/music/stem-separation?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Stem Separation");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "audio_isolation") {
      if (!input.audioReference) throw new ElevenLabsApiError("Audio reference required for audio isolation.", 422, "INVALID_REFERENCE", false);
      const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000);
      const form = new FormData();
      form.append("audio", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "noisy.mp3");
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/audio-isolation`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Audio Isolation");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "voice_changer") {
      if (!input.audioReference) throw new ElevenLabsApiError("Audio reference required for voice changer.", 422, "INVALID_REFERENCE", false);
      const voiceId = resolveElevenLabsVoiceId(input.parameters.voiceProfileCode);
      const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000);
      const form = new FormData();
      form.append("audio", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "voice.mp3");
      form.append("model_id", providerModelId || "eleven_multilingual_sts_v2");
      if (input.parameters.removeBackgroundNoise !== undefined) {
        form.append("remove_background_noise", String(input.parameters.removeBackgroundNoise));
      }
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/voice-changer/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Voice Changer");
      audioBytes = Buffer.from(await res.arrayBuffer());
    } else if (operation === "voice_design") {
      const voiceDescription = input.parameters.voiceDescription || input.parameters.prompt || input.parameters.text || "";
      const sampleText = input.parameters.sampleText || "Welcome to Kisalora Studio, where every world begins with a story and every character speaks with a distinct voice.";
      const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/text-to-voice/design?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          voice_description: voiceDescription,
          text: sampleText.length >= 100 ? sampleText : `${sampleText} ${sampleText}`.slice(0, 260),
          model_id: providerModelId || "eleven_ttv_v3",
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Voice Design");
      const json = (await res.json()) as {
        previews?: Array<{ audio_base_64?: string; generated_voice_id?: string; duration_secs?: number }>;
      };
      const first = json.previews?.[0];
      if (!first?.audio_base_64) {
        throw new ElevenLabsApiError("Voice design returned no audio preview.", 502, "ELEVENLABS_INVALID_RESPONSE", true);
      }
      audioBytes = Buffer.from(first.audio_base_64, "base64");
      extraMeta = { generatedVoiceId: first.generated_voice_id ?? null, previewCount: json.previews?.length ?? 1 };
    } else {
      throw new ElevenLabsApiError(`Unsupported ElevenLabs operation: ${operation}`, 400, "UNSUPPORTED_OPERATION", false);
    }

    if (!audioBytes.length) {
      throw new ElevenLabsApiError("ElevenLabs returned empty audio output.", 502, "ELEVENLABS_EMPTY_OUTPUT", true);
    }
    await writeFile(directOutputPath, audioBytes, { flag: "wx", mode: 0o640 });
    return { bytesWritten: audioBytes.length, extraMeta };
  });

  return {
    kind: "direct_file",
    endpoint,
    keyId,
    bytesWritten: result.bytesWritten,
    extraMeta: result.extraMeta,
  };
}

export async function waitForElevenLabsAsyncResult(
  db: Database,
  operation: "flows_image" | "flows_video" | "lipsync" | "dubbing",
  requestId: string,
  options?: { keyId?: string | null; targetLanguage?: string; directOutputPath?: string },
): Promise<{ kind: "url"; url: string } | { kind: "direct_file"; bytesWritten: number }> {
  const deadline = Date.now() + 25 * 60_000;
  let delayMs = 2000;

  while (Date.now() < deadline) {
    const statusResult = await executeWithElevenLabsKey(
      db,
      async (apiKey) => {
        if (operation === "flows_image" || operation === "flows_video") {
          const pathSegment = operation === "flows_image" ? "image" : "video";
          const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/flows/${pathSegment}/${encodeURIComponent(requestId)}`, {
            method: "GET",
            headers: { "xi-api-key": apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(30_000),
          });
          if (!res.ok) await parseErrorAndThrow(res, `ElevenLabs Flows ${pathSegment} status`);
          const data = (await res.json()) as {
            status?: string;
            content_url?: string;
            error_message?: string;
            failure_reason?: string;
          };
          if (data.status === "completed" && data.content_url) {
            return { done: true as const, url: data.content_url };
          }
          if (data.status === "failed") {
            throw new ElevenLabsApiError(
              data.error_message || data.failure_reason || "ElevenLabs generation failed.",
              422,
              "ELEVENLABS_GENERATION_FAILED",
              false,
            );
          }
          return { done: false as const };
        }

        if (operation === "lipsync") {
          const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/lipsync/${encodeURIComponent(requestId)}`, {
            method: "GET",
            headers: { "xi-api-key": apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(30_000),
          });
          if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Lip Sync status");
          const data = (await res.json()) as {
            status?: string;
            outputs?: { video_url?: string; url?: string } | Array<{ url?: string; video_url?: string }>;
            error?: string;
          };
          if (data.status === "completed") {
            const url = Array.isArray(data.outputs)
              ? data.outputs[0]?.video_url || data.outputs[0]?.url
              : data.outputs?.video_url || data.outputs?.url;
            if (!url) throw new ElevenLabsApiError("ElevenLabs Lip Sync completed without output URL.", 502, "ELEVENLABS_INVALID_RESPONSE", false);
            return { done: true as const, url };
          }
          if (data.status === "failed" || data.status === "rejected") {
            throw new ElevenLabsApiError(data.error || "ElevenLabs Lip Sync failed.", 422, "ELEVENLABS_LIPSYNC_FAILED", false);
          }
          return { done: false as const };
        }

        // Dubbing status + audio download
        const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/dubbing/${encodeURIComponent(requestId)}`, {
          method: "GET",
          headers: { "xi-api-key": apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Dubbing status");
        const data = (await res.json()) as { status?: string; error?: string; target_languages?: string[] };
        if (data.status === "dubbed") {
          const lang = options?.targetLanguage || data.target_languages?.[0] || "en";
          const audioRes = await fetch(
            `${ELEVENLABS_BASE_URL()}/v1/dubbing/${encodeURIComponent(requestId)}/audio/${encodeURIComponent(lang)}`,
            {
              method: "GET",
              headers: { "xi-api-key": apiKey },
              signal: AbortSignal.timeout(120_000),
            },
          );
          if (!audioRes.ok) await parseErrorAndThrow(audioRes, "ElevenLabs Dubbing audio download");
          const buf = Buffer.from(await audioRes.arrayBuffer());
          if (!options?.directOutputPath) throw new ElevenLabsApiError("Missing dubbing output path.", 500, "INTERNAL_ERROR", false);
          await writeFile(options.directOutputPath, buf, { flag: "wx", mode: 0o640 });
          return { done: true as const, bytesWritten: buf.length };
        }
        if (data.status === "failed") {
          throw new ElevenLabsApiError(data.error || "ElevenLabs Dubbing failed.", 422, "ELEVENLABS_DUBBING_FAILED", false);
        }
        return { done: false as const };
      },
      { preferredKeyId: options?.keyId ?? null },
    );

    if (statusResult.result.done) {
      if ("bytesWritten" in statusResult.result && typeof statusResult.result.bytesWritten === "number") {
        return { kind: "direct_file", bytesWritten: statusResult.result.bytesWritten };
      }
      if ("url" in statusResult.result && statusResult.result.url) {
        return { kind: "url", url: statusResult.result.url };
      }
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
    delayMs = Math.min(10_000, Math.round(delayMs * 1.4));
  }

  throw new ElevenLabsApiError("Timed out waiting for ElevenLabs generation result.", 504, "ELEVENLABS_TIMEOUT", false);
}

export async function transcribeElevenLabsScribe(
  db: Database,
  input: {
    audioPath: string;
    mime: string;
    language?: string;
  },
): Promise<{ text: string; words: Array<{ text: string; startMs: number; endMs: number }> }> {
  const audioBuf = await readSafeFileBuffer(input.audioPath, 50_000_000);
  const { result } = await executeWithElevenLabsKey(db, async (apiKey) => {
    const form = new FormData();
    form.append("model_id", "scribe_v2");
    form.append("file", new Blob([new Uint8Array(audioBuf)], { type: input.mime }), "audio.mp3");
    form.append("timestamps_granularity", "word");
    form.append("diarize", "true");
    if (input.language && input.language !== "auto") {
      form.append("language_code", input.language.slice(0, 10));
    }
    const res = await fetch(`${ELEVENLABS_BASE_URL()}/v1/speech-to-text`, {
      method: "POST",
      headers: { "xi-api-key": apiKey },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Scribe Speech-to-Text");
    return (await res.json()) as {
      text?: string;
      words?: Array<{ text?: string; start?: number; end?: number; type?: string }>;
    };
  });

  const words = (result.words ?? [])
    .filter((w) => w.type !== "spacing" && typeof w.text === "string" && w.text.trim().length > 0 && typeof w.start === "number" && typeof w.end === "number")
    .map((w) => ({
      text: w.text!.trim().slice(0, 80),
      startMs: Math.max(0, Math.round(w.start! * 1000)),
      endMs: Math.max(Math.round(w.start! * 1000) + 60, Math.round(w.end! * 1000)),
    }));
  return {
    text: (result.text ?? "").trim(),
    words,
  };
}
