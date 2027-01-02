import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  billingReviews,
  characters,
  characterVersions,
  dialogueLines,
  shots,
  voiceProfiles,
  voiceProfileVersions,
  creditReservations,
  generationJobs,
  generationModelCatalog,
  generationOutbox,
  generationQuotes,
  plans,
  storedImages,
  systemHeartbeats,
  stories,
  storyTimelines,
  scenes,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { compilePromptWithHarness, estimatePromptTokens } from "@/modules/ai/prompt-harness";
import { retrieveUniverseContext } from "@/modules/ai/rag";
import {
  applyPronunciationLexicon,
  is2dStylizedCreativeConfig,
  normalizeCreativeConfig,
  resolveCulturalGroundingDirective,
} from "@/modules/universe/creative-config";
import { reserveImageBytes } from "@/modules/asset/capacity";
import {
  expireAndReadCredit,
  lockVerifiedOwner,
  readWelcomeCreditsAmount,
  reserveCredits,
  settleCredits,
  welcomeCredit,
} from "@/modules/credit/ledger";
import {
  isModelAllowedForPlan,
  requiredPlanForModel,
  resolveCurrentMonthlyWindow,
  type Plan,
  type PlanLimits,
} from "@/modules/plans/catalog";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { estimateSpeechMs, isNarrator } from "@/modules/story/video-guardrails";
import { castIds, type ContinuityWarning } from "@/modules/story/production";
import { acknowledgeShotQuote, shotContinuity } from "@/modules/story/continuity";
import { videoPreflight } from "./video-preflight";
import { assertSafeGenerationInputs } from "./safety";
import { assertModelContentPolicy, assertRestrictedMediaInputs, assertPermittedVoiceIds, modelPermittedByContentPolicy } from "./content-policy";
import { moderationMode } from "./moderation";
import { captionTaskSchema } from "./caption-task";
import {
  budgetQuoteForProvider,
  configuredModelCost,
  countMonthlyLlmUsage,
  reserveProviderSpend,
  settleProviderSpendForJob,
} from "./budget";
import { getLlmProviderMode } from "./providers/llm";
import { getEffectiveProviderConfig, listEffectiveProviderConfigs } from "./providers/config-store";
import { listCachedEnabledModelRows } from "./catalog-cache";
import { isActiveAiProvider } from "./providers/registry";
import {
  applyProviderFallbacksToPlans,
  computeAiCapabilityFlags,
  getProviderAvailabilityMap,
  isExplorerFallbackVideoActive,
  resolveEffectiveModelMonthlyUsage,
  splitProvidersByStatus,
} from "./provider-availability";
import {
  generationCreditCost,
  generationPricingEstimate,
  imageSize,
  isPremiumModel,
  jobProviderEnum,
  terminalStatuses,
  type GenerationFeature,
  type jobInput,
  type pageInput,
  type quoteInput,
} from "./contracts";
import {
  getModelRegistryEntry,
  groupModelsByKind,
  planVideoBeatSegments,
  resolveEffectiveDurationSeconds,
  type ActiveAiProvider,
  type ModelCapabilities,
  type ModelKind,
  type ModelTier,
} from "./model-registry";

const activeStatuses = ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"] as const;

export type PublicModelEntry = {
  code: string;
  version: number;
  kind: ModelKind;
  displayName: string;
  provider: string;
  tier: ModelTier;
  credits: number;
  referenceImages: number;
  minReferences: number;
  maxReferences: number;
  durationSeconds?: number;
  language?: "en" | "id";
  width?: number;
  height?: number;
  capabilities: ModelCapabilities;
  allowedByPlan?: boolean;
  requiredPlan?: string | null;
  monthlyCap?: number | null;
  monthlyUsed?: number;
};

function missing() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function ensureGeneration() {
  if (!generationAvailable()) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
}

function enforceGenerationFeature(
  limits: PlanLimits,
  kind: ModelKind,
  modelCode: string,
  feature?: GenerationFeature | "auto-caption" | "visual-consistency",
  shotId?: string | null,
) {
  if (!isModelAllowedForPlan(limits, modelCode)) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (feature === "auto-caption" && !limits.aiAutoCaption) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (isPremiumModel(modelCode) && !limits.premiumGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (shotId && !limits.individualShotRegeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (kind === "image" && !limits.aiImageGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (kind === "audio" && !limits.aiVoiceGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (kind === "llm" && !limits.aiSceneGenerator) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (feature === "character" && !limits.aiCharacterStudio) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if ((feature === "world" || feature === "place") && !limits.aiWorldStudio) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
}

async function readModelMonthlyUsage(
  tx: Transaction,
  ownerId: string,
  periodStart: Date,
): Promise<Map<string, number>> {
  const rows = await tx
    .select({
      modelCode: generationQuotes.modelCode,
      used: count(),
    })
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(
      and(
        eq(generationJobs.ownerUserId, ownerId),
        gte(generationJobs.createdAt, periodStart),
        sql`${generationJobs.status} NOT IN ('FAILED', 'CANCELLED')`,
      ),
    )
    .groupBy(generationQuotes.modelCode);
  return new Map(rows.map((row) => [row.modelCode, Number(row.used)]));
}

async function readActivePlanList(db: Database): Promise<Plan[]> {
  const rows = await db
    .select({
      code: plans.code,
      priceCents: plans.priceCents,
      annualPriceCents: plans.annualPriceCents,
      currency: plans.currency,
      version: plans.version,
      limits: plans.limits,
    })
    .from(plans)
    .where(eq(plans.active, true))
    .orderBy(asc(plans.code));
  return rows.map((row) => ({ ...row, currency: "USD" as const }));
}

export async function getGenerationWorkspaceStatus(
  db: Database,
  ownerId: string,
  universeId: string,
  now = new Date(),
) {
  const [project] = await db
    .select({ id: universes.id, ownerUserId: universes.ownerUserId })
    .from(universes)
    .where(and(eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)))
    .limit(1);
  if (!project) throw missing();

  const [baseModels, heartbeatRows, planAndBalance, rawCatalogPlans, providerAvailability] = await Promise.all([
    listModels(db),
    db
      .select({ lastSeenAt: systemHeartbeats.lastSeenAt })
      .from(systemHeartbeats)
      .where(eq(systemHeartbeats.process, "worker"))
      .limit(1),
    db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, project.ownerUserId);
      const plan = await readEffectivePlan(tx, project.ownerUserId, now);
      if (project.ownerUserId === ownerId) {
        const welcomeAmount = await readWelcomeCreditsAmount(tx);
        await welcomeCredit(tx, ownerId, welcomeAmount);
      }
      const balances = await expireAndReadCredit(tx, project.ownerUserId, now);
      const periodStart = resolveCurrentMonthlyWindow(plan.periodStart, now).start;
      const modelUsage = await readModelMonthlyUsage(tx, project.ownerUserId, periodStart);
      return { plan, availableCredits: balances.available, modelUsage };
    }),
    readActivePlanList(db),
    getProviderAvailabilityMap(db),
  ]);

  const catalogPlans = applyProviderFallbacksToPlans(rawCatalogPlans, providerAvailability);
  const enrichedModels: PublicModelEntry[] = baseModels.map((model) => {
    const cap = planAndBalance.plan.limits.modelMonthlyCaps?.[model.code] ?? null;
    const used = resolveEffectiveModelMonthlyUsage(
      model.code,
      planAndBalance.plan.limits,
      planAndBalance.modelUsage,
    );
    return {
      ...model,
      allowedByPlan: isModelAllowedForPlan(planAndBalance.plan.limits, model.code),
      requiredPlan: requiredPlanForModel(model.code, catalogPlans),
      monthlyCap: cap,
      monthlyUsed: used,
    };
  });

  const lastSeen = heartbeatRows[0]?.lastSeenAt ?? null;
  const workerOnline = Boolean(lastSeen && now.getTime() - lastSeen.getTime() < 30_000);
  const { enabledProviders, disabledProviders } = splitProvidersByStatus(providerAvailability);
  return {
    available: generationAvailable(),
    restrictedMediaAllowed: enrichedModels.some(
      (model) => model.code === "audio-dubbing" || model.code === "audio-voice-changer",
    ),
    providerMode: getGenerationProviderMode(),
    enabledProviders,
    disabledProviders,
    capabilities: computeAiCapabilityFlags(enrichedModels),
    workerOnline,
    workerLastSeenAt: lastSeen ? lastSeen.toISOString() : null,
    availableCredits: planAndBalance.availableCredits,
    planCode: planAndBalance.plan.code,
    limits: planAndBalance.plan.limits,
    models: enrichedModels,
    groups: groupModelsByKind(enrichedModels),
  };
}

