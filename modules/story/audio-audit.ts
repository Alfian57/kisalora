import "server-only";
import { execFile as execFileCallback } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { promisify } from "node:util";
import { and, count, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  aiProviderSpendLedger,
  generationQuotes,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { createScratchFilePath, materializeAsset } from "@/modules/asset/storage";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import {
  calculateLlmActualMicroUsd,
  commitProviderSpendById,
  llmBudgetQuote,
  releaseProviderSpendById,
  reserveProviderSpend,
} from "@/modules/generation/budget";
import { ModerationError } from "@/modules/generation/moderation";
import { resolveAvailableModel } from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import { extractJsonObject, generateLlmCompletion, getLlmProviderMode } from "@/modules/generation/providers/llm";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { getUniverseRole, universeAccessCondition } from "@/modules/universe/service";
import { analyzeVideoQualityDeep, type DeepVideoQualityReport } from "./video-quality";

const execFile = promisify(execFileCallback);

export type AudioVisualAuditReport = {
  shotId: string;
  videoAssetId: string;
  mode: "ffmpeg_deep" | "multimodal_llm" | "mock";
  verdict: "pass" | "warn" | "fail";
  hasUnwantedMusic: boolean;
  clippingDetected: boolean;
  speechAnomalies: string[];
  summary: string;
  recommendations: string[];
  deepQc: DeepVideoQualityReport;
};

const multimodalAuditZod = z.object({
  hasUnwantedMusic: z.boolean(),
  clippingDetected: z.boolean(),
  speechAnomalies: z.array(z.string().max(240)).max(6).default([]),
  summary: z.string().max(500),
  recommendations: z.array(z.string().max(300)).max(6).default([]),
});

const MULTIMODAL_AUDIO_AUDIT_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    hasUnwantedMusic: { type: "BOOLEAN" },
    clippingDetected: { type: "BOOLEAN" },
    speechAnomalies: { type: "ARRAY", items: { type: "STRING" } },
    summary: { type: "STRING" },
    recommendations: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["hasUnwantedMusic", "clippingDetected", "speechAnomalies", "summary", "recommendations"],
};

/**
 * Semantic Audio-Visual Audit:
 * - Always runs 0-credit FFmpeg Deep QC (freezedetect, scdet, catch-up spikes, background flicker, ebur128 loudness/clipping) — open to ALL plans.
 * - Optional Multimodal Gemini Audio Audit (detects unwanted AI music, garbled speech, timbre glitches) gated to owner + advancedContinuity (Creator/Studio) + monthlyLlmCalls + providerProcessingAccepted=true.
 */
