import { writeFile } from "node:fs/promises";
import type { Database } from "@/db/connect";
import { cacheDeleteRaw, cacheGetRaw } from "@/lib/cache/cache-service";
import { getProviderMediaHostSuffixes } from "@/lib/config";
import { readZipArchive } from "@/modules/export/zip-reader";
import { findCuratedVoice } from "@/modules/voice/catalog";
import {
  getModelRegistryEntry,
  type ModelCapabilities,
  type ModelOperation,
} from "../model-registry";
import { buildElevenLabsApiBaseUrl, getEffectiveProviderConfig } from "./config-store";
import {
  classifyProviderHttpError,
  executeWithProviderKey,
  hasConfiguredProviderCredential,
  ProviderApiError,
} from "./key-pool";
import { readSafeFileBuffer } from "./media-utils";
import type {
  AiProviderCallContext,
  ExtractedStemFile,
  MediaAsyncPollResult,
  MediaExecutionOutcome,
  MediaGenerationInput,
  MediaProviderAdapter,
} from "./types";
import { classifyProviderLogError, recordAiProviderLog } from "./usage-logger";

export type ModelCode = string;

const DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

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
  if (!value || value.toLowerCase() === "default") return DEFAULT_ELEVENLABS_VOICE_ID;
  const mapped = ELEVENLABS_VOICE_NAME_TO_ID[value.toLowerCase()];
  if (mapped) return mapped;
  const curated = findCuratedVoice(value);
  if (curated) {
    return ELEVENLABS_VOICE_NAME_TO_ID[curated.code] ?? curated.providerVoiceId;
  }
  if (/^[A-Za-z0-9]{16,36}$/.test(value)) return value;
  return DEFAULT_ELEVENLABS_VOICE_ID;
}

const DEFAULT_DIALOGUE_VOICES = [
  "Rachel",
  "Adam",
  "Bella",
  "Antoni",
  "Elli",
  "Josh",
  "Charlotte",
  "Sam",
] as const;