export async function listModels(db: Database): Promise<PublicModelEntry[]> {
  const mode = getGenerationProviderMode();
  if (!generationAvailable() || mode === "off") return [];
  const llmMode = getLlmProviderMode();
  const [rows, providerConfigs] = await Promise.all([
    listCachedEnabledModelRows(db),
    listEffectiveProviderConfigs(db),
  ]);
  const enabledProviders = new Map(providerConfigs.map((cfg) => [cfg.provider, cfg.enabled]));

  return rows.flatMap((row) => {
    const registry = getModelRegistryEntry(row.code);
    if (!registry) return [];
    const kind = (row.kind || registry.kind) as ModelKind;
    const providerKey = (row.provider || registry.provider) as ActiveAiProvider;
    const isLiveForKind = kind === "llm" ? llmMode === "live" : mode === "live";
    if (!modelPermittedByContentPolicy(row.code, isLiveForKind)) return [];
    if (enabledProviders.get(providerKey) === false) return [];
    if (isLiveForKind && kind !== "llm" && !configuredModelCost(row.code, row.estimatedCostMicroUsd)) return [];
    const capabilities: ModelCapabilities = {
      ...registry.capabilities,
      ...(row.capabilities ?? {}),
    };
    const minRefs = capabilities.minReferences ?? 0;
    const maxRefs = capabilities.maxReferences ?? 0;
    return [
      {
        code: row.code,
        provider: isLiveForKind ? providerKey : "mock",
        version: row.version,
        kind,
        displayName: row.displayName || registry.displayName,
        tier: (row.tier || registry.tier) as ModelTier,
        credits: row.credits,
        referenceImages: minRefs,
        minReferences: minRefs,
        maxReferences: maxRefs,
        durationSeconds: capabilities.durationSeconds,
        language: capabilities.language,
        capabilities,
        ...(kind === "image" ? { width: imageSize, height: imageSize } : {}),
      },
    ];
  });
}

export async function listModelsForAccount(db: Database, ownerId: string, universeId?: string) {
  if (universeId) {
    const [project] = await db.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, universeId), eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt)));
    if (!project) throw missing();
  }
  const [models, rawCatalogPlans, effective, providerAvailability] = await Promise.all([
    listModels(db),
    readActivePlanList(db),
    db.transaction((tx) => readEffectivePlan(tx, ownerId)),
    getProviderAvailabilityMap(db),
  ]);
  const catalogPlans = applyProviderFallbacksToPlans(rawCatalogPlans, providerAvailability);
  const enriched: PublicModelEntry[] = models.map((model) => ({
    ...model,
    allowedByPlan: isModelAllowedForPlan(effective.limits, model.code),
    requiredPlan: requiredPlanForModel(model.code, catalogPlans),
    monthlyCap: effective.limits.modelMonthlyCaps?.[model.code] ?? null,
  }));
  const { enabledProviders, disabledProviders } = splitProvidersByStatus(providerAvailability);
  return {
    planCode: effective.code,
    enabledProviders,
    disabledProviders,
    capabilities: computeAiCapabilityFlags(enriched),
    models: enriched,
    groups: groupModelsByKind(enriched),
  };
}

async function requireGenerationProject(
  tx: Transaction,
  ownerId: string,
  universeId: string,
  referenceIds: string[],
  audioReferenceId?: string | null,
  videoReferenceId?: string | null,
  requireApprovedAudio = true,
  allowVideoAsAudio = false,
) {
  const [project] = await tx
    .select({ id: universes.id })
    .from(universes)
    .where(
      and(
        eq(universes.id, universeId),
        eq(universes.ownerUserId, ownerId),
        isNull(universes.archivedAt),
        isNull(universes.deletedAt),
      ),
    )
    .for("update");
  if (!project) throw missing();

  if (referenceIds.length > 0) {
    const uniqueRefs = [...new Set(referenceIds)];
    const found = await tx
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          inArray(storedImages.id, uniqueRefs),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      );
    if (found.length !== uniqueRefs.length) throw missing();
  }
  if (audioReferenceId) {
    const [foundAudio] = await tx
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, audioReferenceId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.universeId, universeId),
          allowVideoAsAudio
            ? inArray(storedImages.assetType, ["audio", "video"])
            : eq(storedImages.assetType, "audio"),
          isNotNull(storedImages.readyAt),
          ...(requireApprovedAudio ? [isNotNull(storedImages.approvedAt)] : []),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (!foundAudio) throw missing();
  }
  if (videoReferenceId) {
    const [foundVideo] = await tx
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, videoReferenceId),
          eq(storedImages.ownerUserId, ownerId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.assetType, "video"),
          isNotNull(storedImages.readyAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (!foundVideo) throw missing();
  }
  const [review] = await tx
    .select({ id: billingReviews.intentId })
    .from(billingReviews)
    .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt)))
    .limit(1);
  if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
}

