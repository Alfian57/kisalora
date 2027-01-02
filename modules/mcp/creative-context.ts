import "server-only";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { storedImages, stories } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import {
  applyModelPromptSkill,
  ORGANIC_REALISM_DIRECTIVE,
  type ModelPromptFamily,
} from "@/modules/ai/model-prompt-skills";
import { compilePromptWithHarness, estimatePromptTokens } from "@/modules/ai/prompt-harness";
import { retrieveUniverseContext } from "@/modules/ai/rag";
import { generationPricingEstimate } from "@/modules/generation/contracts";
import {
  getModelRegistryEntry,
  getProviderDisplayName,
  type ActiveAiProvider,
  type ModelCapabilities,
  type ModelKind,
} from "@/modules/generation/model-registry";
import {
  applyProviderFallbacksToPlanLimits,
  getProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { videoPreflight } from "@/modules/generation/video-preflight";
import { isModelAllowedForPlan } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { shotContinuity } from "@/modules/story/continuity";
import { scanProviderFilterRisk } from "@/modules/story/provider-filter-safety";
import { normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { getUniverse } from "@/modules/universe/service";

const uuid = z.uuid();

export const groundedCreativeContextInput = z.strictObject({
  universeId: uuid,
  storyId: uuid.optional(),
  sceneId: uuid.optional(),
  shotId: uuid.optional(),
  characterVersionIds: z.array(uuid).max(6).optional(),
  locationVersionId: uuid.optional(),
  targetModelCode: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(["image", "video", "audio", "llm"]).optional(),
  draftPrompt: z.string().trim().max(2000).optional(),
  videoInputMode: z
    .enum(["start_frame", "start_end_frame", "reference_ingredients", "multi_angle_sequence", "text_only"])
    .optional(),
  organicRealism: z.boolean().optional(),
  durationSeconds: z.number().int().min(1).max(60).optional(),
  hasVideoReference: z.boolean().optional(),
});

export type GroundedCreativeContextInput = z.infer<typeof groundedCreativeContextInput>;

export const mediaPreflightInput = z.strictObject({
  universeId: uuid,
  shotId: uuid.optional(),
  kind: z.enum(["image", "video", "audio"]),
  modelCode: z.string().trim().min(1).max(40),
  prompt: z.string().trim().max(4000).optional(),
  text: z.string().trim().max(4000).optional(),
  referenceVersionIds: z.array(uuid).max(14).default([]),
  endReferenceId: uuid.nullable().optional(),
  videoReferenceId: uuid.nullable().optional(),
  audioReferenceId: uuid.nullable().optional(),
  durationSeconds: z.number().int().min(1).max(60).optional(),
  resolution: z.string().trim().max(24).optional(),
  generateAudio: z.boolean().optional(),
  videoInputMode: z
    .enum(["start_frame", "start_end_frame", "reference_ingredients", "multi_angle_sequence", "text_only"])
    .optional(),
});

export type MediaPreflightInput = z.infer<typeof mediaPreflightInput>;

export type ModelSkillGuidance = {
  modelCode: string;
  displayName: string;
  provider: ActiveAiProvider;
  providerName: string;
  providerEnabled: boolean;
  catalogEnabled: boolean;
  kind: ModelKind;
  credits: number;
  flatPerGeneration: boolean;
  promptFamily: ModelPromptFamily;
  prefixDirective: string;
  extraNegativeTokens: string[];
  organicRealismDirective: string;
  capabilities: {
    minReferences: number;
    maxReferences: number;
    maxInputChars?: number;
    durationSeconds?: number;
    durationSpec?: ModelCapabilities["durationSpec"];
    supportedAspectRatios?: ModelCapabilities["supportedAspectRatios"];
    supportedResolutions?: readonly string[];
    endFrameParam?: ModelCapabilities["endFrameParam"];
    supportsVideoReference: boolean;
    supportsNativeAudio: boolean;
    supportsNegativePrompt: boolean;
    supportsMaskInpaint: boolean;
  };
};

/**
 * Deterministic 0-credit, 0-server-LLM creative grounding package for MCP clients ("Bring Your Own Brain").
 * Returns structured universe RAG, approved character/location references, continuity state,
 * target model prompt-skill grammar, and optional compiled prompt preview so the user's own LLM
 * can author scenes and prompts directly without calling Kisalora server LLMs.
 */
export async function buildGroundedCreativeContext(
  actorId: string,
  input: GroundedCreativeContextInput,
) {
  const project = await getUniverse(actorId, input.universeId);
  const db = getDatabase();

  if (input.storyId) {
    const [storyRow] = await db
      .select({ id: stories.id })
      .from(stories)
      .where(
        and(
          eq(stories.id, input.storyId),
          eq(stories.universeId, input.universeId),
          isNull(stories.deletedAt),
        ),
      )
      .limit(1);
    if (!storyRow) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
  }

  const [rag, availability, activeModels] = await Promise.all([
    retrieveUniverseContext(db, {
      universeId: input.universeId,
      userPrompt: input.draftPrompt,
      storyId: input.storyId ?? null,
      sceneId: input.sceneId ?? null,
      shotId: input.shotId ?? null,
      characterVersionIds: input.characterVersionIds,
      locationVersionId: input.locationVersionId ?? null,
      kind: input.kind,
      videoInputMode: input.videoInputMode,
    }),
    getProviderAvailabilityMap(db),
    listModels(db),
  ]);

  const activeByCode = new Map(activeModels.map((m) => [m.code, m]));
  let modelGuidance: ModelSkillGuidance | null = null;
  let resolvedKind: ModelKind = input.kind ?? "image";

  if (input.targetModelCode) {
    const reg = getModelRegistryEntry(input.targetModelCode);
    if (!reg) {
      throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    }
    resolvedKind = reg.kind;
    const skill = applyModelPromptSkill({
      modelCode: reg.code,
      kind: reg.kind,
      organicRealism: input.organicRealism,
      durationSeconds: input.durationSeconds,
      hasVideoReference: input.hasVideoReference,
    });
    const liveRow = activeByCode.get(reg.code);
    modelGuidance = {
      modelCode: reg.code,
      displayName: liveRow?.displayName ?? reg.displayName,
      provider: reg.provider,
      providerName: getProviderDisplayName(reg.provider),
      providerEnabled: availability[reg.provider] !== false,
      catalogEnabled: Boolean(liveRow),
      kind: reg.kind,
      credits: liveRow?.credits ?? reg.credits,
      flatPerGeneration: Boolean(reg.capabilities.flatPerGeneration),
      promptFamily: skill.family,
      prefixDirective: skill.prefixDirective,
      extraNegativeTokens: skill.extraNegativeTokens,
      organicRealismDirective: ORGANIC_REALISM_DIRECTIVE,
      capabilities: {
        minReferences: reg.capabilities.minReferences ?? 0,
        maxReferences: reg.capabilities.maxReferences ?? 0,
        maxInputChars: reg.capabilities.maxInputChars,
        durationSeconds: reg.capabilities.durationSeconds,
        durationSpec: reg.capabilities.durationSpec,
        supportedAspectRatios: reg.capabilities.supportedAspectRatios,
        supportedResolutions: reg.capabilities.supportedResolutions,
        endFrameParam: reg.capabilities.endFrameParam,
        supportsVideoReference: Boolean(reg.capabilities.supportsVideoReference),
        supportsNativeAudio: Boolean(reg.capabilities.supportsNativeAudio),
        supportsNegativePrompt: reg.capabilities.supportsNegativePrompt !== false,
        supportsMaskInpaint: Boolean(reg.capabilities.supportsMaskInpaint),
      },
    };
  }

  let promptPreview: {
    compiledPrompt: string;
    negativePrompt: string;
    estimatedTokens: number;
    filterRisk: ReturnType<typeof scanProviderFilterRisk>;
  } | null = null;

  if (input.draftPrompt?.trim()) {
    const compiled = compilePromptWithHarness({
      feature: input.shotId ? "shot" : input.sceneId || input.storyId ? "scene" : "general",
      kind: resolvedKind,
      modelCode: modelGuidance?.modelCode,
      userPrompt: input.draftPrompt,
      context: rag,
      maxLength: modelGuidance?.capabilities.maxInputChars ?? 2_400,
      supportsNegativePrompt: modelGuidance?.capabilities.supportsNegativePrompt ?? true,
      videoInputMode: input.videoInputMode,
      organicRealism: input.organicRealism,
      durationSeconds: input.durationSeconds,
      hasVideoReference: input.hasVideoReference,
    });
    promptPreview = {
      compiledPrompt: compiled.compiledPrompt,
      negativePrompt: compiled.negativePrompt,
      estimatedTokens: estimatePromptTokens(compiled.compiledPrompt),
      filterRisk: scanProviderFilterRisk(compiled.compiledPrompt),
    };
  }

  const creativeConfig = normalizeCreativeConfig(project.creativeConfig);

  return {
    byobMode: {
      serverLlmUsed: false,
      creditsCharged: 0,
      guidance:
        "Use your own client LLM to plan scenes and refine prompts from this grounded context, then call commit_authored_scene (0 credits) or create_generation_quote for media.",
    },
    universe: {
      id: project.id,
      name: rag.universeName,
      genre: rag.universeGenre,
      projectLanguage: rag.projectLanguage,
      visualStyleDirective: rag.visualStyleDirective ?? "",
      imageEngineLock: creativeConfig.imageEngineLock,
      masterStyleAssetId: creativeConfig.masterStyleAssetId ?? null,
    },
    style: rag.style ?? null,
    storySummary: rag.storySummary ?? null,
    continuityAnchor: rag.continuityAnchor ?? null,
    previousTailFrameId: rag.previousTailFrameId ?? null,
    previousBeats: rag.previousBeats,
    characters: rag.characters,
    locations: rag.locations,
    props: rag.props,
    worldLore: rag.worldLore,
    recommendedReferenceAssetIds: rag.recommendedReferenceAssetIds,
    recommendedReferences: rag.recommendedReferences ?? [],
    modelGuidance,
    promptPreview,
  };
}

/**
 * Deterministic 0-credit dry-run preflight for image/video/audio generation before creating a quote.
 * Surfaces all anti-slop warnings, safety filter risks, plan/provider blocks, and exact credit estimates.
 */
export async function runMediaPreflightDryRun(
  actorId: string,
  input: MediaPreflightInput,
) {
  const project = await getUniverse(actorId, input.universeId);
  const db = getDatabase();
  const reg = getModelRegistryEntry(input.modelCode);
  if (!reg || reg.kind !== input.kind) {
    throw new ApiError(400, "INVALID_MODEL", "errors.validation");
  }

  const [availability, activeModels] = await Promise.all([
    getProviderAvailabilityMap(db),
    listModels(db),
  ]);
  const providerEnabled = availability[reg.provider] !== false;
  const catalogEntry = activeModels.find((m) => m.code === reg.code);
  const catalogEnabled = Boolean(catalogEntry);

  const direction = (input.prompt ?? input.text ?? "").trim();
  const filterRisk = scanProviderFilterRisk(direction);
  const pricing = generationPricingEstimate(reg.code, direction, catalogEntry?.credits ?? reg.credits, {
    durationSeconds: input.durationSeconds,
    resolution: input.resolution,
    generateAudio: input.generateAudio,
    capabilities: catalogEntry?.capabilities ?? reg.capabilities,
  });

  const creativeConfig = normalizeCreativeConfig(project.creativeConfig);

  const txResult = await db.transaction(async (tx) => {
    const plan = await readEffectivePlan(tx, project.ownerUserId);
    const effectiveLimits = applyProviderFallbacksToPlanLimits(plan.limits, availability);
    const allowedByPlan = isModelAllowedForPlan(effectiveLimits, reg.code);

    const capabilities = catalogEntry?.capabilities ?? reg.capabilities;
    const minRefs = capabilities.minReferences ?? 0;
    const maxRefs = capabilities.maxReferences ?? 0;
    let blockingError: { code: string; status: number } | null = null;
    let warnings: Awaited<ReturnType<typeof videoPreflight>> = [];

    if (
      input.referenceVersionIds.length < minRefs
      || input.referenceVersionIds.length > maxRefs
      || (input.endReferenceId && !capabilities.endFrameParam)
      || (input.videoReferenceId && !capabilities.requiresVideoInput && !capabilities.supportsVideoReference)
    ) {
      return {
        planCode: plan.code,
        allowedByPlan,
        warnings,
        blockingError: { code: "INVALID_REFERENCE", status: 422 },
      };
    }

    const imageRefIds = [
      ...new Set([
        ...input.referenceVersionIds,
        ...(input.endReferenceId ? [input.endReferenceId] : []),
      ]),
    ];
    if (imageRefIds.length > 0) {
      const ownedApproved = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.universeId, project.id),
            eq(storedImages.ownerUserId, project.ownerUserId),
            eq(storedImages.assetType, "image"),
            inArray(storedImages.id, imageRefIds),
            isNotNull(storedImages.readyAt),
            isNotNull(storedImages.approvedAt),
            isNull(storedImages.archivedAt),
          ),
        );
      if (ownedApproved.length !== imageRefIds.length) {
        return {
          planCode: plan.code,
          allowedByPlan,
          warnings,
          blockingError: { code: "INVALID_REFERENCE", status: 422 },
        };
      }
    }
    if (input.videoReferenceId) {
      const [foundVideo] = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.id, input.videoReferenceId),
            eq(storedImages.universeId, project.id),
            eq(storedImages.ownerUserId, project.ownerUserId),
            eq(storedImages.assetType, "video"),
            isNotNull(storedImages.readyAt),
            isNull(storedImages.archivedAt),
          ),
        )
        .limit(1);
      if (!foundVideo) {
        return {
          planCode: plan.code,
          allowedByPlan,
          warnings,
          blockingError: { code: "INVALID_REFERENCE", status: 422 },
        };
      }
    }
    if (input.audioReferenceId) {
      const requireApprovedAudio = reg.code !== "video-lipsync" && reg.kind !== "audio";
      const allowVideoAsAudio = reg.code === "audio-isolation";
      const [foundAudio] = await tx
        .select({ id: storedImages.id })
        .from(storedImages)
        .where(
          and(
            eq(storedImages.id, input.audioReferenceId),
            eq(storedImages.universeId, project.id),
            eq(storedImages.ownerUserId, project.ownerUserId),
            allowVideoAsAudio
              ? inArray(storedImages.assetType, ["audio", "video"])
              : eq(storedImages.assetType, "audio"),
            isNotNull(storedImages.readyAt),
            ...(requireApprovedAudio ? [isNotNull(storedImages.approvedAt)] : []),
            isNull(storedImages.archivedAt),
          ),
        )
        .limit(1);
      if (!foundAudio) {
        return {
          planCode: plan.code,
          allowedByPlan,
          warnings,
          blockingError: { code: "INVALID_REFERENCE", status: 422 },
        };
      }
    }

    const shotCtx = input.shotId && input.kind !== "audio"
      ? await shotContinuity(tx, project.ownerUserId, project.id, input.shotId, effectiveLimits.advancedContinuity)
      : null;

    try {
      warnings = await videoPreflight(tx, {
        ownerId: project.ownerUserId,
        universeId: project.id,
        kind: input.kind,
        modelCode: reg.code,
        refs: input.referenceVersionIds,
        endId: input.endReferenceId ?? null,
        audioId: input.audioReferenceId ?? null,
        videoId: input.videoReferenceId ?? null,
        durationSeconds: input.durationSeconds,
        resolution: input.resolution,
        nativeAudio: input.generateAudio,
        videoInputMode: input.videoInputMode,
        direction,
        context: shotCtx,
        imageEngineLock: creativeConfig.imageEngineLock,
        providerAvailability: availability,
        locationInfo: shotCtx?.location
          ? {
              description: shotCtx.location.description,
              details: shotCtx.location.details as Record<string, unknown>,
              spatialStage: shotCtx.location.details?.spatialStage,
            }
          : null,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        blockingError = { code: err.code, status: err.status };
      } else {
        throw err;
      }
    }

    return {
      planCode: plan.code,
      allowedByPlan,
      warnings,
      blockingError,
    };
  });

  if (!providerEnabled && !txResult.blockingError) {
    txResult.blockingError = { code: "PROVIDER_DISABLED", status: 503 };
  } else if (!catalogEnabled && !txResult.blockingError) {
    txResult.blockingError = { code: "MODEL_DISABLED", status: 503 };
  } else if (!txResult.allowedByPlan && !txResult.blockingError) {
    txResult.blockingError = { code: "PLAN_LIMIT_REACHED", status: 403 };
  }

  return {
    allowed: txResult.blockingError === null,
    blockingError: txResult.blockingError,
    modelCode: reg.code,
    displayName: catalogEntry?.displayName ?? reg.displayName,
    provider: reg.provider,
    providerName: getProviderDisplayName(reg.provider),
    providerEnabled,
    catalogEnabled,
    planCode: txResult.planCode,
    allowedByPlan: txResult.allowedByPlan,
    estimatedCredits: pricing.credits,
    estimatedCostMicroUsd: pricing.estimatedCostMicroUsd,
    warnings: txResult.warnings,
    filterRisk,
    creditsCharged: 0,
  };
}