export function resolveDialogueVoiceInputs(
  lines: ReadonlyArray<{ text: string; voiceId?: string | null; speaker?: string }>,
  fallbackVoice?: string | null,
): Array<{ text: string; voiceId: string; speaker?: string }> {
  const speakerVoices = new Map<string, string>();
  let fallbackIndex = 0;
  return lines.map((line) => {
    const rawVoice = line.voiceId?.trim();
    const explicit = rawVoice && rawVoice.toLowerCase() !== "default" ? rawVoice : null;
    const speakerKey = line.speaker?.trim().toLowerCase();
    let chosenVoice: string;
    if (explicit) {
      chosenVoice = explicit;
      if (speakerKey && !speakerVoices.has(speakerKey)) {
        speakerVoices.set(speakerKey, explicit);
      }
    } else if (speakerKey) {
      const existing = speakerVoices.get(speakerKey);
      if (existing) {
        chosenVoice = existing;
      } else {
        chosenVoice = DEFAULT_DIALOGUE_VOICES[speakerVoices.size % DEFAULT_DIALOGUE_VOICES.length]!;
        speakerVoices.set(speakerKey, chosenVoice);
      }
    } else {
      chosenVoice =
        fallbackVoice && fallbackVoice.trim().toLowerCase() !== "default"
          ? fallbackVoice.trim()
          : DEFAULT_DIALOGUE_VOICES[fallbackIndex % DEFAULT_DIALOGUE_VOICES.length]!;
      fallbackIndex += 1;
    }
    return {
      text: line.text,
      voiceId: resolveElevenLabsVoiceId(chosenVoice),
      ...(line.speaker ? { speaker: line.speaker } : {}),
    };
  });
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

export type VoicePerformancePreset =
  | "calm_cinematic"
  | "tense_urgent"
  | "whisper_intimate"
  | "warm_narrator"
  | "dramatic_confrontation";

export const VOICE_PERFORMANCE_PRESETS: Record<
  VoicePerformancePreset,
  { stability: number; style: number; speed: number; labelEn: string; labelId: string }
> = {
  calm_cinematic: { stability: 0.58, style: 0.25, speed: 0.96, labelEn: "Calm Cinematic", labelId: "Sinematik Tenang" },
  tense_urgent: { stability: 0.36, style: 0.58, speed: 1.08, labelEn: "Tense & Urgent", labelId: "Tegang & Mendesak" },
  whisper_intimate: { stability: 0.44, style: 0.32, speed: 0.9, labelEn: "Intimate / Quiet", labelId: "Intim / Pelan" },
  warm_narrator: { stability: 0.66, style: 0.2, speed: 0.98, labelEn: "Warm Narrator", labelId: "Narator Hangat" },
  dramatic_confrontation: { stability: 0.32, style: 0.7, speed: 1.02, labelEn: "Dramatic Confrontation", labelId: "Konfrontasi Dramatis" },
};

/**
 * Strips invisible characters, collapses redundant whitespace, and removes non-spoken bracketed
 * stage cues like [pause] or (whispers) when targeting non-v3/v4 TTS models so ElevenLabs credits
 * are never wasted or read aloud literally.
 */
export function sanitizeTtsText(rawText: string, modelId = "eleven_multilingual_v2"): string {
  let cleaned = rawText
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n");
  const supportsAudioTags = modelId.includes("v3") || modelId.includes("v4");
  if (!supportsAudioTags) {
    cleaned = cleaned
      .replace(/\[[^\]]{1,48}\]/g, " ")
      .replace(/\((?:pause|beat|sighs?|laughs?|whispers?|silence|sfx|music)[^)]{0,32}\)/gi, " ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

async function parseErrorAndThrow(response: Response, context: string): Promise<never> {
  const body = await response.text().catch(() => "");
  const classified = classifyProviderHttpError("elevenlabs", response.status, body);
  let detail = `${context} failed (HTTP ${response.status})`;
  try {
    const parsed = JSON.parse(body) as { detail?: string | { message?: string; status?: string } };
    if (typeof parsed.detail === "string") detail = parsed.detail;
    else if (parsed.detail?.message) detail = parsed.detail.message;
  } catch {
    if (body) detail = `${detail}: ${body.slice(0, 200)}`;
  }
  throw new ProviderApiError({
    provider: "elevenlabs",
    message: detail,
    status: response.status,
    code: classified.code,
    category: classified.category,
    shouldFailover: classified.shouldFailover,
  });
}

export function resolveElevenLabsOperation(
  modelCode: ModelCode,
  capabilities?: ModelCapabilities,
): ModelOperation {
  if (capabilities?.operation) return capabilities.operation;
  const entry = getModelRegistryEntry(modelCode);
  if (entry?.capabilities.operation) return entry.capabilities.operation;
  if (modelCode === "video-lipsync") return "lipsync";
  return "tts";
}

export function isAsyncElevenLabsOperation(op: string): op is "lipsync" | "dubbing" {
  return op === "lipsync" || op === "dubbing";
}

export const elevenLabsMediaAdapter: MediaProviderAdapter = {
  provider: "elevenlabs",

  async isConfigured(db: Database): Promise<boolean> {
    const cfg = await getEffectiveProviderConfig(db, "elevenlabs");
    if (!cfg.enabled) return false;
    return hasConfiguredProviderCredential(db, "elevenlabs");
  },

  allowedMediaHostSuffixes(): string[] {
    return getProviderMediaHostSuffixes("elevenlabs");
  },

  async submitOrExecute(
    db: Database,
    input: MediaGenerationInput,
    directOutputPath: string,
  ): Promise<MediaExecutionOutcome> {
    const config = await getEffectiveProviderConfig(db, "elevenlabs");
    if (!config.enabled) {
      throw new ProviderApiError({
        provider: "elevenlabs",
        message: "ElevenLabs provider is disabled.",
        status: 503,
        code: "PROVIDER_DISABLED",
        category: "MODEL_PERMISSION",
        shouldFailover: false,
      });
    }
    const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);
    const entry = getModelRegistryEntry(input.modelCode);
    const capabilities = input.capabilitiesOverride ?? entry?.capabilities ?? {};
    const operation = resolveElevenLabsOperation(input.modelCode, capabilities);
    const providerModelId = capabilities.providerModelId ?? "";
    const endpoint = input.endpointOverride || entry?.endpoint || `elevenlabs/${operation}`;

    // ElevenLabs Creator tier does NOT support Image & Video Flows API (requires Pro).
    if (operation === "vertex_image" || operation === "alibaba_image" || operation === "vertex_veo" || operation === "vertex_omni" || operation === "alibaba_video") {
      throw new ProviderApiError({
        provider: "elevenlabs",
        message: "ElevenLabs Creator adapter handles audio and lipsync operations only.",
        status: 400,
        code: "UNSUPPORTED_OPERATION",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }

    if (operation === "lipsync") {
      const exec = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
        if (!input.videoReference || !input.audioReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Lip Sync requires both a video and an audio reference.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const videoBuf = await readSafeFileBuffer(input.videoReference.path, 100_000_000, "elevenlabs");
        const audioBuf = await readSafeFileBuffer(input.audioReference.path, 25_000_000, "elevenlabs");
        const form = new FormData();
        form.append("model_id", providerModelId || "eleven_lipsync_v1");
        form.append("video_file", new Blob([new Uint8Array(videoBuf)], { type: input.videoReference.mime }), "source.mp4");
        form.append("audio_file", new Blob([new Uint8Array(audioBuf)], { type: input.audioReference.mime }), "dialogue.mp3");
        form.append("reference", input.jobId);
        const res = await fetch(`${baseUrl}/v1/lipsync`, {
          method: "POST",
          headers: { "xi-api-key": apiKey },
          body: form,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Lip Sync");
        const data = (await res.json()) as { lipsync_id?: string };
        if (!data.lipsync_id) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Missing lipsync_id from ElevenLabs.",
            status: 502,
            code: "ELEVENLABS_INVALID_RESPONSE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        return data.lipsync_id;
      });
      return {
        kind: "async_submitted",
        operation: "lipsync",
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
          region: config.endpointConfig.dataResidency ?? config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: providerModelId || "eleven_lipsync_v1",
        },
      };
    }

    if (operation === "dubbing") {
      const targetLanguage = (input.parameters.targetLanguage || input.parameters.language || "en").slice(0, 10);
      const exec = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
        if (!input.audioReference && !input.videoReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Dubbing requires a source audio or video file.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const src = input.audioReference ?? input.videoReference!;
        const buf = await readSafeFileBuffer(src.path, 50_000_000, "elevenlabs");
        const form = new FormData();
        const dubFilename = src.mime.startsWith("video/") ? "source.mp4" : "source.mp3";
        form.append("file", new Blob([new Uint8Array(buf)], { type: src.mime }), dubFilename);
        form.append("target_lang", targetLanguage);
        if (input.parameters.sourceLanguage) form.append("source_lang", input.parameters.sourceLanguage);
        form.append("mode", "automatic");
        const res = await fetch(`${baseUrl}/v1/dubbing`, {
          method: "POST",
          headers: { "xi-api-key": apiKey },
          body: form,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Dubbing");
        const data = (await res.json()) as { dubbing_id?: string };
        if (!data.dubbing_id) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Missing dubbing_id from ElevenLabs.",
            status: 502,
            code: "ELEVENLABS_INVALID_RESPONSE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        return data.dubbing_id;
      });
      return {
        kind: "async_submitted",
        operation: "dubbing",
        requestId: exec.result,
        endpoint,
        keyId: exec.keyId,
        targetLanguage,
        telemetry: {
          keyId: exec.keyId,
          keyLabel: exec.keyLabel,
          keyPrefix: exec.keyPrefix,
          failoverAttempts: exec.failoverAttempts,
          failoverErrors: exec.failoverErrors,
          authSource: "db_pool",
          region: config.endpointConfig.dataResidency ?? config.region,
          httpStatus: 200,
          providerRequestId: exec.result,
          providerModelId: providerModelId || "dubbing_v1",
        },
      };
    }

    const exec = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
      let audioBytes: Buffer;
      let extraMeta: Record<string, unknown> | undefined;
      let additionalStems: ExtractedStemFile[] | undefined;

      if (operation === "tts") {
        const voiceId = resolveElevenLabsVoiceId(input.parameters.voiceProfileCode);
        const ttsModel = providerModelId || "eleven_multilingual_v2";
        const ttsText = sanitizeTtsText(input.parameters.text ?? input.parameters.prompt ?? "", ttsModel);
        const res = await fetch(`${baseUrl}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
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
        const resolvedLines = resolveDialogueVoiceInputs(
          input.parameters.dialogueInputs?.length
            ? input.parameters.dialogueInputs
            : [{ text: input.parameters.text ?? input.parameters.prompt ?? "", voiceId: input.parameters.voiceProfileCode ?? "Rachel" }],
          input.parameters.voiceProfileCode,
        );
        const inputs = resolvedLines.map((line) => ({
          text: sanitizeTtsText(line.text, dialogueModel),
          voice_id: line.voiceId,
        }));
        const res = await fetch(`${baseUrl}/v1/text-to-dialogue?output_format=mp3_44100_128`, {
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
        const res = await fetch(`${baseUrl}/v1/sound-generation?output_format=mp3_44100_128`, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({
            text: input.parameters.text ?? input.parameters.prompt ?? "",
            model_id: providerModelId || "eleven_text_to_sound_v3",
            ...(input.parameters.durationSeconds
              ? { duration_seconds: Math.min(30, Math.max(0.5, input.parameters.durationSeconds)) }
              : {}),
            ...(input.parameters.loop !== undefined ? { loop: input.parameters.loop } : {}),
            prompt_influence: input.parameters.promptInfluence ?? 0.35,
          }),
          signal: AbortSignal.timeout(90_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Sound Effects");
        audioBytes = Buffer.from(await res.arrayBuffer());
      } else if (operation === "music") {
        const durationSec = Math.min(180, Math.max(5, input.parameters.durationSeconds ?? 30));
        const res = await fetch(`${baseUrl}/v1/music?output_format=mp3_44100_192`, {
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
        if (!input.videoReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Video reference required for video-to-music.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const vidBuf = await readSafeFileBuffer(input.videoReference.path, 100_000_000, "elevenlabs");
        const form = new FormData();
        form.append("videos", new Blob([new Uint8Array(vidBuf)], { type: input.videoReference.mime }), "clip.mp4");
        if (input.parameters.text || input.parameters.prompt) {
          form.append("description", input.parameters.text ?? input.parameters.prompt ?? "");
        }
        form.append("model_id", providerModelId || "music_v2_5");
        form.append("add_sfx", "true");
        const res = await fetch(`${baseUrl}/v1/music/video-to-music?output_format=mp3_44100_192`, {
          method: "POST",
          headers: { "xi-api-key": apiKey },
          body: form,
          signal: AbortSignal.timeout(180_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Video-to-Music");
        audioBytes = Buffer.from(await res.arrayBuffer());
      } else if (operation === "stem_separation") {
        if (!input.audioReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Audio reference required for stem separation.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000, "elevenlabs");
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "track.mp3");
        form.append("stem_variation_id", input.parameters.stemVariation ?? "six_stems_v1");
        const res = await fetch(`${baseUrl}/v1/music/stem-separation?output_format=mp3_44100_192`, {
          method: "POST",
          headers: { "xi-api-key": apiKey },
          body: form,
          signal: AbortSignal.timeout(180_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Stem Separation");
        const rawPayload = Buffer.from(await res.arrayBuffer());
        const isZip =
          Boolean(res.headers.get("content-type")?.toLowerCase().includes("zip"))
          || (
            rawPayload.length >= 4
            && rawPayload[0] === 0x50
            && rawPayload[1] === 0x4b
            && rawPayload[2] === 0x03
            && rawPayload[3] === 0x04
          );
        if (isZip) {
          let entries;
          try {
            entries = readZipArchive(rawPayload, {
              maxEntries: 16,
              maxTotalUncompressedBytes: 150_000_000,
              maxEntryBytes: 60_000_000,
            });
          } catch (zipErr) {
            throw new ProviderApiError({
              provider: "elevenlabs",
              message: `ElevenLabs stem separation returned an invalid ZIP archive: ${zipErr instanceof Error ? zipErr.message : String(zipErr)}`,
              status: 502,
              code: "ELEVENLABS_INVALID_RESPONSE",
              category: "PROVIDER_OUTAGE",
              shouldFailover: false,
            });
          }
          const audioExtPattern = /\.(mp3|wav|flac|ogg|m4a)$/i;
          const stemEntries = [...entries.values()]
            .filter((entry) => audioExtPattern.test(entry.path) && entry.data.length > 0)
            .sort((a, b) => {
              const aVocals = /vocals?/i.test(a.path) ? 0 : 1;
              const bVocals = /vocals?/i.test(b.path) ? 0 : 1;
              if (aVocals !== bVocals) return aVocals - bVocals;
              return a.path.localeCompare(b.path);
            });
          if (stemEntries.length === 0) {
            throw new ProviderApiError({
              provider: "elevenlabs",
              message: "ElevenLabs stem separation ZIP contained no audio stems.",
              status: 502,
              code: "ELEVENLABS_EMPTY_OUTPUT",
              category: "PROVIDER_OUTAGE",
              shouldFailover: false,
            });
          }
          const primary = stemEntries[0]!;
          const stemMeta = (entryPath: string) => {
            const base = entryPath.split("/").pop() ?? entryPath;
            const dot = base.lastIndexOf(".");
            const rawLabel = dot > 0 ? base.slice(0, dot) : base;
            const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "mp3";
            return {
              label: rawLabel.replace(/[_-]+/g, " ").trim().slice(0, 60) || "Stem",
              ext,
            };
          };
          const primaryMeta = stemMeta(primary.path);
          audioBytes = primary.data;
          const extras: ExtractedStemFile[] = [];
          for (let i = 1; i < stemEntries.length; i += 1) {
            const extraEntry = stemEntries[i]!;
            const info = stemMeta(extraEntry.path);
            const stemPath = `${directOutputPath}.stem-${i}`;
            await writeFile(stemPath, extraEntry.data, { flag: "wx", mode: 0o640 });
            extras.push({ label: info.label, tempPath: stemPath, ext: info.ext, bytes: extraEntry.data.length });
          }
          if (extras.length > 0) additionalStems = extras;
          extraMeta = {
            primaryStemLabel: primaryMeta.label,
            stemCount: stemEntries.length,
            stemLabels: [primaryMeta.label, ...extras.map((s) => s.label)],
          };
        } else {
          audioBytes = rawPayload;
        }
      } else if (operation === "audio_isolation") {
        if (!input.audioReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Audio reference required for audio isolation.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000, "elevenlabs");
        const form = new FormData();
        form.append("audio", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "noisy.mp3");
        const res = await fetch(`${baseUrl}/v1/audio-isolation`, {
          method: "POST",
          headers: { "xi-api-key": apiKey },
          body: form,
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Audio Isolation");
        audioBytes = Buffer.from(await res.arrayBuffer());
      } else if (operation === "voice_changer") {
        // Official OpenAPI endpoint: POST /v1/speech-to-speech/{voice_id}
        if (!input.audioReference) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Audio reference required for voice changer.",
            status: 422,
            code: "INVALID_REFERENCE",
            category: "BAD_REQUEST",
            shouldFailover: false,
          });
        }
        const voiceId = resolveElevenLabsVoiceId(input.parameters.voiceProfileCode);
        const audBuf = await readSafeFileBuffer(input.audioReference.path, 35_000_000, "elevenlabs");
        const form = new FormData();
        form.append("audio", new Blob([new Uint8Array(audBuf)], { type: input.audioReference.mime }), "voice.mp3");
        form.append("model_id", providerModelId || "eleven_voice_changer_v2");
        if (input.parameters.removeBackgroundNoise !== undefined) {
          form.append("remove_background_noise", String(input.parameters.removeBackgroundNoise));
        }
        const res = await fetch(
          `${baseUrl}/v1/speech-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: { "xi-api-key": apiKey },
            body: form,
            signal: AbortSignal.timeout(120_000),
          },
        );
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Voice Changer");
        audioBytes = Buffer.from(await res.arrayBuffer());
      } else if (operation === "voice_design") {
        const rawDesc = (input.parameters.voiceDescription || input.parameters.prompt || input.parameters.text || "").trim();
        const voiceDescription = rawDesc.length >= 20
          ? rawDesc.slice(0, 1000)
          : `${rawDesc || "Expressive character"} — natural cinematic acting voice with clear diction.`.slice(0, 1000);
        const sampleText =
          input.parameters.sampleText
          || "Welcome to Kisalora Studio, where every world begins with a story and every character speaks with a distinct voice.";
        const res = await fetch(`${baseUrl}/v1/text-to-voice/design?output_format=mp3_44100_128`, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            voice_description: voiceDescription,
            text: sampleText.length >= 100 ? sampleText : `${sampleText} ${sampleText}`.slice(0, 260),
            model_id: providerModelId || "eleven_ttv_v4",
          }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Voice Design");
        const json = (await res.json()) as {
          previews?: Array<{ audio_base_64?: string; generated_voice_id?: string; duration_secs?: number }>;
        };
        const first = json.previews?.[0];
        if (!first?.audio_base_64) {
          throw new ProviderApiError({
            provider: "elevenlabs",
            message: "Voice design returned no audio preview.",
            status: 502,
            code: "ELEVENLABS_INVALID_RESPONSE",
            category: "PROVIDER_OUTAGE",
            shouldFailover: true,
          });
        }
        audioBytes = Buffer.from(first.audio_base_64, "base64");
        extraMeta = { generatedVoiceId: first.generated_voice_id ?? null, previewCount: json.previews?.length ?? 1 };
      } else {
        throw new ProviderApiError({
          provider: "elevenlabs",
          message: `Unsupported ElevenLabs operation: ${operation}`,
          status: 400,
          code: "UNSUPPORTED_OPERATION",
          category: "BAD_REQUEST",
          shouldFailover: false,
        });
      }

      if (!audioBytes.length) {
        throw new ProviderApiError({
          provider: "elevenlabs",
          message: "ElevenLabs returned empty audio output.",
          status: 502,
          code: "ELEVENLABS_EMPTY_OUTPUT",
          category: "PROVIDER_OUTAGE",
          shouldFailover: true,
        });
      }
      await writeFile(directOutputPath, audioBytes, { flag: "wx", mode: 0o640 });
      return { bytesWritten: audioBytes.length, extraMeta, additionalStems };
    });

    return {
      kind: "direct_file",
      endpoint,
      keyId: exec.keyId,
      bytesWritten: exec.result.bytesWritten,
      extraMeta: exec.result.extraMeta,
      ...(exec.result.additionalStems?.length ? { additionalStems: exec.result.additionalStems } : {}),
      telemetry: {
        keyId: exec.keyId,
        keyLabel: exec.keyLabel,
        keyPrefix: exec.keyPrefix,
        failoverAttempts: exec.failoverAttempts,
        failoverErrors: exec.failoverErrors,
        authSource: "db_pool",
        region: config.endpointConfig.dataResidency ?? config.region,
        httpStatus: 200,
        providerModelId: providerModelId || operation,
      },
    };
  },

  async waitForAsyncResult(
    db: Database,
    operation: string,
    requestId: string,
    options,
  ): Promise<MediaAsyncPollResult> {
    if (!isAsyncElevenLabsOperation(operation)) {
      throw new ProviderApiError({
        provider: "elevenlabs",
        message: `Unexpected async wait for synchronous ElevenLabs operation: ${operation}`,
        status: 500,
        code: "INTERNAL_ERROR",
        category: "BAD_REQUEST",
        shouldFailover: false,
      });
    }

    const config = await getEffectiveProviderConfig(db, "elevenlabs");
    const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);
    const deadline = Date.now() + 25 * 60_000;
    let delayMs = 2000;
    let polls = 0;

    while (Date.now() < deadline) {
      polls += 1;
      if (polls % 10 === 0 && options.extendLease) {
        await options.extendLease();
      }

      const statusResult = await executeWithProviderKey(
        db,
        "elevenlabs",
        async ({ secret: apiKey }) => {
          if (operation === "lipsync") {
            const res = await fetch(`${baseUrl}/v1/lipsync/${encodeURIComponent(requestId)}`, {
              method: "GET",
              headers: { "xi-api-key": apiKey, Accept: "application/json" },
              signal: AbortSignal.timeout(30_000),
            });
            if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Lip Sync status");
            const data = (await res.json()) as {
              status?: string;
              outputs?: { synced_video?: { url?: string }; video_url?: string; url?: string }
                | Array<{ url?: string; video_url?: string }>;
              error?: string;
            };
            if (data.status === "completed") {
              const url = Array.isArray(data.outputs)
                ? data.outputs[0]?.video_url || data.outputs[0]?.url
                : data.outputs?.synced_video?.url || data.outputs?.video_url || data.outputs?.url;
              if (!url) {
                throw new ProviderApiError({
                  provider: "elevenlabs",
                  message: "ElevenLabs Lip Sync completed without output URL.",
                  status: 502,
                  code: "ELEVENLABS_INVALID_RESPONSE",
                  category: "PROVIDER_OUTAGE",
                  shouldFailover: false,
                });
              }
              return { done: true as const, url };
            }
            if (data.status === "failed" || data.status === "rejected") {
              throw new ProviderApiError({
                provider: "elevenlabs",
                message: data.error || "ElevenLabs Lip Sync failed.",
                status: 422,
                code: "ELEVENLABS_LIPSYNC_FAILED",
                category: "BAD_REQUEST",
                shouldFailover: false,
              });
            }
            return { done: false as const };
          }

          // Dubbing status + audio download
          const res = await fetch(`${baseUrl}/v1/dubbing/${encodeURIComponent(requestId)}`, {
            method: "GET",
            headers: { "xi-api-key": apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(30_000),
          });
          if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Dubbing status");
          const data = (await res.json()) as { status?: string; error?: string; target_languages?: string[] };
          if (data.status === "dubbed") {
            const lang = options.targetLanguage || data.target_languages?.[0] || "en";
            const audioRes = await fetch(
              `${baseUrl}/v1/dubbing/${encodeURIComponent(requestId)}/audio/${encodeURIComponent(lang)}`,
              {
                method: "GET",
                headers: { "xi-api-key": apiKey },
                signal: AbortSignal.timeout(120_000),
              },
            );
            if (!audioRes.ok) await parseErrorAndThrow(audioRes, "ElevenLabs Dubbing audio download");
            const buf = Buffer.from(await audioRes.arrayBuffer());
            await writeFile(options.directOutputPath, buf, { flag: "wx", mode: 0o640 });
            return { done: true as const, bytesWritten: buf.length };
          }
          if (data.status === "failed") {
            throw new ProviderApiError({
              provider: "elevenlabs",
              message: data.error || "ElevenLabs Dubbing failed.",
              status: 422,
              code: "ELEVENLABS_DUBBING_FAILED",
              category: "BAD_REQUEST",
              shouldFailover: false,
            });
          }
          return { done: false as const };
        },
        { preferredKeyId: options.keyId ?? null },
      );

      if (statusResult.result.done) {
        if ("bytesWritten" in statusResult.result && typeof statusResult.result.bytesWritten === "number") {
          return { kind: "direct_file", bytesWritten: statusResult.result.bytesWritten, pollCount: polls };
        }
        if ("url" in statusResult.result && statusResult.result.url) {
          return { kind: "url", url: statusResult.result.url, pollCount: polls };
        }
      }

      // Poll sleep in 250ms steps so a Redis webhook wake hint cuts latency immediately.
      const sleepUntil = Date.now() + delayMs;
      while (Date.now() < sleepUntil) {
        const wake = await cacheGetRaw("elevenlabs-webhook-wake", requestId).catch(() => null);
        if (wake) {
          await cacheDeleteRaw("elevenlabs-webhook-wake", requestId).catch(() => undefined);
          break;
        }
        const remaining = sleepUntil - Date.now();
        if (remaining <= 0) break;
        await new Promise((resolve) => setTimeout(resolve, Math.min(250, remaining)));
      }
      delayMs = Math.min(10_000, Math.round(delayMs * 1.4));
    }

    throw new ProviderApiError({
      provider: "elevenlabs",
      message: "Timed out waiting for ElevenLabs generation result.",
      status: 504,
      code: "ELEVENLABS_TIMEOUT",
      category: "PROVIDER_OUTAGE",
      shouldFailover: false,
    });
  },
};

export async function transcribeElevenLabsScribe(
  db: Database,
  input: {
    audioPath: string;
    mime: string;
    language?: string;
    modelId?: string;
    logContext?: AiProviderCallContext;
  },
): Promise<{ text: string; words: Array<{ text: string; startMs: number; endMs: number }> }> {
  const startedAt = new Date();
  const modelId = input.modelId || "scribe_v3";
  const endpoint = `elevenlabs/speech-to-text/${modelId}`;
  const ctx = input.logContext;
  let region = "global";

  try {
    const config = await getEffectiveProviderConfig(db, "elevenlabs");
    region = config.endpointConfig.dataResidency ?? config.region;
    if (!config.enabled) {
      throw new ProviderApiError({
        provider: "elevenlabs",
        message: "ElevenLabs provider is disabled.",
        status: 503,
        code: "PROVIDER_DISABLED",
        category: "MODEL_PERMISSION",
        shouldFailover: false,
      });
    }
    const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);
    const audioBuf = await readSafeFileBuffer(input.audioPath, 50_000_000, "elevenlabs");
    const exec = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
      const form = new FormData();
      form.append("model_id", modelId);
      form.append("file", new Blob([new Uint8Array(audioBuf)], { type: input.mime }), "audio.mp3");
      form.append("timestamps_granularity", "word");
      form.append("diarize", "true");
      if (input.language && input.language !== "auto") {
        form.append("language_code", input.language.slice(0, 10));
      }
      const res = await fetch(`${baseUrl}/v1/speech-to-text`, {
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

    const words = (exec.result.words ?? [])
      .filter(
        (w) =>
          w.type !== "spacing"
          && typeof w.text === "string"
          && w.text.trim().length > 0
          && typeof w.start === "number"
          && typeof w.end === "number",
      )
      .map((w) => ({
        text: w.text!.trim().slice(0, 80),
        startMs: Math.max(0, Math.round(w.start! * 1000)),
        endMs: Math.max(Math.round(w.start! * 1000) + 60, Math.round(w.end! * 1000)),
      }));

    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "audio_tool",
      operation: "scribe_stt",
      feature: ctx?.feature ?? "auto_caption",
      modelCode: "audio-scribe",
      providerModelId: modelId,
      endpoint,
      status: "SUCCESS",
      httpStatus: 200,
      startedAt,
      providerKeyId: exec.keyId,
      keyLabelSnapshot: exec.keyLabel ?? null,
      keyPrefixSnapshot: exec.keyPrefix ?? null,
      failoverAttempts: exec.failoverAttempts ?? 0,
      jobId: ctx?.jobId ?? null,
      ownerUserId: ctx?.ownerUserId ?? null,
      estimatedCostMicroUsd: ctx?.estimatedCostMicroUsd ?? null,
      actualCostMicroUsd: ctx?.estimatedCostMicroUsd ?? null,
      metadata: {
        region,
        authSource: "db_pool",
        outputKind: "transcript",
        wordCount: words.length,
        ...(exec.failoverErrors?.length ? { failoverErrors: exec.failoverErrors } : {}),
        ...(ctx?.processSource ? { processSource: ctx.processSource } : {}),
      },
    });

    return {
      text: (exec.result.text ?? "").trim(),
      words,
    };
  } catch (error) {
    const classified = classifyProviderLogError(error);
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "audio_tool",
      operation: "scribe_stt",
      feature: ctx?.feature ?? "auto_caption",
      modelCode: "audio-scribe",
      providerModelId: modelId,
      endpoint,
      status: classified.status,
      httpStatus: classified.httpStatus,
      startedAt,
      providerKeyId: classified.telemetry?.keyId ?? null,
      keyLabelSnapshot: classified.telemetry?.keyLabel ?? null,
      keyPrefixSnapshot: classified.telemetry?.keyPrefix ?? null,
      failoverAttempts: classified.telemetry?.failoverAttempts ?? 0,
      jobId: ctx?.jobId ?? null,
      ownerUserId: ctx?.ownerUserId ?? null,
      estimatedCostMicroUsd: ctx?.estimatedCostMicroUsd ?? null,
      errorCode: classified.errorCode,
      errorCategory: classified.errorCategory,
      errorMessage: classified.errorMessage,
      metadata: {
        region,
        ...(classified.telemetry?.failoverErrors?.length
          ? { failoverErrors: classified.telemetry.failoverErrors }
          : {}),
        ...(ctx?.processSource ? { processSource: ctx.processSource } : {}),
      },
    });
    throw error;
  }
}

