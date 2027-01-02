import { execFile as execFileCallback } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { dialogueLines, generationQuotes, storedImages } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { createScratchSubdir } from "@/modules/asset/storage";
import { mediaPath, type SourceAsset } from "@/modules/render/sources";
import { buildCaptionClipsFromWords, type CaptionWord } from "@/modules/timeline/auto-caption";
import { compositionSchema, sourceSpanMs, type Clip, type Composition } from "@/modules/timeline/composition";
import { textPresets } from "@/modules/timeline/text";
import { audioFilter } from "@/modules/render/filters";
import { transcribeElevenLabsScribe } from "./providers/elevenlabs";
import { recordAiProviderLog } from "./providers/usage-logger";

const execFile = promisify(execFileCallback);

export const autoCaptionInputSchema = z.strictObject({
  scope: z.enum(["timeline", "selection", "range"]).default("timeline"),
  clipIds: z.array(z.uuid()).max(64).default([]),
  range: z
    .strictObject({
      startMs: z.number().int().min(0),
      endMs: z.number().int().positive(),
    })
    .refine((r) => r.endMs > r.startMs)
    .optional(),
  language: z.string().trim().min(2).max(16).default("auto"),
  stylePreset: z.enum(textPresets).default("karaoke"),
  maxWordsPerCue: z.number().int().min(2).max(14).default(6),
  replaceExisting: z.boolean().default(true),
  providerProcessingAccepted: z.literal(true).optional(),
}).refine((input) => input.scope !== "range" || !!input.range, { path: ["range"], message: "Range required." })
  .refine((input) => input.scope !== "selection" || input.clipIds.length > 0, { path: ["clipIds"], message: "Select at least one clip." });

export type AutoCaptionInput = z.infer<typeof autoCaptionInputSchema>;

type TargetAudioSelection = {
  clips: Clip[];
  rangeStartMs: number;
  rangeEndMs: number;
  durationMs: number;
  tracks: Composition["tracks"];
};

export function selectTargetAudioClips(
  composition: Composition,
  input: AutoCaptionInput,
): TargetAudioSelection {
  const trackMap = new Map(composition.tracks.map((t) => [t.id, t]));
  const hasSolo = composition.tracks.some((t) => t.solo);
  const selectedIds = new Set(input.clipIds);

  const audibleClips = composition.clips.filter((clip) => {
    if (clip.disabled || clip.muted || !clip.assetId || clip.isAdjustmentLayer) return false;
    if (clip.freezeAtSourceMs !== null && clip.freezeAtSourceMs !== undefined) return false;
    const isAudioOrVideo = clip.trackId.startsWith("A") || clip.trackId.startsWith("V");
    if (!isAudioOrVideo) return false;
    const track = trackMap.get(clip.trackId);
    if (!track || track.muted || track.gain <= 0 || clip.gain <= 0) return false;
    if (hasSolo && !track.solo) return false;

    if (input.scope === "selection") {
      return selectedIds.has(clip.id);
    }
    if (input.scope === "range" && input.range) {
      return clip.startMs < input.range.endMs && clip.startMs + clip.durationMs > input.range.startMs;
    }
    return true;
  });

  if (!audibleClips.length) {
    return { clips: [], rangeStartMs: 0, rangeEndMs: 0, durationMs: 0, tracks: composition.tracks };
  }

  const minStart = Math.min(...audibleClips.map((c) => c.startMs));
  const maxEnd = Math.max(...audibleClips.map((c) => c.startMs + c.durationMs));
  const rangeStartMs = input.scope === "range" && input.range ? Math.max(input.range.startMs, minStart) : minStart;
  const rangeEndMs = input.scope === "range" && input.range ? Math.min(input.range.endMs, maxEnd) : maxEnd;
  const durationMs = Math.max(0, rangeEndMs - rangeStartMs);

  return { clips: audibleClips, rangeStartMs, rangeEndMs, durationMs, tracks: composition.tracks };
}

function tokenizeToWords(text: string, startMs: number, endMs: number): CaptionWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const span = Math.max(200, endMs - startMs);
  const step = span / tokens.length;
  return tokens.map((token, idx) => {
    const wStart = Math.round(startMs + idx * step);
    const wEnd = Math.max(wStart + 80, Math.round(startMs + (idx + 1) * step));
    return { text: token.slice(0, 80), startMs: wStart, endMs: wEnd };
  });
}

