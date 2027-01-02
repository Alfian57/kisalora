import "server-only";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  aiProviderSpendLedger,
  characterReferenceSlots,
  characters,
  characterVersions,
  generationQuotes,
  locations,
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
} from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import { extractJsonObject, generateLlmCompletion, getLlmProviderMode } from "@/modules/generation/providers/llm";
import type { LlmImageInput } from "@/modules/generation/providers/types";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { getUniverseRole, universeAccessCondition } from "@/modules/universe/service";
import {
  evaluateKeyframeQaDeterministic,
  KEYFRAME_QA_CHECK_CODES,
  KEYFRAME_QA_LABELS,
  summarizeKeyframeQaChecks,
  type KeyframeQaCheckItem,
  type KeyframeQaReport,
} from "./keyframe-qa-core";
import { analyzeSpatialShot } from "./spatial-math";
import {
  detectHiddenPropExtraction,
  detectLocationDetailConflict,
  detectPostureScaleDrift,
} from "./video-guardrails";
import { compareImageStats, extractImageVisualStats } from "./visual-consistency";

const QA_VISION_CACHE_NS = "ai-keyframe-qa-v1";
const QA_VISION_CACHE_TTL_SEC = 15 * 60;

async function readImageBuffer(ownerUserId: string, universeId: string, assetId: string): Promise<Buffer | null> {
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

/**
 * Estimates keyframe sharpness/detail via standard deviation of 64x64 Sobel-like luma gradients.
 */
async function measureSharpnessMetric(buf: Buffer): Promise<number> {
  const { data } = await sharp(buf)
    .resize(64, 64, { fit: "fill" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let sumDiff = 0;
  let countEdges = 0;
  for (let y = 1; y < 63; y += 1) {
    for (let x = 1; x < 63; x += 1) {
      const idx = y * 64 + x;
      const gx = Math.abs(data[idx + 1]! - data[idx - 1]!);
      const gy = Math.abs(data[idx + 64]! - data[idx - 64]!);
      sumDiff += gx + gy;
      countEdges += 1;
    }
  }
  return sumDiff / Math.max(1, countEdges);
}

const visionResponseZod = z.object({
  faceBox2d: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable().optional(),
  checks: z.array(
    z.object({
      code: z.enum(KEYFRAME_QA_CHECK_CODES),
      status: z.enum(["pass", "warn", "fail"]),
      detail: z.string().max(400),
      suggestedFix: z.string().max(300).optional(),
    }),
  ).min(1).max(10),
});

const KEYFRAME_QA_VISION_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    faceBox2d: {
      type: "ARRAY",
      items: { type: "NUMBER" },
      description: "Optional 0-1000 normalized bounding box [y_min, x_min, y_max, x_max] of the primary character face in Image #1.",
      nullable: true,
    },
    checks: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          code: { type: "STRING", enum: [...KEYFRAME_QA_CHECK_CODES] },
          status: { type: "STRING", enum: ["pass", "warn", "fail"] },
          detail: { type: "STRING" },
          suggestedFix: { type: "STRING" },
        },
        required: ["code", "status", "detail"],
      },
    },
  },
  required: ["checks"],
};

/**
 * 10-Point High-Res Pre-Flight Keyframe QA Gate:
 * - 0-credit deterministic mode open to ALL plans (including Explorer)
 * - Optional 1024px Vision LLM augmentation strictly gated to owner + advancedContinuity
 *   (Creator/Studio) + monthlyLlmCalls quota + provider budget + explicit providerProcessingAccepted=true.
 */