export async function createQuote(
  db: Database,
  ownerId: string,
  input: z.infer<typeof quoteInput>,
  now = new Date(),
) {
  ensureGeneration();
  assertSafeGenerationInputs([
    input.parameters.prompt,
    input.parameters.text,
    input.parameters.voiceDescription,
    input.parameters.sampleText,
    input.parameters.lyricsText,
    input.parameters.negativePrompt,
    ...(input.parameters.dialogueInputs?.map((d) => d.text) ?? []),
  ]);
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    let uniqueRefIds = [...new Set(input.referenceVersionIds)];
    const endReferenceId = input.parameters.endReferenceId ?? null;
    const audioReferenceId = input.parameters.audioReferenceId ?? null;
    const videoReferenceId = input.parameters.videoReferenceId ?? null;
    const extraVideoRefIds = [...new Set(input.parameters.videoReferenceIds ?? [])];
    const extraAudioRefIds = [...new Set(input.parameters.audioReferenceIds ?? [])];
    const inpaintMaskAssetId = input.parameters.inpaintMaskAssetId ?? null;
    const allImageRefIds = [
      ...new Set([
        ...uniqueRefIds,
        ...(endReferenceId ? [endReferenceId] : []),
        ...(inpaintMaskAssetId ? [inpaintMaskAssetId] : []),
      ]),
    ];
    await requireGenerationProject(
      tx,
      ownerId,
      input.universeId,
      allImageRefIds,
      audioReferenceId,
      videoReferenceId,
      input.modelCode !== "video-lipsync" && input.kind !== "audio",
      input.modelCode === "audio-isolation",
    );
    if (extraVideoRefIds.length > 0) {
      const foundVideos = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, extraVideoRefIds),
            eq(storedImages.ownerUserId, ownerId),
            eq(storedImages.universeId, input.universeId),
            eq(storedImages.assetType, "video"),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        );
      if (foundVideos.length !== extraVideoRefIds.length) throw missing();
    }
    if (extraAudioRefIds.length > 0) {
      const foundAudios = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, extraAudioRefIds),
            eq(storedImages.ownerUserId, ownerId),
            eq(storedImages.universeId, input.universeId),
            eq(storedImages.assetType, "audio"),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        );
      if (foundAudios.length !== extraAudioRefIds.length) throw missing();
    }
    const dialogueWarnings: ContinuityWarning[] = [];
    if (input.parameters.dialogueId) {
      const [line] = await tx.select({
        id: dialogueLines.id, revision: dialogueLines.revision, text: dialogueLines.text,
        spokenLanguage: dialogueLines.spokenLanguage, startMs: dialogueLines.startMs, endMs: dialogueLines.endMs,
        voiceProfileCode: dialogueLines.voiceProfileCode, voiceProfileVersionId: dialogueLines.voiceProfileVersionId, speaker: dialogueLines.speaker,
      }).from(dialogueLines)
        .innerJoin(shots, eq(shots.id, dialogueLines.shotId)).innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, dialogueLines.storyId))
        .where(and(eq(dialogueLines.id, input.parameters.dialogueId), eq(dialogueLines.revision, input.parameters.dialogueRevision ?? -1),
          eq(dialogueLines.text, input.parameters.text ?? ""), eq(stories.universeId, input.universeId),
          eq(dialogueLines.shotId, input.shotId ?? "00000000-0000-0000-0000-000000000000"),
          isNull(shots.deletedAt), isNull(scenes.deletedAt), isNull(stories.deletedAt)));
      if (!line || input.kind !== "audio") throw missing();
      if (line.spokenLanguage.toLowerCase().split("-")[0] !== input.parameters.language) {
        throw new ApiError(422, "UNSUPPORTED_VOICE_LANGUAGE", "errors.validation");
      }
      if (!input.parameters.voiceProfileVersionId) {
        const [profile] = await tx.select({ id: voiceProfiles.id }).from(voiceProfiles)
          .where(and(eq(voiceProfiles.universeId, input.universeId), eq(voiceProfiles.code, line.voiceProfileCode.toLowerCase())));
        if (line.voiceProfileVersionId || profile || input.parameters.voiceProfileCode?.toLowerCase() !== line.voiceProfileCode.toLowerCase()) {
          throw new ApiError(422, "VOICE_VERSION_UNAVAILABLE", "errors.validation");
        }
      }
      const warn = (code: ContinuityWarning["code"]) => {
        const id = createHash("sha256").update(JSON.stringify(["dialogue", line.id, line.revision,
          input.parameters.voiceProfileVersionId, input.parameters.voiceSpeed, code])).digest("hex");
        dialogueWarnings.push({ id, code, acknowledged: false });
      };
      if (estimateSpeechMs(line.text, line.spokenLanguage, input.parameters.voiceSpeed) > line.endMs - line.startMs) warn("dialogueTiming");
      if (!input.parameters.voiceProfileVersionId && line.voiceProfileCode === "default" && !isNarrator(line.speaker)) warn("voiceProfileMissing");
    }
    if (input.parameters.voiceProfileVersionId) {
      const [voice] = await tx.select({ id: voiceProfileVersions.id, pace: voiceProfileVersions.pace }).from(voiceProfileVersions)
        .innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
        .where(and(eq(voiceProfileVersions.id, input.parameters.voiceProfileVersionId), eq(voiceProfiles.universeId, input.universeId),
          eq(voiceProfileVersions.providerVoiceId, input.parameters.voiceProfileCode ?? ""), isNotNull(voiceProfileVersions.approvedAt)));
      if (!voice || input.kind !== "audio") throw missing();
      if (input.parameters.dialogueId && input.parameters.voiceSpeed !== { slow: 0.85, normal: 1, fast: 1.15 }[voice.pace]) {
        throw new ApiError(422, "VOICE_VERSION_UNAVAILABLE", "errors.validation");
      }
    }
    let characterRevision: number | undefined;
    if (input.parameters.characterVersionId) {
      const [ownedCharVersion] = await tx
        .select({ id: characterVersions.id, revision: characterVersions.revision })
        .from(characterVersions)
        .innerJoin(characters, eq(characters.id, characterVersions.characterId))
        .innerJoin(universes, eq(universes.id, characters.universeId))
        .where(
          and(
            eq(characterVersions.id, input.parameters.characterVersionId),
            eq(characters.universeId, input.universeId),
            eq(universes.ownerUserId, ownerId),
          ),
        )
        .limit(1);
      if (!ownedCharVersion) throw missing();
      characterRevision = ownedCharVersion.revision;
    }
    const { limits, periodStart } = await readEffectivePlan(tx, ownerId, now);
    await enforceAccountCapacity(tx, ownerId, limits);
    enforceGenerationFeature(limits, input.kind, input.modelCode, input.parameters.feature, input.shotId);

    const modelCap = limits.modelMonthlyCaps?.[input.modelCode];
    if (typeof modelCap === "number") {
      const start = resolveCurrentMonthlyWindow(periodStart, now).start;
      const usageMap = await readModelMonthlyUsage(tx, ownerId, start);
      if (resolveEffectiveModelMonthlyUsage(input.modelCode, limits, usageMap) >= modelCap) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
    }

    const [{ recent }] = await tx
      .select({ recent: count() })
      .from(generationQuotes)
      .where(
        and(
          eq(generationQuotes.ownerUserId, ownerId),
          gt(generationQuotes.createdAt, new Date(now.getTime() - 60_000)),
        ),
      );
    if (recent >= 30) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);

    const mode = getGenerationProviderMode();
    const registry = getModelRegistryEntry(input.modelCode);
    if (!registry) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    const [catalogModel] = await tx
      .select()
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.code, input.modelCode),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .limit(1);
    if (!catalogModel) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    const targetProvider = (catalogModel.provider || registry.provider) as ActiveAiProvider;
    const isLiveKind = input.kind === "llm" ? getLlmProviderMode() === "live" : mode === "live";
    const quoteProviderMode: "mock" | ActiveAiProvider = isLiveKind ? targetProvider : "mock";
    assertModelContentPolicy(input.modelCode, isLiveKind);
    const providerCfg = await getEffectiveProviderConfig(tx, targetProvider);
    if (!providerCfg.enabled) throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    let providerCfgMaxJob: number | null = null;
    if (isLiveKind) {
      providerCfgMaxJob = providerCfg.maxJobMicroUsd;
      if (input.kind !== "llm" && input.providerProcessingAccepted !== true) {
        throw new ApiError(422, "PROVIDER_CONSENT_REQUIRED", "errors.providerConsentRequired");
      }
    }
    moderationMode(isLiveKind);
    await assertRestrictedMediaInputs(tx, ownerId, input.universeId, input.modelCode, [
      ...uniqueRefIds, ...[endReferenceId, audioReferenceId, videoReferenceId].filter((id): id is string => Boolean(id)),
      ...extraVideoRefIds, ...extraAudioRefIds,
    ], isLiveKind, input.kind === "video" && Boolean(audioReferenceId || videoReferenceId || extraAudioRefIds.length || extraVideoRefIds.length));
    await assertPermittedVoiceIds(tx, input.universeId, [input.parameters.voiceProfileCode,
      ...(input.parameters.dialogueInputs?.map((line) => line.voiceId) ?? [])], isLiveKind);

    const mergedCapabilities: ModelCapabilities = {
      ...registry.capabilities,
      ...(catalogModel.capabilities ?? {}),
    };
    if (mergedCapabilities.operation === "dubbing") {
      mergedCapabilities.requiresAudioInput = false;
      mergedCapabilities.supportsAudioInput = true;
      mergedCapabilities.supportsVideoReference = true;
    }

    // Decouple Dialogue TTS audio from visual shotContinuity checks
    const context = input.shotId && input.kind !== "audio"
      ? await shotContinuity(tx, ownerId, input.universeId, input.shotId, limits.advancedContinuity)
      : null;
    if (context && ((input.parameters.locationVersionId && input.parameters.locationVersionId !== context.scene.locationVersionId)
      || (input.parameters.characterVersionId && !castIds(context.shot).includes(input.parameters.characterVersionId)))) {
      throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
    }

    let requestedDurationSeconds = input.parameters.durationSeconds;
    let videoReferenceSeconds = 0;
    if (mergedCapabilities.requiresVideoInput && videoReferenceId) {
      const [video] = await tx.select({ durationMs: storedImages.durationMs }).from(storedImages)
        .where(and(eq(storedImages.id, videoReferenceId), eq(storedImages.universeId, input.universeId), eq(storedImages.ownerUserId, ownerId)));
      if (video?.durationMs) {
        requestedDurationSeconds = Math.max(mergedCapabilities.minBillableSeconds ?? 5, Math.ceil(video.durationMs / 1000));
      }
    } else if (mergedCapabilities.supportsDrivingAudio && audioReferenceId && !requestedDurationSeconds) {
      const [audio] = await tx.select({ durationMs: storedImages.durationMs, mime: storedImages.mime, bytes: storedImages.bytes }).from(storedImages)
        .where(and(eq(storedImages.id, audioReferenceId), eq(storedImages.universeId, input.universeId), eq(storedImages.ownerUserId, ownerId)));
      if (!audio?.durationMs || audio.durationMs < 2000 || audio.durationMs > (mergedCapabilities.durationSpec?.maxSeconds ?? 15) * 1000) {
        throw new ApiError(422, "DIALOGUE_OUT_OF_RANGE", "errors.validation");
      }
      if (!audio.mime || !["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav"].includes(audio.mime) || audio.bytes > 20_000_000) {
        throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
      }
      requestedDurationSeconds = Math.ceil(audio.durationMs / 1000);
    } else if (input.kind === "audio" && (audioReferenceId || videoReferenceId) && !requestedDurationSeconds) {
      const mediaId = audioReferenceId ?? videoReferenceId!;
      const [media] = await tx.select({ durationMs: storedImages.durationMs }).from(storedImages)
        .where(and(eq(storedImages.id, mediaId), eq(storedImages.universeId, input.universeId), eq(storedImages.ownerUserId, ownerId)));
      if (media?.durationMs) requestedDurationSeconds = Math.max(1, Math.ceil(media.durationMs / 1000));
    }

    if (mergedCapabilities.chargesVideoReferenceSeconds && extraVideoRefIds.length > 0) {
      const refVideos = await tx.select({ durationMs: storedImages.durationMs }).from(storedImages)
        .where(and(inArray(storedImages.id, extraVideoRefIds), eq(storedImages.universeId, input.universeId), eq(storedImages.ownerUserId, ownerId)));
      videoReferenceSeconds = refVideos.reduce(
        (sum, row) => sum + Math.max(1, Math.ceil((row.durationMs ?? 5000) / 1000)),
        0,
      );
    }

    const effectiveDurationSeconds = input.kind === "video" && !mergedCapabilities.requiresVideoInput
      ? resolveEffectiveDurationSeconds(mergedCapabilities, requestedDurationSeconds)
      : input.kind === "video" && mergedCapabilities.requiresVideoInput
        ? Math.max(mergedCapabilities.minBillableSeconds ?? 5, Math.ceil(requestedDurationSeconds ?? 5))
        : input.kind === "audio"
          ? (mergedCapabilities.durationSpec ? resolveEffectiveDurationSeconds(mergedCapabilities, requestedDurationSeconds) : requestedDurationSeconds)
          : undefined;
    if (input.parameters.generateAudio && (input.kind !== "video" || !mergedCapabilities.supportsNativeAudio)) {
      throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
    }
    let userDirection = "";
    let compiledPrompt = "";
    let negativePrompt = "";
    let contextSources: Array<{ kind: "style" | "character" | "location" | "world" | "story" | "scene" | "shot" | "prop" | "reference"; id: string; title: string; reason?: string }> = [];
    let recommendedReferences: Array<{ assetId: string; role: string; label: string; reason: string }> = [];

    let originalDialogueText: string | undefined;
    if (input.kind === "audio") {
      originalDialogueText = input.parameters.dialogueId && input.parameters.text ? input.parameters.text : undefined;
      const [audioUniverseMeta] = await tx
        .select({ creativeConfig: universes.creativeConfig })
        .from(universes)
        .where(eq(universes.id, input.universeId))
        .limit(1);
      const audioLexicon = normalizeCreativeConfig(audioUniverseMeta?.creativeConfig).pronunciationLexicon;
      if (audioLexicon.length > 0) {
        if (input.parameters.text) {
          input.parameters.text = applyPronunciationLexicon(input.parameters.text, audioLexicon);
        }
        if (input.parameters.dialogueInputs?.length) {
          input.parameters.dialogueInputs = input.parameters.dialogueInputs.map((line) => ({
            ...line,
            text: applyPronunciationLexicon(line.text, audioLexicon),
          }));
        }
      }
      compiledPrompt =
        input.parameters.text?.trim()
        || input.parameters.prompt?.trim()
        || input.parameters.voiceDescription?.trim()
        || input.parameters.dialogueInputs?.map((d) => `${d.speaker ? `${d.speaker}: ` : ""}${d.text}`).join(" / ")
        || `ElevenLabs ${mergedCapabilities.operation ?? "audio"}`;
    } else if (input.modelCode === "video-lipsync") {
      compiledPrompt = input.parameters.prompt?.trim() || "Lip sync source video to dialogue audio";
    } else {
      // Single-pass prompt compilation (eliminates double-harness bug and respects model maxInputChars!)
      userDirection = [input.parameters.prompt?.trim(), context?.shotDirection]
        .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
        .join(". ");
      const rag = await retrieveUniverseContext(tx, {
        universeId: input.universeId,
        kind: input.kind,
        relayAssetId: context?.previousTailFrameId,
        userPrompt: userDirection,
        storyId: input.parameters.storyId,
        sceneId: input.parameters.sceneId,
        shotId: input.shotId,
        characterVersionId: input.parameters.characterVersionId,
        locationVersionId: input.parameters.locationVersionId,
        worldRecordId: input.parameters.worldRecordId,
        maxReferences: mergedCapabilities.maxReferences ?? 0,
        videoInputMode: input.parameters.videoInputMode,
      });
      const feature: GenerationFeature = input.parameters.feature ?? (input.shotId ? "shot" : "general");
      const combinedContinuityAnchor = [
        input.parameters.continuityWeave?.trim(),
        context?.continuityAnchor,
        rag.continuityAnchor,
      ].filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx).join(" ");

      if (input.referenceSelection === "auto") {
        uniqueRefIds = rag.recommendedReferenceAssetIds.slice(0, mergedCapabilities.maxReferences ?? 0);
      }

      // Master Style-Anchor Propagation: propagate the universe's Master Style Anchor to place, character,
      // world, scene, and shot image keyframes whenever remaining reference slots exist.
      const [universeMeta] = await tx
        .select({ creativeConfig: universes.creativeConfig })
        .from(universes)
        .where(eq(universes.id, input.universeId))
        .limit(1);
      const creativeCfg = normalizeCreativeConfig(universeMeta?.creativeConfig);
      if (
        input.kind === "image"
        && (feature === "place" || feature === "character" || feature === "world" || feature === "scene" || feature === "shot")
        && creativeCfg.masterStyleAssetId
        && !uniqueRefIds.includes(creativeCfg.masterStyleAssetId)
        && uniqueRefIds.length < (mergedCapabilities.maxReferences ?? 0)
        && (input.referenceSelection === "auto" || uniqueRefIds.length === 0 || (feature === "shot" && creativeCfg.imageEngineLock.enforceOnScene))
      ) {
        const [validStyleAnchor] = await tx
          .select({ id: storedImages.id })
          .from(storedImages)
          .where(
            and(
              eq(storedImages.id, creativeCfg.masterStyleAssetId),
              eq(storedImages.universeId, input.universeId),
              eq(storedImages.ownerUserId, ownerId),
              eq(storedImages.assetType, "image"),
              isNotNull(storedImages.readyAt),
              isNotNull(storedImages.approvedAt),
              isNull(storedImages.archivedAt),
            ),
          )
          .limit(1);
        if (validStyleAnchor) {
          uniqueRefIds = [...uniqueRefIds, validStyleAnchor.id];
        }
      }

      const resolvedVideoInputMode = input.kind === "video"
        ? (input.parameters.videoInputMode
          ?? (endReferenceId
            ? "start_end_frame"
            : uniqueRefIds.length > 1
              ? "reference_ingredients"
              : uniqueRefIds.length === 1
                ? "start_frame"
                : "text_only"))
        : undefined;

      const resolvedAudioMode = input.parameters.audioMode
        ?? context?.shot.production.audioMode
        ?? (input.parameters.generateAudio
          ? (context?.dialogue.length ? "diegetic_and_dialogue" : "diegetic_only")
          : "silent");

      const videoDirection = input.kind === "video" ? [
        `Single continuous shot over ${effectiveDurationSeconds} seconds. Begin the action immediately, maintain natural motion until the end.`,
        input.parameters.generateAudio && context?.dialogue.length
          ? context.dialogue.map((line) => `${line.speaker} (${line.spokenLanguage}, ${line.startMs / 1000}s–${line.endMs / 1000}s): "${line.text}"`).join(" | ") : "",
        input.parameters.generateAudio ? context?.shot.production.sound : "",
      ].filter(Boolean).join(" ") : undefined;
      if (input.parameters.generateAudio && videoDirection && videoDirection.length > (mergedCapabilities.maxInputChars ?? 2400) - 700) {
        throw new ApiError(422, "DIALOGUE_OUT_OF_RANGE", "errors.validation");
      }
      const effectiveTargetSlot = input.parameters.locationMultiAngle
        ? "locationMultiAngle"
        : input.parameters.grayClayStep === "clay"
          ? "grayClayLayout"
          : input.parameters.grayClayStep === "textured"
            ? "locationTexturedFromClay"
            : input.parameters.targetSlot;
      const harnessed = compilePromptWithHarness({
        feature,
        kind: input.kind,
        modelCode: input.modelCode,
        userPrompt: userDirection,
        userNegativePrompt: input.parameters.negativePrompt,
        continuityAnchor: combinedContinuityAnchor || undefined,
        targetSlot: effectiveTargetSlot,
        context: rag,
        maxLength: mergedCapabilities.maxInputChars ?? 2_400,
        supportsNegativePrompt: mergedCapabilities.supportsNegativePrompt,
        enhanceVisualPromptEn: input.parameters.enhanceVisualPromptEn,
        videoDirection,
        nativeAudio: input.parameters.generateAudio === true,
        audioMode: resolvedAudioMode,
        hasDialogueLines: Boolean(context?.dialogue.length),
        audioDriven: Boolean(audioReferenceId || extraAudioRefIds.length),
        hasSceneFrame: Boolean(uniqueRefIds[0]),
        hasVideoReference: Boolean(videoReferenceId || extraVideoRefIds.length),
        videoInputMode: resolvedVideoInputMode,
        referenceRoles: input.parameters.referenceRoles,
        organicRealism: input.parameters.organicRealism ?? creativeCfg.filmmakingDefaults.organicRealismDefault,
        blocking: context?.shot.production.blocking,
        characterPosture: context?.shot.production.characterPosture,
        scaleAnchorNote: context?.shot.production.scaleAnchorNote,
        spatialDirectives: context?.spatialAnalysis?.promptDirectives || undefined,
        allowCameraLook: context?.shot.production.allowCameraLook ?? context?.shot.production.spatialBlocking?.allowCameraLook,
        culturalGrounding: resolveCulturalGroundingDirective(creativeCfg),
        stylized2dLock: is2dStylizedCreativeConfig(creativeCfg, rag.universeGenre),
        cameraMovement: context?.shot.production.cameraMovement,
        motionTempo: context?.shot.production.motionTempo,
        matchAnchor: context?.shot.production.matchAnchor,
        multiAnglePlan: context?.shot.production.multiAnglePlan,
        imageEngineColorProfile: creativeCfg.imageEngineLock.enabled
          ? creativeCfg.imageEngineLock.colorGrainProfile || undefined
          : undefined,
        microBeats: context?.shot.production.microBeats,
        flashbackCue: context?.shot.production.flashbackCue,
        contactShotLead: input.parameters.contactShotLead ?? context?.shot.production.contactShotLead,
        durationSeconds: effectiveDurationSeconds,
      });
      compiledPrompt = harnessed.compiledPrompt;
      negativePrompt = harnessed.negativePrompt;
      contextSources = harnessed.sources;
      recommendedReferences = rag.recommendedReferences ?? [];
    }

    if (uniqueRefIds.length < (mergedCapabilities.minReferences ?? 0)
        || uniqueRefIds.length > (mergedCapabilities.maxReferences ?? 0)
        || (endReferenceId && (!mergedCapabilities.endFrameParam || input.kind !== "video" || !uniqueRefIds.length || mergedCapabilities.requiresVideoInput))
        || (audioReferenceId && !mergedCapabilities.supportsAudioInput)
        || (extraAudioRefIds.length > 0 && !mergedCapabilities.supportsAudioInput)
        || (mergedCapabilities.requiresAudioInput && !audioReferenceId)
        || (mergedCapabilities.operation === "dubbing" && !audioReferenceId && !videoReferenceId)
        || (videoReferenceId && !mergedCapabilities.requiresVideoInput && !mergedCapabilities.supportsVideoReference)
        || (extraVideoRefIds.length > 0 && !mergedCapabilities.supportsVideoReference)
        || (inpaintMaskAssetId && !mergedCapabilities.supportsMaskInpaint)) {
      throw new ApiError(422, "INVALID_REFERENCE", "errors.invalidReference");
    }
    if (input.referenceSelection === "auto") {
      await requireGenerationProject(tx, ownerId, input.universeId, [...uniqueRefIds, ...(endReferenceId ? [endReferenceId] : [])]);
    }
    const referenceId = uniqueRefIds[0] ?? null;
    const namedReferences = uniqueRefIds.length ? await tx.select({ id: storedImages.id, title: storedImages.title, name: storedImages.originalName })
      .from(storedImages).where(inArray(storedImages.id, uniqueRefIds)) : [];
    recommendedReferences = uniqueRefIds.map((id) => recommendedReferences.find((ref) => ref.assetId === id)
      ?? { assetId: id, role: "manual", label: namedReferences.find((ref) => ref.id === id)?.title
        || namedReferences.find((ref) => ref.id === id)?.name || id, reason: "Selected reference" });
    if (!compiledPrompt) throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
    assertSafeGenerationInputs([compiledPrompt]);

    // One-Pass Base-Layer Edit Guard: warn if referencing an image edited >= 2 passes deep
    const editDepthWarnings: ContinuityWarning[] = [];
    if (input.kind === "image" && uniqueRefIds.length > 0) {
      for (const refId of uniqueRefIds.slice(0, 2)) {
        let cur: string | null = refId;
        let depth = 0;
        const seen = new Set<string>([refId]);
        for (let hop = 0; hop < 6 && cur; hop += 1) {
          const [r] = await tx
            .select({ parentAssetId: storedImages.parentAssetId, renderSource: storedImages.renderSource })
            .from(storedImages)
            .where(eq(storedImages.id, cur))
            .limit(1);
          if (!r?.parentAssetId || seen.has(r.parentAssetId)) break;
          if (r.renderSource !== "extract") depth += 1;
          seen.add(r.parentAssetId);
          cur = r.parentAssetId;
        }
        if (depth >= 2) {
          editDepthWarnings.push({
            id: createHash("sha256").update(`multipass:${refId}:${depth}`).digest("hex"),
            code: "multiPassDegradation",
            before: `edit pass #${depth}`,
            after: "base layer (pass 0)",
            acknowledged: false,
          });
          break;
        }
      }
    }

    const [preflightUniverseMeta] = await tx
      .select({ creativeConfig: universes.creativeConfig })
      .from(universes)
      .where(eq(universes.id, input.universeId))
      .limit(1);
    const preflightCreativeCfg = normalizeCreativeConfig(preflightUniverseMeta?.creativeConfig);
    const quoteProviderAvailability = await getProviderAvailabilityMap(tx);

    const preflightWarnings = [...dialogueWarnings, ...editDepthWarnings, ...await videoPreflight(tx, {
      ownerId, universeId: input.universeId, kind: input.kind, modelCode: input.modelCode,
      refs: uniqueRefIds, endId: endReferenceId, audioId: audioReferenceId, videoId: videoReferenceId,
      durationSeconds: effectiveDurationSeconds,
      resolution: input.parameters.resolution ?? mergedCapabilities.resolution,
      nativeAudio: input.parameters.generateAudio,
      videoInputMode: input.parameters.videoInputMode,
      referenceRoles: input.parameters.referenceRoles,
      direction: userDirection || input.parameters.prompt?.trim() || "",
      context,
      imageEngineLock: preflightCreativeCfg.imageEngineLock,
      providerAvailability: quoteProviderAvailability,
      locationInfo: context?.location
        ? {
            description: context.location.description,
            details: context.location.details as Record<string, unknown>,
            spatialStage: context.location.details?.spatialStage,
          }
        : null,
    })];
    const durationPlan = input.kind === "video" && input.modelCode !== "video-lipsync" && requestedDurationSeconds
      ? planVideoBeatSegments(requestedDurationSeconds * 1000, mergedCapabilities)
      : null;

    const welcomeAmount = await readWelcomeCreditsAmount(tx);
    await welcomeCredit(tx, ownerId, welcomeAmount);
    const balances = await expireAndReadCredit(tx, ownerId, now);
    const pricing = generationPricingEstimate(
      input.modelCode,
      input.parameters.text ?? input.parameters.prompt,
      catalogModel.credits,
      {
        durationSeconds: effectiveDurationSeconds,
        videoReferenceSeconds,
        resolution: input.parameters.resolution ?? mergedCapabilities.resolution,
        generateAudio: input.parameters.generateAudio,
        capabilities: mergedCapabilities,
        dialogueInputs: input.parameters.dialogueInputs,
        catalogUnitCostMicroUsd: catalogModel.estimatedCostMicroUsd,
      },
    );
    const credits = pricing.credits;
    const estimatedProviderCost =
      isLiveKind && input.kind !== "llm"
        ? budgetQuoteForProvider({
            provider: targetProvider,
            code: input.modelCode,
            credits,
            unitCredits: catalogModel.credits,
            catalogFallbackMicroUsd: catalogModel.estimatedCostMicroUsd,
            explicitCostMicroUsd: pricing.estimatedCostMicroUsd,
            maxJobOverrideMicroUsd: providerCfgMaxJob,
          })
        : null;
    const purchasedOnly = input.kind === "video" && !limits.standardVideo;
    // Explorer 1x/month draft video trial (models with allowWelcomeCredits=true, e.g. video-preview-4s = 29 cr,
    // or fallback video-happywan-draft when Vertex AI is disabled) may spend welcome credits.
    const providerAvailability = input.kind === "video" && !mergedCapabilities.allowWelcomeCredits
      ? await getProviderAvailabilityMap(tx)
      : null;
    const allowExplorerFallbackWelcome =
      providerAvailability !== null
      && isExplorerFallbackVideoActive(input.modelCode, providerAvailability);
    const excludeWelcome =
      input.kind === "video"
      && !mergedCapabilities.allowWelcomeCredits
      && !allowExplorerFallbackWelcome;
    const available = purchasedOnly
      ? balances.grants
          .filter((grant) => grant.source === "TOPUP")
          .reduce((total, grant) => total + grant.available, 0)
      : excludeWelcome
        ? balances.grants.filter((grant) => grant.source !== "WELCOME").reduce((total, grant) => total + grant.available, 0)
        : balances.available;
    if (purchasedOnly && available < credits) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");

    const estimatedBytes = mergedCapabilities.estimatedBytes ?? 2_500_000;
    const resolvedAspectRatio = input.parameters.aspectRatio ?? context?.defaultAspectRatio;

    // Zero-credit duplicate asset reuse check: detect identical completed & approved asset in this universe
    let reusableAsset: { id: string; title: string; assetType: string } | null = null;
    if (input.kind !== "llm" && !input.parameters.seed) {
      const sortedRefsJson = JSON.stringify([...uniqueRefIds].sort());
      const existingCandidates = await tx
        .select({
          assetId: storedImages.id,
          title: storedImages.title,
          originalName: storedImages.originalName,
          assetType: storedImages.assetType,
          refIds: generationQuotes.referenceIds,
          params: generationQuotes.parameters,
        })
        .from(storedImages)
        .innerJoin(generationJobs, eq(generationJobs.id, storedImages.generationJobId))
        .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
        .where(and(
          eq(storedImages.universeId, input.universeId),
          eq(storedImages.ownerUserId, ownerId),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
          eq(generationJobs.status, "COMPLETED"),
          eq(generationQuotes.modelCode, input.modelCode),
          eq(generationQuotes.compiledPrompt, compiledPrompt),
        ))
        .orderBy(desc(storedImages.createdAt))
        .limit(5);
      const exactMatch = existingCandidates.find((row) => {
        const rowRefs = JSON.stringify([...(row.refIds ?? [])].sort());
        const sameAspect = (row.params?.aspectRatio ?? null) === (resolvedAspectRatio ?? null);
        const sameDuration = (row.params?.durationSeconds ?? null) === (effectiveDurationSeconds ?? null);
        return rowRefs === sortedRefsJson && sameAspect && sameDuration;
      });
      if (exactMatch) {
        reusableAsset = {
          id: exactMatch.assetId,
          title: exactMatch.title || exactMatch.originalName || "Approved Asset",
          assetType: exactMatch.assetType,
        };
      }
    }

    const [quote] = await tx
      .insert(generationQuotes)
      .values({
        shotId: input.shotId,
        contextDigest: context?.stamp,
        ownerUserId: ownerId,
        universeId: input.universeId,
        modelCode: input.modelCode,
        modelVersion: catalogModel.version,
        kind: registry.kind,
        providerMode: quoteProviderMode,
        providerConsentVersion: quoteProviderMode !== "mock" ? "ai-providers-v2" : null,
        parameters: {
          ...input.parameters,
          ...(originalDialogueText !== undefined ? { dialogueSourceText: originalDialogueText } : {}),
          ...(mergedCapabilities.audioCategory ? { audioCategory: mergedCapabilities.audioCategory } : {}),
          characterRevision,
          ...(preflightWarnings.length ? { preflightWarnings } : {}),
          ...(resolvedAspectRatio ? { aspectRatio: resolvedAspectRatio } : {}),
          ...(effectiveDurationSeconds ? { durationSeconds: effectiveDurationSeconds } : {}),
          ...(input.kind === "audio" ? {} : { prompt: compiledPrompt }),
        },
        prompt: compiledPrompt,
        compiledPrompt,
        negativePrompt,
        contextSources,
        referenceId,
        endReferenceId,
        audioReferenceId,
        videoReferenceId,
        durationSeconds: effectiveDurationSeconds ?? null,
        referenceIds: uniqueRefIds,
        credits,
        estimatedProviderCost,
        estimatedStorageBytes: estimatedBytes,
        expiresAt: new Date(now.getTime() + 300_000),
        createdAt: now,
      })
      .returning({ id: generationQuotes.id, expiresAt: generationQuotes.expiresAt });

    return {
      quoteId: quote.id,
      expiresAt: quote.expiresAt,
      modelCode: input.modelCode,
      modelVersion: catalogModel.version,
      displayName: catalogModel.displayName || registry.displayName,
      creditAmount: credits,
      estimatedStorageBytes: estimatedBytes,
      availableCredits: available,
      canGenerate: available >= credits,
      prompt: compiledPrompt,
      negativePrompt,
      contextSources,
      recommendedReferences,
      referenceVersionIds: uniqueRefIds,
      previousTailFrameId: context?.previousTailFrameId ?? null,
      bridgeDiagnosis: context?.bridgeDiagnosis ?? null,
      durationSeconds: effectiveDurationSeconds ?? null,
      durationPlan,
      warnings: [...(context?.warnings ?? []), ...preflightWarnings],
      provider: quoteProviderMode,
      reusableAsset,
      tokenMetrics: {
        estimatedPromptTokens: estimatePromptTokens(compiledPrompt),
        referenceCount: uniqueRefIds.length,
        compactMode: true as const,
      },
    };
  });
}

