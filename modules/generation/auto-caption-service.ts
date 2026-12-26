import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  billingReviews,
  dialogueLines,
  generationJobs,
  generationModelCatalog,
  generationQuotes,
  stories,
  storedImages,
  storyTimelines,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import {
  expireAndReadCredit,
  lockVerifiedOwner,
  readWelcomeCreditsAmount,
  reserveCredits,
  settleCredits,
  welcomeCredit,
} from "@/modules/credit/ledger";
import { isModelAllowedForPlan } from "@/modules/plans/catalog";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { mediaPath, type SourceAsset } from "@/modules/render/sources";
import {
  AUTO_CAPTION_MAX_DURATION_MS,
  buildCaptionClipsFromWords,
  calculateAutoCaptionCredits,
  type CaptionWord,
} from "@/modules/timeline/auto-caption";
import {
  compositionSchema,
  sourceSpanMs,
  type Clip,
  type Composition,
} from "@/modules/timeline/composition";
import { textPresets } from "@/modules/timeline/text";
import { budgetQuote, reserveProviderBudget } from "./budget";
import { getModelRegistryEntry } from "./model-registry";
import { transcribeFalWhisper } from "./providers/fal";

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
});

export type AutoCaptionInput = z.infer<typeof autoCaptionInputSchema>;

type TargetAudioSelection = {
  clips: Clip[];
  rangeStartMs: number;
  rangeEndMs: number;
  durationMs: number;
};

function selectTargetAudioClips(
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
    return { clips: [], rangeStartMs: 0, rangeEndMs: 0, durationMs: 0 };
  }

  const minStart = Math.min(...audibleClips.map((c) => c.startMs));
  const maxEnd = Math.max(...audibleClips.map((c) => c.startMs + c.durationMs));
  const rangeStartMs = input.scope === "range" && input.range ? input.range.startMs : minStart;
  const rangeEndMs = input.scope === "range" && input.range ? input.range.endMs : maxEnd;
  const durationMs = Math.max(0, rangeEndMs - rangeStartMs);

  return { clips: audibleClips, rangeStartMs, rangeEndMs, durationMs };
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