export async function runShotKeyframeQa(
  actorId: string,
  shotId: string,
  options?: {
    assetId?: string;
    useVision?: boolean;
    providerProcessingAccepted?: boolean;
  },
): Promise<KeyframeQaReport> {
  const db = getDatabase();
  const [row] = await db
    .select({
      shot: shots,
      scene: scenes,
      story: stories,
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

  const targetAssetId =
    options?.assetId
    ?? row.shot.production.pictureId
    ?? row.shot.production.previewPictureId
    ?? null;
  if (!targetAssetId) throw new ApiError(409, "NO_SHOT_IMAGE", "errors.validation");

  const [assetRow] = await db
    .select({
      id: storedImages.id,
      width: storedImages.width,
      height: storedImages.height,
      parentAssetId: storedImages.parentAssetId,
      tags: storedImages.tags,
      title: storedImages.title,
    })
    .from(storedImages)
    .where(
      and(
        eq(storedImages.id, targetAssetId),
        eq(storedImages.ownerUserId, row.ownerUserId),
        eq(storedImages.universeId, row.universeId),
        eq(storedImages.assetType, "image"),
        isNotNull(storedImages.readyAt),
        isNull(storedImages.archivedAt),
      ),
    )
    .limit(1);
  if (!assetRow) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const shotBuf = await readImageBuffer(row.ownerUserId, row.universeId, assetRow.id);
  if (!shotBuf) throw new ApiError(409, "NO_SHOT_IMAGE", "errors.validation");

  const [shotStats, sharpnessMetric, [priorShot], [locRow]] = await Promise.all([
    extractImageVisualStats(shotBuf),
    measureSharpnessMetric(shotBuf),
    db
      .select()
      .from(shots)
      .where(and(eq(shots.sceneId, row.scene.id), lt(shots.position, row.shot.position), isNull(shots.deletedAt)))
      .orderBy(desc(shots.position))
      .limit(1),
    row.scene.locationVersionId
      ? db
          .select({
            id: locationVersions.id,
            name: locations.name,
            description: locationVersions.description,
            details: locationVersions.details,
            imageId: locationVersions.imageId,
          })
          .from(locationVersions)
          .innerJoin(locations, eq(locations.id, locationVersions.locationId))
          .where(eq(locationVersions.id, row.scene.locationVersionId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const castIds = [...new Set([row.shot.characterVersionId, ...(row.shot.production.castVersionIds ?? [])].filter((id): id is string => Boolean(id)))];
  let hasFaceOnlyRef = false;
  const excludedAccessories: string[] = [];
  const refTargets: Array<{ assetId: string; role: string; label: string }> = [];

  if (castIds.length > 0) {
    const [castVers, slotRows] = await Promise.all([
      db
        .select({
          id: characterVersions.id,
          name: characters.name,
          imageId: characterVersions.imageId,
          profile: characterVersions.profile,
        })
        .from(characterVersions)
        .innerJoin(characters, eq(characters.id, characterVersions.characterId))
        .where(and(inArray(characterVersions.id, castIds), eq(characters.universeId, row.universeId))),
      db
        .select({ versionId: characterReferenceSlots.versionId, slot: characterReferenceSlots.slot, assetId: characterReferenceSlots.assetId })
        .from(characterReferenceSlots)
        .where(inArray(characterReferenceSlots.versionId, castIds)),
    ]);

    for (const ch of castVers) {
      const chSlots = slotRows.filter((s) => s.versionId === ch.id);
      const faceOnly = chSlots.find((s) => s.slot === "faceOnly")?.assetId;
      const master = chSlots.find((s) => s.slot === "masterSheet")?.assetId;
      if (faceOnly) {
        hasFaceOnlyRef = true;
        refTargets.push({ assetId: faceOnly, role: "character_face", label: `${ch.name} (Face-Only)` });
      }
      if (master) {
        refTargets.push({ assetId: master, role: "character_sheet", label: `${ch.name} (Master Sheet)` });
      } else if (ch.imageId) {
        refTargets.push({ assetId: ch.imageId, role: "character_portrait", label: ch.name });
      }
      const activeVariant = (ch.profile?.stateVariants ?? []).find((v) => {
        if (v.storyId && v.storyId !== row.story.id) return false;
        if (typeof v.fromScenePosition === "number" && row.scene.position < v.fromScenePosition) return false;
        if (typeof v.toScenePosition === "number" && row.scene.position > v.toScenePosition) return false;
        return true;
      });
      if (activeVariant?.excludedAccessories?.length) {
        excludedAccessories.push(...activeVariant.excludedAccessories);
      }
    }
  }
  if (locRow?.imageId && locRow.imageId !== assetRow.id) {
    refTargets.push({ assetId: locRow.imageId, role: "location", label: locRow.name });
  }

  const refPaletteScores: number[] = [];
  const refLightingScores: number[] = [];
  const usableRefs: Array<{ assetId: string; role: string; label: string; buf: Buffer }> = [];
  for (const ref of refTargets.slice(0, 3)) {
    if (ref.assetId === assetRow.id) continue;
    const buf = await readImageBuffer(row.ownerUserId, row.universeId, ref.assetId);
    if (!buf) continue;
    usableRefs.push({ ...ref, buf });
    const stats = await extractImageVisualStats(buf);
    const cmp = compareImageStats(shotStats, stats);
    refPaletteScores.push(cmp.paletteScore);
    refLightingScores.push(cmp.lightingScore);
  }

  const paletteScore = refPaletteScores.length
    ? Math.round(refPaletteScores.reduce((a, b) => a + b, 0) / refPaletteScores.length)
    : null;
  const lightingScore = refLightingScores.length
    ? Math.round(refLightingScores.reduce((a, b) => a + b, 0) / refLightingScores.length)
    : null;

  const promptText = `${row.shot.visualPrompt} ${row.shot.action} ${row.shot.production.notes ?? ""}`.trim();
  const spatialStage = locRow?.details?.spatialStage;
  const spatialAnalysis = spatialStage && row.shot.production.spatialBlocking
    ? analyzeSpatialShot(spatialStage, row.shot.production.spatialBlocking, promptText)
    : null;
  const hiddenProp = detectHiddenPropExtraction(promptText);
  const locationConflict = detectLocationDetailConflict(
    promptText,
    locRow ? { description: locRow.description, details: locRow.details as Record<string, unknown> } : null,
  );
  const postureDrift = priorShot
    ? detectPostureScaleDrift(priorShot, row.shot)
    : { drifted: false };
  const isPostEditAsset =
    Boolean(assetRow.parentAssetId)
    || (assetRow.title ?? "").includes("(Inpainted)")
    || (assetRow.title ?? "").includes("(Face-Locked)")
    || (assetRow.tags ?? []).some((tag) => tag.includes("inpaint") || tag.includes("face-patch"));

  const meta = await sharp(shotBuf).metadata();
  let report = evaluateKeyframeQaDeterministic({
    shotId,
    assetId: assetRow.id,
    width: meta.width ?? assetRow.width ?? 1280,
    height: meta.height ?? assetRow.height ?? 720,
    paletteScore,
    lightingScore,
    sharpnessMetric,
    hasFaceOnlyRef,
    hasApprovedRefs: usableRefs.length > 0,
    excludedAccessories: [...new Set(excludedAccessories)],
    promptText,
    hiddenPropExtractionRisk: hiddenProp.risky,
    locationConflict,
    postureDrift,
    spatialAnalysis,
    isPostEditAsset,
  });

  // Optional 1024px Vision LLM Augmentation (mock-compatible; live strictly gated to owner + advancedContinuity + quota + consent)
  const llmMode = getLlmProviderMode();
  if (options?.useVision) {
    if (llmMode === "mock") {
      const mockFaceBox: [number, number, number, number] = [120, 380, 420, 620];
      const upgradedChecks: KeyframeQaCheckItem[] = report.checks.map((c) =>
        c.status === "manual_review"
          ? { ...c, status: "pass", detail: `${c.detail} [Mock Vision verified]` }
          : c,
      );
      const summarized = summarizeKeyframeQaChecks(assetRow.id, "vision", upgradedChecks, mockFaceBox);
      report = {
        ...report,
        mode: "vision",
        faceBox2d: mockFaceBox,
        checks: upgradedChecks,
        score: summarized.score,
        passedCount: summarized.passedCount,
        verdict: summarized.verdict,
        summary: summarized.summary,
      };
    } else if (llmMode === "live" && !row.archivedAt && options.providerProcessingAccepted === true) {
      const [effective, visionModel] = await Promise.all([
        db.transaction((tx) => readEffectivePlan(tx, row.ownerUserId, new Date())),
        resolveAvailableModel(db, {
          kind: "llm",
          preferredCodes: DEFAULT_QA_VISION_LLM_PRIORITY,
          predicate: (m) => m.capabilities.supportsVision === true,
          ignoreGenerationOff: true,
        }),
      ]);
      if (
        role === "owner"
        && effective.limits.advancedContinuity
        && visionModel
        && isLlmSupportedProvider(visionModel.provider)
      ) {
        const providerCfg = await getEffectiveProviderConfig(db, visionModel.provider);
        if (providerCfg.enabled) {
          const cacheKey = `${assetRow.id}:${usableRefs.map((r) => r.assetId).sort().join(",")}:${excludedAccessories.join(",")}`;
          const cachedRaw = await cacheGetRaw(QA_VISION_CACHE_NS, hashCachePart(cacheKey));
          if (cachedRaw) {
            try {
              const cachedReport = JSON.parse(cachedRaw) as KeyframeQaReport;
              if (cachedReport?.assetId === assetRow.id && Array.isArray(cachedReport.checks)) {
                report = cachedReport;
              }
            } catch {
              // Ignore stale cache
            }
          } else {
            let spendId: string | null = null;
            let estimatedCost = 0;
            let succeeded = false;
            try {
              const cost = llmBudgetQuote(
                visionModel.estimatedCostMicroUsd || 18_000,
                1,
                visionModel.provider,
                providerCfg.maxJobMicroUsd,
              );
              estimatedCost = cost;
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
                        inArray(aiProviderSpendLedger.feature, ["expand_prompt", "sketch_to_shots", "visual_consistency", "keyframe_qa"]),
                        inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
                        gte(aiProviderSpendLedger.createdAt, periodStart),
                      ),
                    ),
                ]);
                if (Number(quoteLlm) + Number(directLlm) >= effective.limits.monthlyLlmCalls) {
                  throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
                }
                return reserveProviderSpend(tx, {
                  provider: visionModel.provider,
                  jobId: null,
                  ownerUserId: row.ownerUserId,
                  feature: "keyframe_qa",
                  modelCode: visionModel.code,
                  modelVersion: visionModel.version,
                  estimatedMicroUsd: cost,
                  now,
                });
              });
              spendId = reserved.spendId;

              const encode1024 = async (buf: Buffer): Promise<LlmImageInput> => ({
                mimeType: "image/jpeg",
                base64Data: (
                  await sharp(buf).resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
                ).toString("base64"),
              });
              const images: LlmImageInput[] = [await encode1024(shotBuf)];
              const refLabels: string[] = [];
              for (const r of usableRefs) {
                images.push(await encode1024(r.buf));
                refLabels.push(`Image #${images.length}: ${r.role} (${r.label})`);
              }

              const qaPrompt = [
                "You are a film continuity supervisor running a strict 10-Point Pre-Flight Keyframe QA on Image #1.",
                refLabels.length ? `References: ${refLabels.join("; ")}.` : "",
                `Shot direction: ${promptText.slice(0, 500)}.`,
                excludedAccessories.length ? `FORBIDDEN SPOILER ITEMS (must NOT appear on character): ${excludedAccessories.join(", ")}.` : "",
                spatialAnalysis?.promptDirectives ? spatialAnalysis.promptDirectives : "",
                "Inspect at full detail: face likeness vs reference, wardrobe, forbidden spoiler accessories, satchel/strap anatomical shoulder side, off-screen landmark hallucinations, foreground pillar occlusion, posture/scale, lighting, hand/finger anatomy, and video-readiness.",
                "Also return faceBox2d as [y_min, x_min, y_max, x_max] normalized 0..1000 for the main character's face in Image #1 (or null if no face visible).",
                `Return ONLY valid JSON with checks for all 10 codes: ${KEYFRAME_QA_CHECK_CODES.join(", ")}.`,
              ].filter(Boolean).join(" ");

              const completion = await generateLlmCompletion(
                {
                  db,
                  modelCode: visionModel.code,
                  provider: visionModel.provider,
                  endpoint: visionModel.endpoint,
                  jsonMode: true,
                  responseSchema: KEYFRAME_QA_VISION_SCHEMA,
                  maxOutputTokens: 1200,
                  temperature: 0.1,
                  messages: [{ role: "user", content: qaPrompt, images }],
                },
                () => "{}",
              );
              const parsed = visionResponseZod.parse(extractJsonObject(completion.text));
              const visionMap = new Map(parsed.checks.map((c) => [c.code, c]));
              const mergedChecks: KeyframeQaCheckItem[] = report.checks.map((base) => {
                const v = visionMap.get(base.code);
                if (!v) return base;
                // Deterministic spatial/spoiler hard fails remain fail even if vision misses them
                const finalStatus = base.status === "fail" ? "fail" : v.status;
                return {
                  code: base.code,
                  label: KEYFRAME_QA_LABELS[base.code],
                  status: finalStatus,
                  detail: v.detail,
                  suggestedFix: v.suggestedFix ?? base.suggestedFix,
                };
              });
              const faceBox = parsed.faceBox2d ?? null;
              const summarized = summarizeKeyframeQaChecks(assetRow.id, "vision", mergedChecks, faceBox);
              report = {
                ...report,
                mode: "vision",
                faceBox2d: faceBox,
                checks: mergedChecks,
                score: summarized.score,
                passedCount: summarized.passedCount,
                verdict: summarized.verdict,
                summary: summarized.summary,
              };
              succeeded = true;
              if (spendId) {
                await commitProviderSpendById(db, spendId, {
                  actualMicroUsd: calculateLlmActualMicroUsd(visionModel.code, completion.usage),
                  inputTokens: completion.usage?.inputTokens,
                  outputTokens: completion.usage?.outputTokens,
                });
              }
              await cacheSetRaw(QA_VISION_CACHE_NS, hashCachePart(cacheKey), JSON.stringify(report), QA_VISION_CACHE_TTL_SEC);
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
  }

  // Persist compact QA summary on shot.production for badge display (non-destructive)
  await db
    .update(shots)
    .set({
      production: {
        ...(row.shot.production ?? {}),
        keyframeQaSummary: report.summary,
      },
    })
    .where(eq(shots.id, shotId));

  return report;
}