function jobAccepted(id: string, status: typeof generationJobs.$inferSelect.status, creditsReserved: number) {
  return { jobId: id, status, creditsReserved, statusUrl: `/api/v1/generation/jobs/${id}` };
}

export async function submitJob(
  db: Database,
  ownerId: string,
  input: z.infer<typeof jobInput>,
  key: string,
  now = new Date(),
) {
  ensureGeneration();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [previous] = await tx
      .select({
        id: generationJobs.id,
        quoteId: generationJobs.quoteId,
        status: generationJobs.status,
        credits: generationQuotes.credits,
      })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
      .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.idempotencyKey, key)));
    if (previous) {
      if (previous.quoteId !== input.quoteId) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return jobAccepted(previous.id, previous.status, terminalStatuses.has(previous.status) ? 0 : previous.credits);
    }
    const [quote] = await tx
      .select()
      .from(generationQuotes)
      .where(and(eq(generationQuotes.id, input.quoteId), eq(generationQuotes.ownerUserId, ownerId)));
    if (!quote) throw missing();
    if (quote.expiresAt <= now) throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    const registry = getModelRegistryEntry(quote.modelCode);
    const [catalogModel] = registry
      ? await tx
          .select()
          .from(generationModelCatalog)
          .where(
            and(
              eq(generationModelCatalog.code, quote.modelCode),
              eq(generationModelCatalog.version, quote.modelVersion),
              eq(generationModelCatalog.active, true),
              eq(generationModelCatalog.enabled, true),
            ),
          )
          .limit(1)
      : [];
    const submitCaps: ModelCapabilities = {
      ...(registry?.capabilities ?? {}),
      ...(catalogModel?.capabilities ?? {}),
    };
    const expectedProviderMode =
      (quote.kind === "llm" ? getLlmProviderMode() === "live" : getGenerationProviderMode() === "live")
        ? (catalogModel?.provider || registry?.provider || "mock")
        : "mock";
    let submitVideoRefSeconds = 0;
    if (submitCaps.chargesVideoReferenceSeconds && quote.parameters.videoReferenceIds?.length) {
      const refVideos = await tx.select({ durationMs: storedImages.durationMs }).from(storedImages)
        .where(and(inArray(storedImages.id, quote.parameters.videoReferenceIds), eq(storedImages.universeId, quote.universeId), eq(storedImages.ownerUserId, ownerId)));
      submitVideoRefSeconds = refVideos.reduce(
        (sum, row) => sum + Math.max(1, Math.ceil((row.durationMs ?? 5000) / 1000)),
        0,
      );
    }
    const recomputedCredits = quote.parameters.feature === "auto-caption"
      ? Math.max(1, Math.ceil((quote.parameters.durationMs ?? 0) / 60000)) * (catalogModel?.credits ?? 1)
      : generationCreditCost(quote.modelCode, quote.parameters.text ?? quote.parameters.prompt, catalogModel?.credits, {
          durationSeconds: quote.durationSeconds ?? quote.parameters.durationSeconds,
          videoReferenceSeconds: submitVideoRefSeconds,
          resolution: quote.parameters.resolution ?? submitCaps.resolution,
          generateAudio: quote.parameters.generateAudio,
          capabilities: submitCaps,
          dialogueInputs: quote.parameters.dialogueInputs,
          catalogUnitCostMicroUsd: catalogModel?.estimatedCostMicroUsd,
        });
    if (
      !registry
      || !catalogModel
      || recomputedCredits !== quote.credits
      || registry.kind !== quote.kind
      || quote.providerMode !== expectedProviderMode
    ) {
      throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    }
    const targetProvider = (catalogModel.provider || registry.provider) as ActiveAiProvider;
    const targetProviderCfg = await getEffectiveProviderConfig(tx, targetProvider);
    if (!targetProviderCfg.enabled) {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
    const [usedQuote] = await tx
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(eq(generationJobs.quoteId, quote.id));
    if (usedQuote) throw new ApiError(409, "QUOTE_USED", "errors.quoteUsed");

    const baseRefs = quote.referenceIds?.length
      ? quote.referenceIds
      : quote.referenceId
        ? [quote.referenceId]
        : [];
    const refIds = [
      ...new Set([
        ...baseRefs,
        ...(quote.endReferenceId ? [quote.endReferenceId] : []),
        ...(quote.parameters.inpaintMaskAssetId ? [quote.parameters.inpaintMaskAssetId] : []),
      ]),
    ];
    const extraVideoRefIds = [...new Set(quote.parameters.videoReferenceIds ?? [])];
    const extraAudioRefIds = [...new Set(quote.parameters.audioReferenceIds ?? [])];
    const live = quote.providerMode !== "mock";
    moderationMode(live);
    await assertRestrictedMediaInputs(tx, ownerId, quote.universeId, quote.modelCode, [
      ...refIds, ...[quote.audioReferenceId, quote.videoReferenceId].filter((id): id is string => Boolean(id)),
      ...extraVideoRefIds, ...extraAudioRefIds,
    ], live, quote.kind === "video" && Boolean(quote.audioReferenceId || quote.videoReferenceId || extraAudioRefIds.length || extraVideoRefIds.length));
    await assertPermittedVoiceIds(tx, quote.universeId, [quote.parameters.voiceProfileCode,
      ...(quote.parameters.dialogueInputs?.map((line) => line.voiceId) ?? [])], live);
    await requireGenerationProject(
      tx,
      ownerId,
      quote.universeId,
      refIds,
      quote.audioReferenceId,
      quote.videoReferenceId,
      quote.modelCode !== "video-lipsync" && quote.kind !== "audio",
      quote.modelCode === "audio-isolation",
    );
    if (extraVideoRefIds.length > 0) {
      const foundVideos = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, extraVideoRefIds),
            eq(storedImages.ownerUserId, ownerId),
            eq(storedImages.universeId, quote.universeId),
            eq(storedImages.assetType, "video"),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        );
      if (foundVideos.length !== extraVideoRefIds.length) throw missing();
    }
    if (extraAudioRefIds.length > 0) {
      const foundAudios = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            inArray(storedImages.id, extraAudioRefIds),
            eq(storedImages.ownerUserId, ownerId),
            eq(storedImages.universeId, quote.universeId),
            eq(storedImages.assetType, "audio"),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        );
      if (foundAudios.length !== extraAudioRefIds.length) throw missing();
    }
    const { limits, periodStart } = await readEffectivePlan(tx, ownerId, now);
    await enforceAccountCapacity(tx, ownerId, limits);
    enforceGenerationFeature(limits, registry.kind, quote.modelCode, quote.parameters.feature, quote.shotId);

    if (quote.taskInput && quote.parameters.storyId) {
      const [story] = await tx.select({ id: stories.id }).from(stories).where(and(
        eq(stories.id, quote.parameters.storyId), eq(stories.universeId, quote.universeId), isNull(stories.deletedAt)));
      if (!story) throw missing();
      if (quote.providerMode !== "mock" && !quote.providerConsentVersion) {
        throw new ApiError(422, "PROVIDER_CONSENT_REQUIRED", "errors.providerConsentRequired");
      }
      if (quote.parameters.feature === "auto-caption") {
        const task = captionTaskSchema.parse(quote.taskInput);
        const [timeline] = await tx.select({ revision: storyTimelines.revision }).from(storyTimelines).where(eq(storyTimelines.storyId, story.id));
        if (timeline?.revision !== task.revision) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
      }
      if (quote.kind === "llm") {
        const [{ used }] = await tx.select({ used: count() }).from(scenes)
          .where(and(eq(scenes.storyId, story.id), isNull(scenes.deletedAt)));
        if (used >= limits.scenes) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
        const calls = await countMonthlyLlmUsage(tx, ownerId, resolveCurrentMonthlyWindow(periodStart, now).start);
        if (calls >= limits.monthlyLlmCalls) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
    }
    const modelCap = limits.modelMonthlyCaps?.[quote.modelCode];
    if (typeof modelCap === "number") {
      const start = resolveCurrentMonthlyWindow(periodStart, now).start;
      const usageMap = await readModelMonthlyUsage(tx, ownerId, start);
      if (resolveEffectiveModelMonthlyUsage(quote.modelCode, limits, usageMap) >= modelCap) {
        throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
      }
    }

    const [{ active }] = await tx
      .select({ active: count() })
      .from(generationJobs)
      .where(and(eq(generationJobs.ownerUserId, ownerId), inArray(generationJobs.status, activeStatuses)));
    if (active >= limits.jobs) throw new ApiError(429, "JOB_LIMIT_REACHED", "errors.jobLimit", 2);
    if (quote.parameters.dialogueId) {
      const [line] = await tx.select({ revision: dialogueLines.revision }).from(dialogueLines)
        .innerJoin(stories, eq(stories.id, dialogueLines.storyId))
        .where(and(eq(dialogueLines.id, quote.parameters.dialogueId), eq(stories.universeId, quote.universeId), isNull(stories.deletedAt)));
      if (!line || line.revision !== quote.parameters.dialogueRevision) throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    }
    await acknowledgeShotQuote(tx, quote, input.acknowledgedWarningIds, limits.advancedContinuity);
    if (quote.parameters.preflightWarnings?.some((warning) => !input.acknowledgedWarningIds.includes(warning.id))) {
      throw new ApiError(422, "CONTINUITY_WARNING", "errors.validation");
    }
    const structuredTask = quote.taskInput !== null && (quote.kind === "llm" || quote.parameters.feature === "auto-caption");
    if (!structuredTask && quote.kind !== "image" && quote.kind !== "audio" && quote.kind !== "video") {
      throw new ApiError(400, "UNSUPPORTED_KIND", "errors.validation");
    }
    const providerBudget = quote.providerMode !== "mock" ? quote.estimatedProviderCost : null;
    if (quote.providerMode !== "mock" && (!providerBudget || providerBudget <= 0)) {
      throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    }
    const [job] = await tx
      .insert(generationJobs)
      .values({
        provider: quote.providerMode,
        modelCode: quote.modelCode,
        modelVersion: quote.modelVersion,
        estimatedPriceMicroUsd: providerBudget,
        providerBudget,
        priority: limits.priorityQueue ? 1 : 0,
        ownerUserId: ownerId,
        universeId: quote.universeId,
        quoteId: quote.id,
        idempotencyKey: key,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: generationJobs.id, status: generationJobs.status });
    if (providerBudget !== null && isActiveAiProvider(quote.providerMode)) {
      await reserveProviderSpend(tx, {
        provider: quote.providerMode,
        jobId: job.id,
        ownerUserId: ownerId,
        feature: quote.parameters.feature ?? quote.kind,
        modelCode: quote.modelCode,
        modelVersion: quote.modelVersion,
        estimatedMicroUsd: providerBudget,
        now,
      });
    }
    const submitProviderAvailability = quote.kind === "video" && !submitCaps.allowWelcomeCredits
      ? await getProviderAvailabilityMap(tx)
      : null;
    const allowSubmitFallbackWelcome =
      submitProviderAvailability !== null
      && isExplorerFallbackVideoActive(quote.modelCode, submitProviderAvailability);
    const excludeWelcome =
      quote.parameters.feature === "auto-caption"
      || (quote.kind === "video" && !submitCaps.allowWelcomeCredits && !allowSubmitFallbackWelcome);
    await reserveCredits(
      tx,
      ownerId,
      job.id,
      quote.credits,
      now,
      quote.kind === "video" && !limits.standardVideo,
      excludeWelcome,
    );
    if (!structuredTask) await reserveImageBytes(
      tx,
      ownerId,
      quote.universeId,
      quote.estimatedStorageBytes,
      limits,
      job.id,
      registry.kind === "llm" ? "image" : registry.kind,
      quote.providerMode,
    );
    await tx.insert(generationOutbox).values({ jobId: job.id });
    return jobAccepted(job.id, job.status, quote.credits);
  });
}