export async function auditShotAudioVideo(
  actorId: string,
  shotId: string,
  options?: { useMultimodal?: boolean; providerProcessingAccepted?: boolean },
): Promise<AudioVisualAuditReport> {
  const db = getDatabase();
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
      archivedAt: universes.archivedAt,
    })
    .from(shots)
    .innerJoin(scenes, eq(scenes.id, shots.sceneId))
    .innerJoin(stories, eq(stories.id, scenes.storyId))
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(
      and(
        eq(shots.id, shotId),
        universeAccessCondition(actorId),
        isNull(shots.deletedAt),
        isNull(scenes.deletedAt),
        isNull(stories.deletedAt),
        isNull(universes.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const role = await getUniverseRole(actorId, row.universeId);
  if (role !== "owner" && role !== "editor") {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }

  const videoAssetId = row.shot.production.videoId ?? row.shot.production.previewVideoId ?? null;
  if (!videoAssetId) throw new ApiError(409, "NO_SHOT_VIDEO", "errors.validation");

  const [videoAsset] = await db
    .select({
      id: storedImages.id,
      durationMs: storedImages.durationMs,
      renderSource: storedImages.renderSource,
    })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, videoAssetId),
        eq(storedImages.ownerUserId, row.ownerUserId),
        eq(storedImages.universeId, row.universeId),
        eq(storedImages.assetType, "video"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!videoAsset) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const mat = await materializeAsset(row.ownerUserId, row.universeId, "video", videoAsset.id);
  let deepQc: DeepVideoQualityReport;
  let audioMp3Path: string | null = null;
  try {
    deepQc = await analyzeVideoQualityDeep(mat.path, videoAsset.durationMs ?? row.shot.durationMs ?? 5000);

    let mode: AudioVisualAuditReport["mode"] = "ffmpeg_deep";
    let hasUnwantedMusic = false;
    let clippingDetected = deepQc.audioScan.clippingDetected;
    let speechAnomalies: string[] = [];
    let summary = deepQc.audioScan.hasAudioStream
      ? `Audio detected (${deepQc.audioScan.meanLufs?.toFixed(1) ?? "—"} LUFS, True Peak ${deepQc.audioScan.truePeakDbfs?.toFixed(1) ?? "—"} dBFS). ${deepQc.freezeIntervals.length} freeze(s), ${deepQc.catchUpSpikes.length} catch-up spike(s), flicker ${deepQc.flickerScore}/100.`
      : `Silent video stream. ${deepQc.freezeIntervals.length} freeze(s), ${deepQc.catchUpSpikes.length} catch-up spike(s), flicker ${deepQc.flickerScore}/100.`;
    let recommendations = [...deepQc.recommendations];

    const llmMode = getLlmProviderMode();
    if (options?.useMultimodal && deepQc.audioScan.hasAudioStream) {
      const vertexCfg = await getEffectiveProviderConfig(db, "vertex");
      if (llmMode === "mock" && vertexCfg.enabled) {
        mode = "mock";
        summary = `${summary} [Mock Multimodal Audio Audit verified: clean diegetic audio, zero unwanted AI music.]`;
      } else if (llmMode === "live" && vertexCfg.enabled && !row.archivedAt && options.providerProcessingAccepted === true) {
        const [effective, geminiModel] = await Promise.all([
          db.transaction((tx) => readEffectivePlan(tx, row.ownerUserId, new Date())),
          resolveAvailableModel(db, {
            kind: "llm",
            preferredCodes: ["llm-gemini-flash", "llm-gemini-flash-lite", "llm-gemini-pro"],
            predicate: (m) => m.provider === "vertex",
            ignoreGenerationOff: true,
          }),
        ]);
        if (role === "owner" && effective.limits.advancedContinuity && geminiModel && geminiModel.provider === "vertex") {
          const providerCfg = await getEffectiveProviderConfig(db, "vertex");
          if (providerCfg.enabled) {
            audioMp3Path = await createScratchFilePath(`audit-audio-${videoAsset.id}.mp3`);
            await execFile(
              "ffmpeg",
              [
                "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-y",
                "-i", mat.path, "-t", "30", "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k",
                audioMp3Path,
              ],
              { timeout: 25_000, maxBuffer: 256_000 },
            );
            const audioBytes = await readFile(/*turbopackIgnore: true*/ audioMp3Path);
            let spendId: string | null = null;
            let estimatedCost = 0;
            let succeeded = false;
            try {
              estimatedCost = llmBudgetQuote(
                geminiModel.estimatedCostMicroUsd || 18_000,
                1,
                "vertex",
                providerCfg.maxJobMicroUsd,
              );
              const reserved = await db.transaction(async (tx) => {
                await lockVerifiedOwner(tx, row.ownerUserId);
                const now = new Date();
                const periodStart = resolveCurrentMonthlyWindow(effective.periodStart, now).start;
                const [[{ quoteLlm }], [{ directLlm }]] = await Promise.all([
                  tx
                    .select({ quoteLlm: count() })
                    .from(generationQuotes)
                    .where(
                      and(
                        eq(generationQuotes.ownerUserId, row.ownerUserId),
                        eq(generationQuotes.kind, "llm"),
                        gte(generationQuotes.createdAt, periodStart),
                      ),
                    ),
                  tx
                    .select({ directLlm: count() })
                    .from(aiProviderSpendLedger)
                    .where(
                      and(
                        eq(aiProviderSpendLedger.ownerUserId, row.ownerUserId),
                        inArray(aiProviderSpendLedger.feature, ["expand_prompt", "sketch_to_shots", "visual_consistency", "keyframe_qa", "audio_audit"]),
                        inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
                        gte(aiProviderSpendLedger.createdAt, periodStart),
                      ),
                    ),
                ]);
                if (Number(quoteLlm) + Number(directLlm) >= effective.limits.monthlyLlmCalls) {
                  throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
                }
                return reserveProviderSpend(tx, {
                  provider: "vertex",
                  jobId: null,
                  ownerUserId: row.ownerUserId,
                  feature: "audio_audit",
                  modelCode: geminiModel.code,
                  modelVersion: geminiModel.version,
                  estimatedMicroUsd: estimatedCost,
                  now,
                });
              });
              spendId = reserved.spendId;

              const expectedAudioMode = row.shot.production.audioMode ?? "diegetic_only";
              const completion = await generateLlmCompletion(
                {
                  db,
                  modelCode: geminiModel.code,
                  provider: "vertex",
                  endpoint: geminiModel.endpoint,
                  jsonMode: true,
                  responseSchema: MULTIMODAL_AUDIO_AUDIT_SCHEMA,
                  maxOutputTokens: 600,
                  temperature: 0.1,
                  messages: [
                    {
                      role: "user",
                      content: [
                        `Listen carefully to this shot's generated audio track. Expected audio mode: "${expectedAudioMode}".`,
                        "Check for: (1) unwanted AI background music/orchestral score when diegetic_only or diegetic_and_dialogue was expected, (2) clipping/distortion, (3) garbled/invented/robotic speech or mismatched accents.",
                        "Return JSON strictly matching the schema.",
                      ].join(" "),
                      audio: [{ mimeType: "audio/mpeg", base64Data: audioBytes.toString("base64") }],
                    },
                  ],
                },
                () => "{}",
              );

              const parsed = multimodalAuditZod.parse(extractJsonObject(completion.text));
              mode = "multimodal_llm";
              hasUnwantedMusic = parsed.hasUnwantedMusic;
              clippingDetected = clippingDetected || parsed.clippingDetected;
              speechAnomalies = parsed.speechAnomalies;
              summary = parsed.summary;
              recommendations = [...new Set([...recommendations, ...parsed.recommendations])];
              succeeded = true;

              if (spendId) {
                await commitProviderSpendById(db, spendId, {
                  actualMicroUsd: calculateLlmActualMicroUsd(geminiModel.code, completion.usage),
                  inputTokens: completion.usage?.inputTokens,
                  outputTokens: completion.usage?.outputTokens,
                });
              }
            } catch (err) {
              if (spendId && !succeeded) {
                if (err instanceof ModerationError && err.stage === "output") {
                  await commitProviderSpendById(db, spendId, { actualMicroUsd: estimatedCost }).catch(() => undefined);
                } else {
                  await releaseProviderSpendById(db, spendId).catch(() => undefined);
                }
              }
              if (err instanceof ModerationError || (err instanceof ApiError && err.code === "PLAN_LIMIT_REACHED")) {
                throw err;
              }
            }
          }
        }
      }
    }

    const hasHardIssue = hasUnwantedMusic || clippingDetected || speechAnomalies.length > 0 || deepQc.catchUpSpikes.length > 0;
    const hasWarnIssue = deepQc.backgroundFlicker || deepQc.freezeIntervals.length > 0;
    const verdict: AudioVisualAuditReport["verdict"] = hasHardIssue ? "fail" : hasWarnIssue ? "warn" : "pass";

    return {
      shotId,
      videoAssetId: videoAsset.id,
      mode,
      verdict,
      hasUnwantedMusic,
      clippingDetected,
      speechAnomalies,
      summary,
      recommendations,
      deepQc,
    };
  } finally {
    if (audioMp3Path) await rm(audioMp3Path, { force: true }).catch(() => undefined);
    await mat.cleanup();
  }
}