function buildMockTranscriptionWords(
  selection: TargetAudioSelection,
  language: string,
  storyDialogue: readonly { text: string; startMs: number; endMs: number }[],
): CaptionWord[] {
  if (storyDialogue.length > 0) {
    const words: CaptionWord[] = [];
    let cursor = selection.rangeStartMs;
    for (const line of storyDialogue) {
      const len = Math.max(1200, Math.min(4500, line.endMs - line.startMs || 2200));
      if (cursor >= selection.rangeEndMs) break;
      const end = Math.min(selection.rangeEndMs, cursor + len);
      words.push(...tokenizeToWords(line.text, cursor - selection.rangeStartMs, end - selection.rangeStartMs));
      cursor = end + 200;
    }
    if (words.length > 0) return words;
  }

  const isId = language.toLowerCase().startsWith("id");
  const samplePhrases = isId
    ? [
        "Selamat datang di adegan ini, setiap detail punya makna.",
        "Kita lanjutkan alur cerita menuju momen paling menentukan.",
        "Semua referensi karakter dan latar tetap terjaga konsisten.",
        "Perhatikan ritme dialog dan transisi menuju adegan berikutnya.",
      ]
    : [
        "Welcome to this scene where every visual detail carries weight.",
        "Follow the story rhythm as we build toward the turning point.",
        "Every character and setting stays consistent across every cut.",
        "Listen closely as the dialogue leads into the next moment.",
      ];

  const words: CaptionWord[] = [];
  const totalMs = Math.max(1000, selection.durationMs);
  const segmentCount = Math.max(1, Math.min(samplePhrases.length, Math.ceil(totalMs / 3200)));
  const segLen = Math.floor(totalMs / segmentCount);

  for (let i = 0; i < segmentCount; i += 1) {
    const segStart = i * segLen;
    const segEnd = i === segmentCount - 1 ? totalMs : Math.max(segStart + 600, (i + 1) * segLen - 180);
    words.push(...tokenizeToWords(samplePhrases[i % samplePhrases.length], segStart, segEnd));
  }
  return words;
}

export const assetFields = {
  id: storedImages.id, ownerUserId: storedImages.ownerUserId, universeId: storedImages.universeId,
  assetType: storedImages.assetType, mime: storedImages.mime, width: storedImages.width,
  height: storedImages.height, durationMs: storedImages.durationMs, readyAt: storedImages.readyAt,
};
export async function hasAudio(asset: SourceAsset, folder: string) {
  if (asset.assetType === "audio") return true;
  if (asset.assetType !== "video") return false;
  const path = await mediaPath(asset, folder);
  const { stdout } = await execFile("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a",
    "-show_entries", "stream=index", "-of", "csv=p=0", path], { timeout: 10000, maxBuffer: 64000 });
  return Boolean(stdout.trim());
}

async function extractMixedAudioToMp3(selection: TargetAudioSelection, assetsById: Map<string, SourceAsset>) {
  const folder = await createScratchSubdir("kisalora-autocap-");
  const mp3Path = join(folder, "mix.mp3");
  try {
    const chunks: string[] = [];
    const tracks = new Map(selection.tracks.map((track) => [track.id, track]));
    for (let offset = 0; offset < selection.clips.length; offset += 16) {
      const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
      const filters = [`anullsrc=r=48000:cl=stereo,atrim=duration=${selection.durationMs / 1000}[base]`];
      const inputs = ["[base]"];
      let index = 0;
      for (const clip of selection.clips.slice(offset, offset + 16)) {
        const asset = assetsById.get(clip.assetId ?? "");
        const track = tracks.get(clip.trackId);
        if (!asset || !track || !await hasAudio(asset, folder)) continue;
        const path = await mediaPath(asset, folder);
        const startMs = Math.max(clip.startMs, selection.rangeStartMs);
        const endMs = Math.min(clip.startMs + clip.durationMs, selection.rangeEndMs);
        const durationMs = endMs - startMs;
        if (durationMs <= 0) continue;
        const offsetMs = startMs - clip.startMs;
        const sourceOffsetMs = clip.reversed ? clip.durationMs - offsetMs - durationMs : offsetMs;
        const sourceMs = clip.sourceMs + Math.round(sourceOffsetMs * clip.speed);
        const adjusted = { ...clip, sourceMs, startMs: startMs - selection.rangeStartMs, durationMs,
          fadeInMs: Math.min(durationMs, Math.max(0, clip.fadeInMs - offsetMs)),
          fadeOutMs: Math.min(durationMs, Math.max(0, clip.fadeOutMs - (clip.startMs + clip.durationMs - endMs))) };
        args.push("-protocol_whitelist", "file,pipe", "-threads", "1", "-ss", String(sourceMs / 1000),
          "-t", String(sourceSpanMs(adjusted) / 1000), "-i", path);
        filters.push(audioFilter(adjusted, track, index));
        inputs.push(`[sound${index++}]`);
      }
      if (!index) continue;
      filters.push(`${inputs.join("")}amix=inputs=${inputs.length}:duration=first:normalize=0,asetpts=PTS-STARTPTS[out]`);
      const output = join(folder, `chunk-${offset}.wav`);
      await execFile("ffmpeg", [...args, "-filter_complex", filters.join(";"), "-map", "[out]", "-ac", "1", "-ar", "16000", output],
        { timeout: 60000, maxBuffer: 512000 });
      chunks.push(output);
    }
    if (!chunks.length) throw new ApiError(422, "NO_AUDIO_TRACK", "errors.validation");
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      ...chunks.flatMap((path) => ["-protocol_whitelist", "file,pipe", "-i", path]), "-filter_complex", `amix=inputs=${chunks.length}:duration=first:normalize=0`,
      "-ac", "1", "-ar", "16000", "-b:a", "48k", mp3Path], { timeout: 60000, maxBuffer: 512000 });
    return { folder, mp3Path };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