const jobFields = {
  id: generationJobs.id,
  universeId: generationJobs.universeId,
  status: generationJobs.status,
  modelCode: generationQuotes.modelCode,
  storyId: sql<string | null>`${generationQuotes.parameters}->>'storyId'`,
  characterVersionId: sql<string | null>`${generationQuotes.parameters}->>'characterVersionId'`,
  targetSlot: sql<string | null>`${generationQuotes.parameters}->>'targetSlot'`,
  feature: sql<string | null>`${generationQuotes.parameters}->>'feature'`,
  providerMode: generationQuotes.providerMode,
  creditAmount: sql<number>`case when ${generationQuotes.parameters}->>'feature' = 'visual-consistency' then 0 else ${generationQuotes.credits} end`.mapWith(Number),
  cancelRequestedAt: generationJobs.cancelRequestedAt,
  errorCode: generationJobs.errorCode,
  createdAt: generationJobs.createdAt,
  updatedAt: generationJobs.updatedAt,
  assetId: storedImages.id,
  approvedAt: storedImages.approvedAt,
  reservationState: creditReservations.state,
  generatedVoiceId: sql<string | null>`${generationJobs.result}->>'generatedVoiceId'`,
};

type JobRow = { assetId: string | null; creditAmount: number; reservationState: string | null; providerMode: string };

