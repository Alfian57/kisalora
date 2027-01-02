import "server-only";
import { z } from "zod";
import { and, count, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import sharp from "sharp";
import { getDatabase } from "@/db/client";
import {
  aiProviderSpendLedger,
  characterReferenceSlots,
  characterVersions,
  characters,
  locations,
  generationQuotes,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { cacheGetRaw, cacheSetRaw } from "@/lib/cache/cache-service";
import { hashCachePart } from "@/lib/cache/tags";
import { materializeAsset } from "@/modules/asset/storage";
import {
  analyzeVideoQualityDeep,
  sampleVideoQuality,
  type DeepVideoQualityReport,
  type VideoQualityIssue,
} from "./video-quality";
import { getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import {
  calculateLlmActualMicroUsd,
  commitProviderSpendById,
  llmBudgetQuote,
  releaseProviderSpendById,
  reserveProviderSpend,
} from "@/modules/generation/budget";
import { isLlmSupportedProvider } from "@/modules/generation/model-registry";
import { ModerationError } from "@/modules/generation/moderation";
import {
  DEFAULT_QA_VISION_LLM_PRIORITY,
  resolveAvailableModel,
  type ResolvedAvailableModel,
} from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import { extractJsonObject, generateLlmCompletion, getLlmProviderMode } from "@/modules/generation/providers/llm";
import type { LlmImageInput } from "@/modules/generation/providers/types";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { getUniverseRole, universeAccessCondition } from "@/modules/universe/service";

export type VisualConsistencyMetric = {
  referenceAssetId: string;
  referenceRole: "character" | "location";
  referenceLabel: string;
  paletteScore: number;
  lightingScore: number;
  aspectAligned: boolean;
};

export type SlopTierVerdict = {
  passed: boolean;
  issues: string[];
};

export type ThreeTierSlopAudit = {
  tier1Integrity: SlopTierVerdict;
  tier2Logic: SlopTierVerdict;
  tier3Cinema: SlopTierVerdict;
  priorityFixTier: 1 | 2 | 3 | null;
  fixFirstSummary: string;
};

export type VisualConsistencyReport = {
  shotId: string;
  shotAssetId: string;
  mode: "mock" | "sharp_heuristic" | "vision_llm";
  overallScore: number | null;
  paletteScore: number | null;
  lightingScore: number | null;
  identityEvaluated: boolean;
  comparisons: VisualConsistencyMetric[];
  recommendations: string[];
  videoQuality?: { status: "sampled" | "mock" | "unavailable"; issues: VideoQualityIssue[] };
  deepVideoQc?: DeepVideoQualityReport;
  slopAudit?: ThreeTierSlopAudit;
};

/**
 * Bottom-Up 3-Tier AI Slop QA Evaluator:
 * Tier 1 (Integrity: physics/morph/freeze/snap) -> Tier 2 (Logic: continuity/cast/props) -> Tier 3 (Cinema: lighting/palette/framing).
 * Enforces fixing the lowest failing tier FIRST before spending credits on aesthetics.
 */
export function evaluateThreeTierSlopAudit(input: {
  videoIssues?: VideoQualityIssue[];
  deepVideoQc?: DeepVideoQualityReport;
  continuityIssueMessages?: string[];
  paletteScore: number | null;
  lightingScore: number | null;
  aspectMisaligned?: boolean;
  overallIdentityScore?: number | null;
}): ThreeTierSlopAudit {
  const tier1Issues: string[] = [];
  for (const issue of input.videoIssues ?? []) {
    if (issue === "frozenEnding") tier1Issues.push("Frozen ending detected: motion stalled before clip end.");
    else if (issue === "endFrameSnap") tier1Issues.push("Abrupt end-frame snap/morph detected at clip boundary.");
  }
  if (input.deepVideoQc?.catchUpSpikes.length) {
    const spike = input.deepVideoQc.catchUpSpikes[0]!;
    tier1Issues.push(`Static-hold catch-up motion spike at ${spike.spikeAtSec}s (${spike.ratio}x jump).`);
  }
  if (typeof input.overallIdentityScore === "number" && input.overallIdentityScore < 55) {
    tier1Issues.push(`Severe visual/identity drift detected (${input.overallIdentityScore}/100).`);
  }

  const tier2Issues = [...(input.continuityIssueMessages ?? [])];

  const tier3Issues: string[] = [];
  if ((input.videoIssues ?? []).includes("lightingShift")) {
    tier3Issues.push("Unmotivated lighting shift inside clip.");
  }
  if (input.deepVideoQc?.backgroundFlicker) {
    tier3Issues.push(`Temporal background flicker detected (score ${input.deepVideoQc.flickerScore}/100); apply Deflicker in Sequencer.`);
  }
  if (input.deepVideoQc?.audioScan.clippingDetected) {
    tier3Issues.push(`Audio clipping detected (${input.deepVideoQc.audioScan.truePeakDbfs?.toFixed(1)} dBFS).`);
  }
  if (typeof input.lightingScore === "number" && input.lightingScore < 65) {
    tier3Issues.push(`Lighting/contrast mismatch against reference (${input.lightingScore}/100).`);
  }
  if (typeof input.paletteScore === "number" && input.paletteScore < 65) {
    tier3Issues.push(`Color palette drift against scene reference (${input.paletteScore}/100); run 0-cr Color Match.`);
  }
  if (input.aspectMisaligned) {
    tier3Issues.push("Aspect ratio framing mismatch against approved reference.");
  }

  const tier1Integrity: SlopTierVerdict = { passed: tier1Issues.length === 0, issues: tier1Issues };
  const tier2Logic: SlopTierVerdict = { passed: tier2Issues.length === 0, issues: tier2Issues };
  const tier3Cinema: SlopTierVerdict = { passed: tier3Issues.length === 0, issues: tier3Issues };

  const priorityFixTier: 1 | 2 | 3 | null = !tier1Integrity.passed
    ? 1
    : !tier2Logic.passed
      ? 2
      : !tier3Cinema.passed
        ? 3
        : null;

  const fixFirstSummary =
    priorityFixTier === 1
      ? `Fix Tier 1 (Integrity) first: ${tier1Issues[0]}`
      : priorityFixTier === 2
        ? `Fix Tier 2 (Story Logic) before aesthetics: ${tier2Issues[0]}`
        : priorityFixTier === 3
          ? `Tier 1 & 2 clean — refine Tier 3 (Cinema): ${tier3Issues[0]}`
          : "Passes 3-Tier QA (Integrity, Logic & Cinema aligned).";

  return {
    tier1Integrity,
    tier2Logic,
    tier3Cinema,
    priorityFixTier,
    fixFirstSummary,
  };
}

type ImageStats = {
  meanR: number;
  meanG: number;
  meanB: number;
  luminance: number;
  contrast: number;
  aspectRatio: number;
};

export async function extractImageVisualStats(buffer: Buffer): Promise<ImageStats> {
  const meta = await sharp(buffer).metadata();
  const width = meta.width ?? 1;
  const height = meta.height ?? 1;
  const { data } = await sharp(buffer)
    .resize(32, 32, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels = data.length / 3;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const lums: number[] = [];

  for (let i = 0; i < data.length; i += 3) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    sumR += r;
    sumG += g;
    sumB += b;
    lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }

  const meanLum = lums.reduce((s, v) => s + v, 0) / Math.max(1, lums.length);
  const variance = lums.reduce((s, v) => s + (v - meanLum) ** 2, 0) / Math.max(1, lums.length);

  return {
    meanR: sumR / Math.max(1, pixels),
    meanG: sumG / Math.max(1, pixels),
    meanB: sumB / Math.max(1, pixels),
    luminance: meanLum,
    contrast: Math.sqrt(variance),
    aspectRatio: width / Math.max(1, height),
  };
}

export function compareImageStats(shot: ImageStats, ref: ImageStats): {
  paletteScore: number;
  lightingScore: number;
  aspectAligned: boolean;
} {
  const colorDist = Math.sqrt(
    (shot.meanR - ref.meanR) ** 2
    + (shot.meanG - ref.meanG) ** 2
    + (shot.meanB - ref.meanB) ** 2,
  );
  // Max Euclidean distance in 0..255 RGB is ~441.67
  const paletteScore = Math.max(0, Math.min(100, Math.round(100 - (colorDist / 260) * 100)));

  const lumDelta = Math.abs(shot.luminance - ref.luminance);
  const contrastDelta = Math.abs(shot.contrast - ref.contrast);
  const lightingPenalty = (lumDelta / 160) * 65 + (contrastDelta / 100) * 35;
  const lightingScore = Math.max(0, Math.min(100, Math.round(100 - lightingPenalty)));

  const aspectAligned = Math.abs(shot.aspectRatio - ref.aspectRatio) <= 0.35;
  return { paletteScore, lightingScore, aspectAligned };
}

async function readAssetBuffer(ownerUserId: string, universeId: string, assetId: string): Promise<Buffer | null> {
  const key = userMediaObjectKey(ownerUserId, universeId, "image", assetId);
  const storage = getAssetStorage();
  if (!(await storage.exists(key))) return null;
  const stream = await storage.get(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

type CachedVisionEntry = {
  overallScore: number | null;
  paletteScore: number;
  lightingScore: number;
  recommendations: string[];
};
const VISION_CACHE_NS = "ai-vision";
const VISION_CACHE_TTL_SECONDS = 15 * 60;
const MAX_VISION_REFS = 3;

async function readCachedVisionResult(cacheKey: string): Promise<CachedVisionEntry | null> {
  const raw = await cacheGetRaw(VISION_CACHE_NS, hashCachePart(cacheKey));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedVisionEntry>;
    if (
      typeof parsed.paletteScore === "number"
      && typeof parsed.lightingScore === "number"
      && Array.isArray(parsed.recommendations)
    ) {
      return {
        overallScore: typeof parsed.overallScore === "number" ? parsed.overallScore : null,
        paletteScore: parsed.paletteScore,
        lightingScore: parsed.lightingScore,
        recommendations: parsed.recommendations.filter((r): r is string => typeof r === "string"),
      };
    }
  } catch {
    // Ignore malformed cached payload
  }
  return null;
}

async function writeCachedVisionResult(cacheKey: string, entry: CachedVisionEntry): Promise<void> {
  await cacheSetRaw(VISION_CACHE_NS, hashCachePart(cacheKey), JSON.stringify(entry), VISION_CACHE_TTL_SECONDS);
}

export async function analyzeShotVisualConsistency(
  actorId: string,
  shotId: string,
  options?: { providerProcessingAccepted?: boolean },
): Promise<VisualConsistencyReport> {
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

  const prod = row.shot.production;
  let shotAssetId = prod?.videoId ? row.shot.tailFrameAssetId ?? prod.pictureId : prod?.pictureId;
  let videoQuality: VisualConsistencyReport["videoQuality"];
  let deepVideoQc: DeepVideoQualityReport | undefined;
  let sampledFrame: Buffer | null = null;
  let sampledAspectRatio: number | null = null;
  if (prod.videoId) {
    const [video] = await db.select({ id: storedImages.id, durationMs: storedImages.durationMs, renderSource: storedImages.renderSource, width: storedImages.width, height: storedImages.height })
      .from(storedImages).where(and(eq(storedImages.id, prod.videoId), eq(storedImages.ownerUserId, row.ownerUserId),
        eq(storedImages.universeId, row.universeId), eq(storedImages.assetType, "video"),
        isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt)));
    videoQuality = { status: video?.renderSource === "mock" ? "mock" : "unavailable", issues: [] };
    if (video?.durationMs && video.durationMs <= 60000 && video.renderSource !== "mock") {
      try {
        const materialized = await materializeAsset(row.ownerUserId, row.universeId, "video", video.id);
        try {
          const sampled = await sampleVideoQuality(materialized.path, video.durationMs);
          sampledFrame = sampled.lastFrame;
          sampledAspectRatio = video.width && video.height ? video.width / video.height : null;
          deepVideoQc = await analyzeVideoQualityDeep(materialized.path, video.durationMs, sampled);
          videoQuality = { status: "sampled", issues: deepVideoQc.issues };
        } finally { await materialized.cleanup(); }
      } catch { /* keep explicit unavailable status; the still-image review remains available */ }
    }
  }
  const [shotAsset] = shotAssetId ? await db.select({ id: storedImages.id, parent: storedImages.parentAssetId }).from(storedImages)
    .where(and(eq(storedImages.id, shotAssetId), eq(storedImages.ownerUserId, row.ownerUserId), eq(storedImages.universeId, row.universeId),
      eq(storedImages.assetType, "image"), isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt))) : [];
  let shotBuf = shotAsset && (!prod.videoId || shotAssetId !== row.shot.tailFrameAssetId || shotAsset.parent === prod.videoId)
    ? await readAssetBuffer(row.ownerUserId, row.universeId, shotAsset.id) : null;
  if (!shotBuf && sampledFrame && prod.videoId) {
    shotBuf = sampledFrame;
    shotAssetId = prod.videoId;
  }
  if (!shotBuf || !shotAssetId) throw new ApiError(409, "NO_SHOT_IMAGE", "errors.validation");
  const shotStats = await extractImageVisualStats(shotBuf);
  if (shotBuf === sampledFrame && sampledAspectRatio) shotStats.aspectRatio = sampledAspectRatio;

  // Collect linked character & location reference images
  const refTargets: Array<{ assetId: string; role: "character" | "location"; label: string }> = [];
  const castIds = [...new Set([row.shot.characterVersionId, ...(row.shot.production.castVersionIds ?? [])].filter((id): id is string => Boolean(id)))];
  if (castIds.length) {
    const [cast, masterSheets] = await Promise.all([
      db.select({ versionId: characterVersions.id, imageId: characterVersions.imageId, label: characters.name })
        .from(characterVersions).innerJoin(characters, eq(characterVersions.characterId, characters.id))
        .where(and(inArray(characterVersions.id, castIds), eq(characters.universeId, row.universeId), isNotNull(characterVersions.approvedAt))),
      db.select({ versionId: characterReferenceSlots.versionId, assetId: characterReferenceSlots.assetId })
        .from(characterReferenceSlots)
        .where(and(inArray(characterReferenceSlots.versionId, castIds), eq(characterReferenceSlots.slot, "masterSheet"))),
    ]);
    const masterByVersion = new Map(masterSheets.map((m) => [m.versionId, m.assetId]));
    for (const character of cast) {
      const preferredId = masterByVersion.get(character.versionId) ?? character.imageId;
      if (preferredId && preferredId !== shotAssetId) {
        refTargets.push({ assetId: preferredId, role: "character", label: character.label });
      }
    }
  }
  if (row.scene.locationVersionId) {
    const [locVer] = await db
      .select({ imageId: locationVersions.imageId, description: locationVersions.description })
      .from(locationVersions).innerJoin(locations, eq(locationVersions.locationId, locations.id))
      .where(and(eq(locationVersions.id, row.scene.locationVersionId), eq(locations.universeId, row.universeId), isNotNull(locationVersions.approvedAt)))
      .limit(1);
    if (locVer?.imageId && locVer.imageId !== shotAssetId) {
      refTargets.push({ assetId: locVer.imageId, role: "location", label: "Location Reference" });
    }
  }

  const approved = refTargets.length ? await db.select({ id: storedImages.id }).from(storedImages)
    .where(and(inArray(storedImages.id, refTargets.map((target) => target.assetId)),
      eq(storedImages.universeId, row.universeId), isNotNull(storedImages.approvedAt),
      isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt))) : [];
  const approvedIds = new Set(approved.map(({ id }) => id));
  const comparisons: VisualConsistencyMetric[] = [];
  for (const target of refTargets) {
    if (!approvedIds.has(target.assetId)) continue;
    const refBuf = await readAssetBuffer(row.ownerUserId, row.universeId, target.assetId);
    if (!refBuf) continue;
    const refStats = await extractImageVisualStats(refBuf);
    const cmp = compareImageStats(shotStats, refStats);
    comparisons.push({
      referenceAssetId: target.assetId,
      referenceRole: target.role,
      referenceLabel: target.label,
      ...cmp,
    });
  }

  const paletteScore = comparisons.length
    ? Math.round(comparisons.reduce((sum, c) => sum + c.paletteScore, 0) / comparisons.length)
    : null;
  const lightingScore = comparisons.length
    ? Math.round(comparisons.reduce((sum, c) => sum + c.lightingScore, 0) / comparisons.length)
    : null;


  const recommendations: string[] = [];
  if (comparisons.length === 0) {
    recommendations.push("Attach an approved character or location reference image to benchmark visual drift.");
  }
  if (paletteScore !== null && paletteScore < 70) {
    recommendations.push("Color palette diverges noticeably from approved references; reinforce palette tags in your visual prompt.");
  }
  if (lightingScore !== null && lightingScore < 70) {
    recommendations.push("Lighting luminance/contrast shifted across shots; lock scene lighting and time-of-day cues.");
  }
  if (comparisons.some((c) => !c.aspectAligned)) {
    recommendations.push("Aspect ratio differs from reference framing; keep consistent framing ratio across shots.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Palette and lighting are aligned. Character identity still requires visual review.");
  }

  const llmMode = getLlmProviderMode();
  let mode: VisualConsistencyReport["mode"] = llmMode === "mock" ? "mock" : "sharp_heuristic";
  let finalOverall: number | null = null;
  let finalPalette = paletteScore;
  let finalLighting = lightingScore;
  let finalRecs = recommendations;

  // Only allow live paid Vision LLM (Vertex AI or Alibaba Qwen Vision fallback) when:
  // (1) explicit provider consent is provided,
  // (2) universe is not archived and actor is the owner (protecting owner's AI budget),
  // (3) the universe's effective plan includes advancedContinuity (Creator/Studio),
  // (4) monthlyLlmCalls quota has not been exhausted, and
  // (5) at least one vision-capable LLM provider (Vertex or Alibaba) is enabled.
  const canInvokeLiveVision = shotBuf !== sampledFrame
    && llmMode === "live"
    && !row.archivedAt
    && comparisons.length > 0
    && options?.providerProcessingAccepted === true;
  let allowLiveVision = false;
  let visionModel: ResolvedAvailableModel | null = null;
  let visionProviderMaxJobMicroUsd: number | null = null;
  let ownerPeriodStart: Date | null = null;
  let monthlyLlmLimit = 0;
  if (canInvokeLiveVision) {
    const [role, effective, resolvedVision] = await Promise.all([
      getUniverseRole(actorId, row.universeId),
      db.transaction((tx) => readEffectivePlan(tx, row.ownerUserId, new Date())),
      resolveAvailableModel(db, {
        kind: "llm",
        preferredCodes: DEFAULT_QA_VISION_LLM_PRIORITY,
        predicate: (m) => m.capabilities.supportsVision === true,
        ignoreGenerationOff: true,
      }),
    ]);
    if (resolvedVision && isLlmSupportedProvider(resolvedVision.provider)) {
      const visionProviderCfg = await getEffectiveProviderConfig(db, resolvedVision.provider);
      visionModel = resolvedVision;
      visionProviderMaxJobMicroUsd = visionProviderCfg.maxJobMicroUsd;
      ownerPeriodStart = effective.periodStart;
      monthlyLlmLimit = effective.limits.monthlyLlmCalls;
      allowLiveVision =
        visionProviderCfg.enabled
        && role === "owner"
        && Boolean(effective.limits.advancedContinuity);
    }
  }
  if (allowLiveVision && visionModel && isLlmSupportedProvider(visionModel.provider)) {
    const selectedVisionRefs = comparisons.slice(0, MAX_VISION_REFS);
    const cacheKey = `${shotAssetId}:${selectedVisionRefs.map((c) => c.referenceAssetId).sort().join(",")}`;
    const cached = await readCachedVisionResult(cacheKey);
    if (cached) {
      finalOverall = cached.overallScore;
      finalPalette = cached.paletteScore;
      finalLighting = cached.lightingScore;
      finalRecs = cached.recommendations;
      mode = "vision_llm";
    } else {
      let spendId: string | null = null;
      let estimatedCost = 0;
      let actualMicroUsd: number | undefined;
      let succeeded = false;
      try {
        const envOverride = Number(process.env.AI_VISION_COST_MICRO_USD);
        const unitMicroUsd =
          Number.isFinite(envOverride) && envOverride > 0
            ? envOverride
            : (visionModel.estimatedCostMicroUsd || 6500);
        const cost = llmBudgetQuote(unitMicroUsd, 1, visionModel.provider, visionProviderMaxJobMicroUsd);
        estimatedCost = cost;
        const reserved = await db.transaction(async (tx) => {
          await lockVerifiedOwner(tx, row.ownerUserId);
          const now = new Date();
          const periodStart = resolveCurrentMonthlyWindow(ownerPeriodStart ?? now, now).start;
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
                  inArray(aiProviderSpendLedger.feature, ["expand_prompt", "sketch_to_shots", "visual_consistency"]),
                  inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
                  gte(aiProviderSpendLedger.createdAt, periodStart),
                ),
              ),
          ]);
          if (Number(quoteLlm) + Number(directLlm) >= monthlyLlmLimit) {
            throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
          }
          const spend = await reserveProviderSpend(tx, {
            provider: visionModel.provider,
            jobId: null,
            ownerUserId: row.ownerUserId,
            feature: "visual_consistency",
            modelCode: visionModel.code,
            modelVersion: visionModel.version,
            estimatedMicroUsd: cost,
            now,
          });
          return { spendId: spend.spendId };
        });
        spendId = reserved.spendId;

        const encodeImage = async (buffer: Buffer): Promise<LlmImageInput> => ({
          mimeType: "image/jpeg",
          base64Data: (
            await sharp(buffer).resize(384, 384, { fit: "inside" }).jpeg({ quality: 75 }).toBuffer()
          ).toString("base64"),
        });

        const images: LlmImageInput[] = [await encodeImage(shotBuf)];
        const refDescriptions: string[] = [];
        for (const comparison of selectedVisionRefs) {
          const buffer = await readAssetBuffer(row.ownerUserId, row.universeId, comparison.referenceAssetId);
          if (buffer) {
            images.push(await encodeImage(buffer));
            refDescriptions.push(`Image #${images.length}: ${comparison.referenceRole} (${comparison.referenceLabel})`);
          }
        }

        const promptText = [
          "Image #1 is the generated shot. Compare it against each labeled approved reference image:",
          refDescriptions.join("; "),
          "Evaluate character identity, wardrobe, relevant props, location, palette, and lighting. Report uncertain identity instead of guessing.",
          'Return ONLY JSON matching: {"overallScore": number(0-100), "paletteScore": number(0-100), "lightingScore": number(0-100), "identityEvaluated": boolean, "recommendations": string[] (max 5)}.',
        ].join(" ");

        const completion = await generateLlmCompletion(
          {
            db,
            modelCode: visionModel.code,
            provider: visionModel.provider,
            endpoint: visionModel.endpoint,
            jsonMode: true,
            maxOutputTokens: 350,
            temperature: 0.1,
            messages: [{ role: "user", content: promptText, images }],
          },
          () => "{}",
        );

        const parsed = z.object({
          overallScore: z.number().min(0).max(100),
          paletteScore: z.number().min(0).max(100),
          lightingScore: z.number().min(0).max(100),
          identityEvaluated: z.boolean(),
          recommendations: z.array(z.string().max(500)).max(5),
        }).parse(extractJsonObject(completion.text));

        finalOverall = parsed.identityEvaluated ? Math.round(parsed.overallScore) : null;
        finalPalette = Math.round(parsed.paletteScore);
        finalLighting = Math.round(parsed.lightingScore);
        finalRecs = parsed.recommendations;
        mode = "vision_llm";
        succeeded = true;
        actualMicroUsd = calculateLlmActualMicroUsd(visionModel.code, completion.usage);

        if (spendId) {
          await commitProviderSpendById(db, spendId, {
            actualMicroUsd,
            inputTokens: completion.usage?.inputTokens,
            outputTokens: completion.usage?.outputTokens,
          });
        }

        await writeCachedVisionResult(cacheKey, {
          overallScore: finalOverall,
          paletteScore: finalPalette,
          lightingScore: finalLighting,
          recommendations: finalRecs,
        });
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
        finalRecs = [...recommendations, "Vision review unavailable; review character identity manually."];
      }
    }
  }

  const slopAudit = evaluateThreeTierSlopAudit({
    videoIssues: videoQuality?.issues ?? [],
    deepVideoQc,
    continuityIssueMessages: comparisons.length === 0
      ? ["No linked approved character or location reference on this shot."]
      : [],
    paletteScore: finalPalette,
    lightingScore: finalLighting,
    aspectMisaligned: comparisons.some((c) => !c.aspectAligned),
    overallIdentityScore: finalOverall,
  });

  return {
    shotId,
    shotAssetId,
    mode,
    overallScore: finalOverall,
    paletteScore: finalPalette,
    lightingScore: finalLighting,
    comparisons,
    recommendations: finalRecs,
    videoQuality,
    deepVideoQc,
    slopAudit,
    identityEvaluated: mode === "vision_llm" && finalOverall !== null,
  };
}