export const captionTaskSchema = z.object({
  kind: z.literal("auto-caption"), input: autoCaptionInputSchema, revision: z.number().int(),
  composition: compositionSchema, endpoint: z.string(),
});

export async function executeCaptionTask(db: Database, quote: typeof generationQuotes.$inferSelect, providerRequest?: {
  requestId: string | null;
  endpoint: string | null;
  jobId?: string | null;
  estimatedCostMicroUsd?: number | null;
  onSubmitted: (requestId: string, endpoint: string) => Promise<void>;
}) {
  const task = captionTaskSchema.parse(quote.taskInput);
  const { input, composition } = task;
  const selection = selectTargetAudioClips(composition, input);
  const ids = [...new Set(selection.clips.flatMap((clip) => clip.assetId ? [clip.assetId] : []))];
  const assets = await db.select(assetFields).from(storedImages).where(and(inArray(storedImages.id, ids),
    eq(storedImages.ownerUserId, quote.ownerUserId), eq(storedImages.universeId, quote.universeId),
    isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt)));
  if (assets.length !== ids.length) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const provider = quote.providerMode === "elevenlabs" ? "elevenlabs" as const : "mock" as const;
  let words: CaptionWord[];
  if (provider === "elevenlabs") {
    const mixed = await extractMixedAudioToMp3(selection, new Map(assets.map((asset) => [asset.id, asset])));
    try {
      await providerRequest?.onSubmitted?.(`scribe:${quote.id}`, task.endpoint);
      const result = await transcribeElevenLabsScribe(db, {
        audioPath: mixed.mp3Path,
        mime: "audio/mpeg",
        language: input.language,
        logContext: {
          feature: "auto_caption",
          ownerUserId: quote.ownerUserId,
          jobId: providerRequest?.jobId ?? null,
          estimatedCostMicroUsd: providerRequest?.estimatedCostMicroUsd ?? null,
          processSource: "worker",
        },
      });
      words = result.words.length ? result.words : tokenizeToWords(result.text, 0, selection.durationMs);
    } finally { await rm(mixed.folder, { recursive: true, force: true }); }
  } else {
    const mockStartedAt = new Date();
    const dialogue = await db.select({ text: dialogueLines.text, startMs: dialogueLines.startMs, endMs: dialogueLines.endMs })
      .from(dialogueLines).where(eq(dialogueLines.storyId, quote.parameters.storyId!));
    words = buildMockTranscriptionWords(selection, input.language, dialogue);
    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "mock",
      category: "audio_tool",
      operation: "scribe_stt",
      feature: "auto_caption",
      modelCode: "audio-scribe",
      providerModelId: "scribe_v3",
      endpoint: task.endpoint,
      status: "SUCCESS",
      httpStatus: 200,
      startedAt: mockStartedAt,
      jobId: providerRequest?.jobId ?? null,
      ownerUserId: quote.ownerUserId,
      estimatedCostMicroUsd: 0,
      actualCostMicroUsd: 0,
      metadata: {
        authSource: "mock",
        outputKind: "transcript",
        wordCount: words.length,
        processSource: "worker",
      },
    });
  }
  const captions = buildCaptionClipsFromWords(words, { offsetMs: selection.rangeStartMs,
    maxWordsPerCue: input.maxWordsPerCue, stylePreset: input.stylePreset, maxEndMs: selection.rangeEndMs });
  if (!captions.length) throw new ApiError(422, "NO_TRANSCRIPTION", "errors.validation");
  return { kind: "auto-caption" as const, storyId: quote.parameters.storyId!, revision: task.revision, provider,
    mock: provider === "mock", modelCode: "audio-scribe" as const, creditsCharged: quote.credits,
    durationMs: selection.durationMs, range: { startMs: selection.rangeStartMs, endMs: selection.rangeEndMs },
    replaceExisting: input.replaceExisting, captions };
}