function publicJob<T extends JobRow>(row: T) {
  const { reservationState, providerMode, ...publicFields } = row;
  return {
    ...publicFields,
    creditsReserved: reservationState === "RESERVED" ? row.creditAmount : 0,
    provider: jobProviderEnum.parse(providerMode),
    modelDisplayName: getModelRegistryEntry(
      (publicFields as { modelCode?: string }).modelCode ?? "",
    )?.displayName ?? null,
  };
}

function selectJobs(db: Database) {
  return db
    .select(jobFields)
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .leftJoin(storedImages, and(eq(storedImages.generationJobId, generationJobs.id), isNotNull(storedImages.readyAt)))
    .leftJoin(creditReservations, eq(creditReservations.jobId, generationJobs.id));
}

export async function getJob(db: Database, ownerId: string, id: string) {
  const [job] = await selectJobs(db)
    .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.id, id)))
    .limit(1);
  if (!job) throw missing();
  const [record] = await db.select({ result: generationJobs.result }).from(generationJobs)
    .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.id, id)));
  return { ...publicJob(job), result: record?.result ?? null };
}

export async function listJobs(db: Database, ownerId: string, page: z.infer<typeof pageInput>) {
  const baseWhere = and(
    eq(generationJobs.ownerUserId, ownerId),
    page.universeId ? eq(generationJobs.universeId, page.universeId) : undefined,
    page.characterVersionId ? sql`${generationQuotes.parameters}->>'characterVersionId' = ${page.characterVersionId}` : undefined,
    page.storyId ? sql`${generationQuotes.parameters}->>'storyId' = ${page.storyId}` : undefined,
  );
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: count() })
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(baseWhere);
  const totalPages = Math.max(1, Math.ceil(total / page.limit));
  const useCursor = Boolean(page.cursor && !page.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, page.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * page.limit;

  const items = await selectJobs(db)
    .where(
      and(
        baseWhere,
        useCursor && page.cursor
          ? sql`(${generationJobs.createdAt}, ${generationJobs.id}) < (
              SELECT created_at, id FROM generation_jobs WHERE owner_user_id = ${ownerId} AND id = ${page.cursor}
            )`
          : undefined,
      ),
    )
    .orderBy(desc(generationJobs.createdAt), desc(generationJobs.id))
    .limit(page.limit + 1)
    .offset(offset);
  return {
    items: items.slice(0, page.limit).map(publicJob),
    nextCursor: items.length > page.limit ? items[page.limit - 1].id : null,
    total,
    page: currentPage,
    totalPages,
    limit: page.limit,
  };
}