export async function createElevenLabsVoiceFromPreview(
  db: Database,
  input: {
    name: string;
    description: string;
    generatedVoiceId: string;
    logContext?: AiProviderCallContext;
  },
): Promise<{ voiceId: string }> {
  const startedAt = new Date();
  const endpoint = "elevenlabs/text-to-voice";
  const ctx = input.logContext;
  let region = "global";

  try {
    const config = await getEffectiveProviderConfig(db, "elevenlabs");
    region = config.endpointConfig.dataResidency ?? config.region;
    if (!config.enabled) {
      throw new ProviderApiError({
        provider: "elevenlabs",
        message: "ElevenLabs provider is disabled.",
        status: 503,
        code: "PROVIDER_DISABLED",
        category: "MODEL_PERMISSION",
        shouldFailover: false,
      });
    }
    const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);
    const voiceName = input.name.trim().slice(0, 100) || "Kisalora Character Voice";
    const rawDesc = input.description.trim();
    const voiceDescription = rawDesc.length >= 20
      ? rawDesc.slice(0, 1000)
      : `${rawDesc || voiceName} — custom cinematic character voice created in Kisalora Studio.`.slice(0, 1000);

    const exec = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
      const res = await fetch(`${baseUrl}/v1/text-to-voice`, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          voice_name: voiceName,
          voice_description: voiceDescription,
          generated_voice_id: input.generatedVoiceId.trim(),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs Create Voice From Preview");
      const json = (await res.json()) as { voice_id?: string };
      if (!json.voice_id?.trim()) {
        throw new ProviderApiError({
          provider: "elevenlabs",
          message: "Missing voice_id from ElevenLabs create-voice-from-preview.",
          status: 502,
          code: "ELEVENLABS_INVALID_RESPONSE",
          category: "PROVIDER_OUTAGE",
          shouldFailover: false,
        });
      }
      return json.voice_id.trim();
    });

    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "audio_tool",
      operation: "voice_create",
      feature: ctx?.feature ?? "voice_promote",
      modelCode: "audio-voice-design",
      providerModelId: "eleven_ttv_v4",
      endpoint,
      status: "SUCCESS",
      httpStatus: 200,
      startedAt,
      providerKeyId: exec.keyId,
      keyLabelSnapshot: exec.keyLabel ?? null,
      keyPrefixSnapshot: exec.keyPrefix ?? null,
      failoverAttempts: exec.failoverAttempts ?? 0,
      ownerUserId: ctx?.ownerUserId ?? null,
      providerRequestId: exec.result,
      metadata: {
        region,
        authSource: "db_pool",
        outputKind: "voice",
        processSource: ctx?.processSource ?? "web",
        ...(exec.failoverErrors?.length ? { failoverErrors: exec.failoverErrors } : {}),
      },
    });
    return { voiceId: exec.result };
  } catch (error) {
    const classified = classifyProviderLogError(error);
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "audio_tool",
      operation: "voice_create",
      feature: ctx?.feature ?? "voice_promote",
      modelCode: "audio-voice-design",
      providerModelId: "eleven_ttv_v4",
      endpoint,
      status: classified.status,
      httpStatus: classified.httpStatus,
      startedAt,
      providerKeyId: classified.telemetry?.keyId ?? null,
      keyLabelSnapshot: classified.telemetry?.keyLabel ?? null,
      keyPrefixSnapshot: classified.telemetry?.keyPrefix ?? null,
      failoverAttempts: classified.telemetry?.failoverAttempts ?? 0,
      ownerUserId: ctx?.ownerUserId ?? null,
      errorCode: classified.errorCode,
      errorCategory: classified.errorCategory,
      errorMessage: classified.errorMessage,
      metadata: {
        region,
        processSource: ctx?.processSource ?? "web",
        ...(classified.telemetry?.failoverErrors?.length
          ? { failoverErrors: classified.telemetry.failoverErrors }
          : {}),
      },
    });
    throw error;
  }
}

export async function testElevenLabsConnection(db: Database): Promise<{
  ok: boolean;
  status: string;
  tier: string | null;
  remainingCredits: number | null;
  error: string | null;
}> {
  const config = await getEffectiveProviderConfig(db, "elevenlabs");
  const baseUrl = buildElevenLabsApiBaseUrl(config.endpointConfig);
  try {
    const { result } = await executeWithProviderKey(db, "elevenlabs", async ({ secret: apiKey }) => {
      const res = await fetch(`${baseUrl}/v1/user/subscription`, {
        method: "GET",
        headers: { "xi-api-key": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) await parseErrorAndThrow(res, "ElevenLabs subscription check");
      return (await res.json()) as {
        tier?: string;
        character_count?: number;
        character_limit?: number;
      };
    });
    const remaining =
      typeof result.character_limit === "number" && typeof result.character_count === "number"
        ? Math.max(0, Math.round(result.character_limit - result.character_count))
        : null;
    return {
      ok: true,
      status: "CONNECTED",
      tier: result.tier ?? null,
      remainingCredits: remaining,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: err instanceof ProviderApiError ? err.code : "CONNECTION_FAILED",
      tier: null,
      remainingCredits: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