async function extractMixedAudioToMp3(
  selection: TargetAudioSelection,
  assetsById: Map<string, SourceAsset>,
): Promise<{ folder: string; mp3Path: string }> {
  const folder = await mkdtemp(join(tmpdir(), "kisalora-autocap-"));
  const mp3Path = join(folder, "mix.mp3");
  try {
    const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
    const filters: string[] = [
      `anullsrc=r=16000:cl=mono,atrim=duration=${(selection.durationMs / 1000).toFixed(4)}[base]`,
    ];
    const mixInputs = ["[base]"];
    let inputIdx = 0;

    for (const clip of selection.clips) {
      if (!clip.assetId) continue;
      const asset = assetsById.get(clip.assetId);
      if (!asset) continue;
      const path = await mediaPath(asset, folder);
      const clipStart = Math.max(selection.rangeStartMs, clip.startMs);
      const clipEnd = Math.min(selection.rangeEndMs, clip.startMs + clip.durationMs);
      if (clipEnd <= clipStart) continue;

      const offsetInClip = clipStart - clip.startMs;
      const srcStartMs = clip.sourceMs + Math.round(offsetInClip * clip.speed);
      const durMs = clipEnd - clipStart;
      const srcDurMs = Math.max(100, sourceSpanMs({ durationMs: durMs, speed: clip.speed }));
      const delayMs = clipStart - selection.rangeStartMs;

      args.push(
        "-protocol_whitelist", "file,pipe",
        "-threads", "1",
        "-ss", (srcStartMs / 1000).toFixed(4),
        "-t", (srcDurMs / 1000).toFixed(4),
        "-i", path,
      );
      filters.push(
        `[${inputIdx}:a:0]aresample=16000,aformat=channel_layouts=mono,atrim=duration=${(durMs / 1000).toFixed(4)},asetpts=PTS-STARTPTS,adelay=${delayMs}:all=1[a${inputIdx}]`,
      );
      mixInputs.push(`[a${inputIdx}]`);
      inputIdx += 1;
      if (inputIdx >= 16) break;
    }

    if (inputIdx === 0) {
      throw new ApiError(422, "NO_AUDIO_TRACK", "errors.validation");
    }

    filters.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:normalize=0[out]`,
    );
    args.push(
      "-filter_complex", filters.join(";"),
      "-map", "[out]",
      "-ac", "1",
      "-ar", "16000",
      "-b:a", "48k",
      "-t", (selection.durationMs / 1000).toFixed(4),
      mp3Path,
    );

    await execFile("ffmpeg", args, { timeout: 60_000, maxBuffer: 512_000 });
    return { folder, mp3Path };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

export async function quoteAutoCaption(
  ownerId: string,
  storyId: string,
  input: AutoCaptionInput,
) {
  const db = getDatabase();
  const [storyRow] = await db
    .select({
      storyId: stories.id,
      universeId: universes.id,
      ownerUserId: universes.ownerUserId,
      archivedAt: universes.archivedAt,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);

  if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (storyRow.ownerUserId !== ownerId || storyRow.archivedAt) {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }

  const [timelineRow] = await db
    .select({ composition: storyTimelines.composition })
    .from(storyTimelines)
    .where(eq(storyTimelines.storyId, storyId))
    .limit(1);

  const parsedComp = timelineRow ? compositionSchema.safeParse(timelineRow.composition) : null;
  const selection = parsedComp?.success
    ? selectTargetAudioClips(parsedComp.data, input)
    : { clips: [], rangeStartMs: 0, rangeEndMs: 0, durationMs: 0 };

  const registry = getModelRegistryEntry("audio-whisper");
  const provider = getGenerationProviderMode() === "fal" ? "fal" as const : "mock" as const;

  const { planCode, allowedByPlan, available, unitCredits } = await db.transaction(async (tx) => {
    const now = new Date();
    const { code, limits } = await readEffectivePlan(tx, ownerId, now, storyRow.universeId);
    const [catalogModel] = await tx
      .select({ credits: generationModelCatalog.credits })
      .from(generationModelCatalog)
      .where(and(eq(generationModelCatalog.code, "audio-whisper"), eq(generationModelCatalog.active, true)))
      .limit(1);
    const balance = await expireAndReadCredit(tx, ownerId, now);
    const paidAvailable = balance.grants
      .filter((grant) => grant.source !== "WELCOME")
      .reduce((total, grant) => total + grant.available, 0);
    return {
      planCode: code,
      allowedByPlan: Boolean(limits.aiAutoCaption && isModelAllowedForPlan(limits, "audio-whisper")),
      available: paidAvailable,
      unitCredits: catalogModel?.credits ?? registry?.credits ?? 5,
    };
  });

  const credits = selection.durationMs > 0
    ? Math.max(unitCredits, Math.ceil(selection.durationMs / 60_000) * unitCredits)
    : unitCredits;

  let reason: "ok" | "plan_locked" | "no_audio" | "duration_exceeded" | "insufficient_credits" = "ok";
  if (!allowedByPlan) reason = "plan_locked";
  else if (selection.clips.length === 0 || selection.durationMs <= 0) reason = "no_audio";
  else if (selection.durationMs > AUTO_CAPTION_MAX_DURATION_MS) reason = "duration_exceeded";
  else if (available < credits) reason = "insufficient_credits";

  return {
    allowed: reason === "ok",
    reason,
    planCode,
    modelCode: "audio-whisper" as const,
    modelDisplayName: registry?.displayName ?? "Whisper Large v3 (AI Auto Caption)",
    provider,
    mock: provider === "mock",
    credits,
    available,
    remaining: Math.max(0, available - credits),
    durationMs: selection.durationMs,
    clipCount: selection.clips.length,
    range: selection.durationMs > 0
      ? { startMs: selection.rangeStartMs, endMs: selection.rangeEndMs }
      : null,
  };
}

export async function generateAutoCaptions(
  ownerId: string,
  storyId: string,
  input: AutoCaptionInput,
) {
  if (!generationAvailable()) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }

  const db = getDatabase();
  const providerMode = getGenerationProviderMode() === "fal" ? "fal" as const : "mock" as const;
  const registry = getModelRegistryEntry("audio-whisper");
  const now = new Date();

  const reserved = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);

    const [review] = await tx
      .select({ id: billingReviews.id })
      .from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt)))
      .limit(1);
    if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");

    const [storyRow] = await tx
      .select({
        storyId: stories.id,
        universeId: universes.id,
        ownerUserId: universes.ownerUserId,
        archivedAt: universes.archivedAt,
      })
      .from(stories)
      .innerJoin(universes, eq(universes.id, stories.universeId))
      .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
      .limit(1);
    if (!storyRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (storyRow.ownerUserId !== ownerId || storyRow.archivedAt) {
      throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
    }

    const { limits } = await readEffectivePlan(tx, ownerId, now, storyRow.universeId);
    await enforceAccountCapacity(tx, ownerId, limits);

    // STRICT PAID-ONLY SERVER GATE: Explorer / free plans are unconditionally blocked!
    if (!limits.aiAutoCaption || !isModelAllowedForPlan(limits, "audio-whisper")) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    const [catalogModel] = await tx
      .select()
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.code, "audio-whisper"),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .limit(1);
    if (!catalogModel) {
      throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    }

    const [timelineRow] = await tx
      .select({ composition: storyTimelines.composition })
      .from(storyTimelines)
      .where(eq(storyTimelines.storyId, storyId))
      .limit(1);
    if (!timelineRow) throw new ApiError(422, "NO_AUDIO_TRACK", "errors.validation");

    const parsedComp = compositionSchema.safeParse(timelineRow.composition);
    if (!parsedComp.success) throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");

    const selection = selectTargetAudioClips(parsedComp.data, input);
    if (!selection.clips.length || selection.durationMs <= 0) {
      throw new ApiError(422, "NO_AUDIO_TRACK", "errors.validation");
    }
    if (selection.durationMs > AUTO_CAPTION_MAX_DURATION_MS) {
      throw new ApiError(422, "DURATION_LIMIT_EXCEEDED", "errors.validation");
    }

    // Verify ownership of every audio/video asset referenced by selected clips
    const assetIds = [...new Set(selection.clips.map((c) => c.assetId).filter((id): id is string => Boolean(id)))];
    const assetRows = await tx
      .select({
        id: storedImages.id,
        ownerUserId: storedImages.ownerUserId,
        universeId: storedImages.universeId,
        assetType: storedImages.assetType,
        mime: storedImages.mime,
        width: storedImages.width,
        height: storedImages.height,
        durationMs: storedImages.durationMs,
        readyAt: storedImages.readyAt,
      })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, assetIds),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.universeId, storyRow.universeId),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      );
    if (assetRows.length !== assetIds.length) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }

    const credits = Math.max(
      catalogModel.credits,
      calculateAutoCaptionCredits(selection.durationMs),
    );

    let providerBudget: number | null = null;
    if (providerMode === "fal") {
      providerBudget = budgetQuote("audio-whisper", credits, catalogModel.credits);
      await reserveProviderBudget(tx, providerBudget, now);
    }

    await welcomeCredit(tx, ownerId, await readWelcomeCreditsAmount(tx));
    await expireAndReadCredit(tx, ownerId, now);

    const [quote] = await tx
      .insert(generationQuotes)
      .values({
        ownerUserId: ownerId,
        universeId: storyRow.universeId,
        modelCode: "audio-whisper",
        modelVersion: catalogModel.version,
        kind: "audio",
        providerMode,
        parameters: {
          feature: "auto-caption",
          storyId,
          scope: input.scope,
          language: input.language,
          durationMs: selection.durationMs,
        },
        prompt: `AI Auto Caption (${input.scope}, ${input.language}, ${selection.durationMs}ms)`,
        compiledPrompt: "",
        negativePrompt: "",
        contextSources: [],
        referenceIds: [],
        credits,
        estimatedStorageBytes: 1024,
        expiresAt: new Date(now.getTime() + 300_000),
        createdAt: now,
      })
      .returning({ id: generationQuotes.id });

    const [job] = await tx
      .insert(generationJobs)
      .values({
        ownerUserId: ownerId,
        universeId: storyRow.universeId,
        quoteId: quote.id,
        idempotencyKey: `auto-caption:${quote.id}`,
        status: "PROCESSING",
        providerBudget,
        leaseUntil: new Date(now.getTime() + 180_000),
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: generationJobs.id });

    // Exclude free welcome credits (`excludeWelcome = true`) for paid-only AI Auto Caption
    await reserveCredits(tx, ownerId, job.id, credits, now, false, true);

    const storyDialogue = await tx
      .select({
        text: dialogueLines.text,
        startMs: dialogueLines.startMs,
        endMs: dialogueLines.endMs,
      })
      .from(dialogueLines)
      .where(eq(dialogueLines.storyId, storyId));

    return {
      jobId: job.id,
      credits,
      endpoint: catalogModel.endpoint || registry?.endpoint || "fal-ai/whisper",
      selection,
      assets: assetRows,
      storyDialogue,
    };
  });

  try {
    let words: CaptionWord[];
    if (providerMode === "fal") {
      const assetsById = new Map<string, SourceAsset>(
        reserved.assets.map((row) => [
          row.id,
          {
            id: row.id,
            ownerUserId: row.ownerUserId,
            universeId: row.universeId,
            assetType: row.assetType,
            mime: row.mime,
            width: row.width,
            height: row.height,
            durationMs: row.durationMs,
            readyAt: row.readyAt,
          },
        ]),
      );
      const { folder, mp3Path } = await extractMixedAudioToMp3(reserved.selection, assetsById);
      try {
        const result = await transcribeFalWhisper({
          audioPath: mp3Path,
          mime: "audio/mpeg",
          language: input.language,
          endpointOverride: reserved.endpoint,
        });
        words = result.words.length > 0
          ? result.words
          : tokenizeToWords(result.text, 0, reserved.selection.durationMs);
      } finally {
        await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
    } else {
      words = buildMockTranscriptionWords(reserved.selection, input.language, reserved.storyDialogue);
    }

    const captions = buildCaptionClipsFromWords(words, {
      offsetMs: reserved.selection.rangeStartMs,
      maxWordsPerCue: input.maxWordsPerCue,
      stylePreset: input.stylePreset,
      maxEndMs: reserved.selection.rangeEndMs,
    });

    await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      await settleCredits(tx, ownerId, reserved.jobId, "COMMIT", new Date());
      await tx
        .update(generationJobs)
        .set({ status: "COMPLETED", leaseUntil: null, updatedAt: new Date() })
        .where(eq(generationJobs.id, reserved.jobId));
    });

    return {
      provider: providerMode,
      mock: providerMode === "mock",
      modelCode: "audio-whisper" as const,
      modelDisplayName: registry?.displayName ?? "Whisper Large v3 (AI Auto Caption)",
      creditsCharged: reserved.credits,
      durationMs: reserved.selection.durationMs,
      range: {
        startMs: reserved.selection.rangeStartMs,
        endMs: reserved.selection.rangeEndMs,
      },
      captions,
    };
  } catch (error) {
    await db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      await settleCredits(tx, ownerId, reserved.jobId, "RELEASE", new Date());
      await tx
        .update(generationJobs)
        .set({
          status: "FAILED",
          errorCode: "AUTO_CAPTION_FAILED",
          leaseUntil: null,
          updatedAt: new Date(),
        })
        .where(and(eq(generationJobs.id, reserved.jobId), eq(generationJobs.status, "PROCESSING")));
    });
    throw error;
  }
}