export async function releaseGeneration(
  tx: Transaction,
  ownerId: string,
  id: string,
  status: "FAILED" | "CANCELLED",
  now: Date,
  errorCode: string | null,
) {
  await settleCredits(tx, ownerId, id, "RELEASE", now);
  await settleProviderSpendForJob(tx, id, "RELEASED", { now });
  await tx.delete(storedImages).where(and(eq(storedImages.generationJobId, id), isNull(storedImages.readyAt)));
  await tx
    .update(generationJobs)
    .set({ status, leaseUntil: null, attemptToken: null, errorCode, updatedAt: now })
    .where(eq(generationJobs.id, id));
}

export async function requestCancellation(db: Database, ownerId: string, id: string, now = new Date()) {
  await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [job] = await tx
      .select({
        status: generationJobs.status,
        providerState: generationJobs.providerState,
        providerEndpoint: generationJobs.providerEndpoint,
        providerRequestId: generationJobs.providerRequestId,
      })
      .from(generationJobs)
      .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.id, id)))
      .for("update");
    if (!job) throw missing();
    if (job.providerState === "SUBMITTING" && !job.providerRequestId) {
      throw new ApiError(409, "PROVIDER_JOB_CANNOT_CANCEL", "errors.providerCancelUnavailable");
    }
    if (job.providerState !== "NOT_SUBMITTED" && !job.providerRequestId) {
      throw new ApiError(409, "PROVIDER_JOB_CANNOT_CANCEL", "errors.providerCancelUnavailable");
    }
    if (job.providerState === "NOT_SUBMITTED" && job.status === "QUEUED") {
      await releaseGeneration(tx, ownerId, id, "CANCELLED", now, null);
    } else if (!terminalStatuses.has(job.status)) {
      await tx.update(generationJobs).set({ cancelRequestedAt: now, updatedAt: now }).where(eq(generationJobs.id, id));
    }
  });
  return getJob(db, ownerId, id);
}
