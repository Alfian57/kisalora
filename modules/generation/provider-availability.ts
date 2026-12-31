import type { Database, Transaction } from "@/db/connect";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import type { Plan, PlanLimits } from "@/modules/plans/catalog";
import { configuredModelCost } from "./budget";
import { listCachedEnabledModelRows } from "./catalog-cache";
import { modelPermittedByContentPolicy } from "./content-policy";
import {
  activeAiProviders,
  getModelRegistryEntry,
  type ActiveAiProvider,
  type ModelCapabilities,
  type ModelKind,
  type ModelTier,
} from "./model-registry";
import {
  getEffectiveProviderConfig,
  listEffectiveProviderConfigs,
} from "./providers/config-store";
import { getLlmProviderMode } from "./providers/llm";

export type ProviderAvailabilityMap = Record<ActiveAiProvider, boolean>;

export type AiCapabilityFlags = {
  image: boolean;
  video: boolean;
  llm: boolean;
  audio: boolean;
  maskInpaint: boolean;
  lipSync: boolean;
  autoCaption: boolean;
  voiceDesign: boolean;
  dialogueTts: boolean;
  dialogueBatch: boolean;
  audioIsolation: boolean;
  visionLlm: boolean;
  promptExpand: boolean;
};

export type ResolvedAvailableModel = {
  code: string;
  version: number;
  kind: ModelKind;
  displayName: string;
  provider: ActiveAiProvider;
  endpoint: string;
  tier: ModelTier;
  credits: number;
  estimatedCostMicroUsd: number;
  capabilities: ModelCapabilities;
};

export type EffectiveAvailableModel = ResolvedAvailableModel;

export const EXPLORER_FALLBACK_VIDEO_MODEL = "video-happywan-draft";

export const DEFAULT_VIDEO_DRAFT_PRIORITY = [
  "video-preview-4s",
  "video-happywan-draft",
  "video-omni-flash",
  "video-wan-standard",
  "video-veo-fast-8s",
  "video-veo-pro-8s",
] as const;

export const DEFAULT_VIDEO_AUTO_CHUNK_PRIORITY = [
  "video-happywan-draft",
  "video-wan-standard",
  "video-omni-flash",
  "video-veo-fast-8s",
  "video-veo-pro-8s",
  "video-preview-4s",
] as const;

export const DEFAULT_MASK_INPAINT_PRIORITY = [
  "image-nano-banana-3",
  "image-wan-pro",
] as const;

export const DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY = [
  "llm-qwen-flash",
  "llm-gemini-flash-lite",
  "llm-qwen-plus",
  "llm-gemini-flash",
  "llm-qwen-max",
  "llm-gemini-pro",
] as const;

export const DEFAULT_VISION_LLM_PRIORITY = [
  "llm-gemini-flash-lite",
  "llm-qwen-flash",
  "llm-qwen-plus",
  "llm-gemini-flash",
  "llm-qwen-max",
  "llm-gemini-pro",
] as const;

export const DEFAULT_QA_VISION_LLM_PRIORITY = [
  "llm-gemini-flash",
  "llm-qwen-plus",
  "llm-qwen-flash",
  "llm-qwen-max",
  "llm-gemini-flash-lite",
  "llm-gemini-pro",
] as const;

export const DEFAULT_SUPPORT_LLM_PRIORITY = [
  "llm-qwen-flash",
  "llm-gemini-flash-lite",
  "llm-qwen-plus",
  "llm-gemini-flash",
  "llm-qwen-max",
  "llm-gemini-pro",
] as const;

export function buildProviderAvailabilityMap(
  configs: ReadonlyArray<{ provider: ActiveAiProvider; enabled: boolean }>,
): ProviderAvailabilityMap {
  const map: ProviderAvailabilityMap = {
    elevenlabs: true,
    vertex: true,
    alibaba: true,
  };
  for (const cfg of configs) {
    map[cfg.provider] = cfg.enabled;
  }
  return map;
}

export function splitProvidersByStatus(map: ProviderAvailabilityMap): {
  enabledProviders: ActiveAiProvider[];
  disabledProviders: ActiveAiProvider[];
} {
  const enabledProviders: ActiveAiProvider[] = [];
  const disabledProviders: ActiveAiProvider[] = [];
  for (const provider of activeAiProviders) {
    if (map[provider]) enabledProviders.push(provider);
    else disabledProviders.push(provider);
  }
  return { enabledProviders, disabledProviders };
}

export async function getProviderAvailabilityMap(
  db: Database | Transaction,
): Promise<ProviderAvailabilityMap> {
  const configs = await listEffectiveProviderConfigs(db);
  return buildProviderAvailabilityMap(configs);
}

/**
 * Fail-closed guard enforcing `ai_provider_configs.enabled` in BOTH mock and live modes.
 */
export async function assertProviderEnabled(
  db: Database | Transaction,
  provider: ActiveAiProvider,
): Promise<Awaited<ReturnType<typeof getEffectiveProviderConfig>>> {
  const cfg = await getEffectiveProviderConfig(db, provider);
  if (!cfg.enabled) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }
  return cfg;
}

/**
 * Applies automatic Explorer video fallback (Option B):
 * When Google Vertex AI is disabled while Alibaba Cloud is enabled, any plan that
 * includes `video-preview-4s` (Vertex) and `standardVideo: true` automatically receives
 * `video-happywan-draft` (Alibaba 480p @ 10 cr/s) inheriting `video-preview-4s`'s monthly cap
 * if not already explicitly allowed.
 */
export function applyProviderFallbacksToPlanLimits(
  limits: PlanLimits,
  availability: ProviderAvailabilityMap,
): PlanLimits {
  if (
    availability.vertex
    || !availability.alibaba
    || !limits.standardVideo
    || !limits.allowedModelCodes.includes("video-preview-4s")
    || limits.allowedModelCodes.includes(EXPLORER_FALLBACK_VIDEO_MODEL)
  ) {
    return limits;
  }

  const nextCaps = { ...(limits.modelMonthlyCaps ?? {}) };
  if (
    typeof nextCaps["video-preview-4s"] === "number"
    && nextCaps[EXPLORER_FALLBACK_VIDEO_MODEL] === undefined
  ) {
    nextCaps[EXPLORER_FALLBACK_VIDEO_MODEL] = nextCaps["video-preview-4s"];
  }

  return {
    ...limits,
    allowedModelCodes: [...limits.allowedModelCodes, EXPLORER_FALLBACK_VIDEO_MODEL],
    modelMonthlyCaps: nextCaps,
  };
}

export function applyProviderFallbacksToPlans<T extends Pick<Plan, "limits">>(
  catalog: readonly T[],
  availability: ProviderAvailabilityMap,
): T[] {
  return catalog.map((plan) => ({
    ...plan,
    limits: applyProviderFallbacksToPlanLimits(plan.limits, availability),
  }));
}

export function isExplorerFallbackVideoActive(
  modelCode: string,
  availability: ProviderAvailabilityMap,
): boolean {
  return (
    modelCode === EXPLORER_FALLBACK_VIDEO_MODEL
    && !availability.vertex
    && availability.alibaba
  );
}

/**
 * Lists all models currently effective across DB catalog, provider kill-switch, content policy,
 * and configured live budget pricing. Always respects `ai_provider_configs.enabled` in both
 * mock and live modes.
 */
export async function listEffectiveAvailableModels(
  db: Database | Transaction,
  options?: { ignoreGenerationOff?: boolean },
): Promise<ResolvedAvailableModel[]> {
  const mode = getGenerationProviderMode();
  if (!options?.ignoreGenerationOff && (!generationAvailable() || mode === "off")) {
    return [];
  }
  const llmMode = getLlmProviderMode();
  const [rows, availability] = await Promise.all([
    listCachedEnabledModelRows(db),
    getProviderAvailabilityMap(db),
  ]);

  return rows.flatMap((row) => {
    const registry = getModelRegistryEntry(row.code);
    if (!registry) return [];
    const kind = (row.kind || registry.kind) as ModelKind;
    const provider = (row.provider || registry.provider) as ActiveAiProvider;
    if (!availability[provider]) return [];
    const isLiveForKind = kind === "llm" ? llmMode === "live" : mode === "live";
    if (!modelPermittedByContentPolicy(row.code, isLiveForKind)) return [];
    if (isLiveForKind && kind !== "llm" && !configuredModelCost(row.code, row.estimatedCostMicroUsd)) {
      return [];
    }
    const capabilities: ModelCapabilities = {
      ...registry.capabilities,
      ...(row.capabilities ?? {}),
    };
    return [
      {
        code: row.code,
        version: row.version,
        kind,
        displayName: row.displayName || registry.displayName,
        provider,
        endpoint: row.endpoint || registry.endpoint,
        tier: (row.tier || registry.tier) as ModelTier,
        credits: row.credits,
        estimatedCostMicroUsd: row.estimatedCostMicroUsd || registry.estimatedCostMicroUsd,
        capabilities,
      },
    ];
  });
}

export function selectModelFromList<
  T extends {
    code: string;
    kind: ModelKind;
    capabilities: ModelCapabilities;
    allowedByPlan?: boolean;
  },
>(
  models: readonly T[],
  options: {
    kind: ModelKind;
    preferredCodes?: readonly string[];
    explicitCode?: string;
    allowedModelCodes?: readonly string[];
    excludeHidden?: boolean;
    predicate?: (model: T) => boolean;
  },
): T | null {
  const allowedSet = options.allowedModelCodes ? new Set(options.allowedModelCodes) : null;
  const eligible = models.filter((model) => {
    if (model.kind !== options.kind) return false;
    if (options.excludeHidden && model.capabilities.hiddenFromGenericPicker) return false;
    if (model.allowedByPlan === false) return false;
    if (allowedSet && !allowedSet.has(model.code)) return false;
    if (options.predicate && !options.predicate(model)) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  if (options.explicitCode) {
    const exact = eligible.find((m) => m.code === options.explicitCode);
    if (exact) return exact;
  }

  for (const code of options.preferredCodes ?? []) {
    const match = eligible.find((m) => m.code === code);
    if (match) return match;
  }

  return eligible[0] ?? null;
}

export async function resolveAvailableModel(
  db: Database | Transaction,
  options: {
    kind: ModelKind;
    preferredCodes?: readonly string[];
    explicitCode?: string;
    allowedModelCodes?: readonly string[];
    excludeHidden?: boolean;
    predicate?: (model: ResolvedAvailableModel) => boolean;
    ignoreGenerationOff?: boolean;
  },
): Promise<ResolvedAvailableModel | null> {
  const models = await listEffectiveAvailableModels(db, {
    ignoreGenerationOff: options.ignoreGenerationOff,
  });
  return selectModelFromList(models, options);
}

export function computeAiCapabilityFlags(
  models: ReadonlyArray<{
    code: string;
    kind: ModelKind;
    capabilities?: ModelCapabilities;
    allowedByPlan?: boolean;
  }>,
): AiCapabilityFlags {
  const hasAny = (predicate: (m: (typeof models)[number]) => boolean) => models.some(predicate);
  const genericVideo = hasAny(
    (m) =>
      m.kind === "video"
      && m.code !== "video-lipsync"
      && !m.capabilities?.hiddenFromGenericPicker
      && !m.capabilities?.requiresVideoInput,
  );
  const hasLlm = hasAny((m) => m.kind === "llm");
  const hasVisionLlm = hasAny((m) => m.kind === "llm" && m.capabilities?.supportsVision !== false);

  return {
    image: hasAny((m) => m.kind === "image" && !m.capabilities?.hiddenFromGenericPicker),
    video: genericVideo,
    llm: hasLlm,
    audio: hasAny((m) => m.kind === "audio" && m.code !== "audio-scribe"),
    maskInpaint: hasAny((m) => m.kind === "image" && Boolean(m.capabilities?.supportsMaskInpaint)),
    lipSync: hasAny((m) => m.code === "video-lipsync"),
    autoCaption: hasAny((m) => m.code === "audio-scribe"),
    voiceDesign: hasAny((m) => m.code === "audio-voice-design"),
    dialogueTts: hasAny(
      (m) =>
        m.kind === "audio"
        && (m.capabilities?.operation === "tts"
          || m.code === "voice-en"
          || m.code === "voice-id"
          || m.code === "voice-flash"
          || m.code === "voice-v3"),
    ),
    dialogueBatch: hasAny((m) => m.code === "audio-dialogue"),
    audioIsolation: hasAny((m) => m.code === "audio-isolation"),
    visionLlm: hasVisionLlm,
    promptExpand: hasLlm,
  };
}

export function listEffectiveModelCodesForPlan(
  allowedModelCodes: readonly string[],
  effectiveEnabledCodes: ReadonlySet<string>,
): string[] {
  return allowedModelCodes.filter((code) => effectiveEnabledCodes.has(code));
}

/**
 * Prevents Explorer users from double-dipping the 1/month preview video cap when toggling Vertex OFF/ON
 * between `video-preview-4s` and its Alibaba fallback `video-happywan-draft`.
 */
export function resolveEffectiveModelMonthlyUsage(
  modelCode: string,
  limits: PlanLimits,
  usageMap: ReadonlyMap<string, number>,
): number {
  const direct = usageMap.get(modelCode) ?? 0;
  const previewCap = limits.modelMonthlyCaps?.["video-preview-4s"];
  if (typeof previewCap !== "number") return direct;

  if (
    (modelCode === "video-preview-4s" || modelCode === EXPLORER_FALLBACK_VIDEO_MODEL)
    && limits.modelMonthlyCaps?.[EXPLORER_FALLBACK_VIDEO_MODEL] === previewCap
  ) {
    return (usageMap.get("video-preview-4s") ?? 0) + (usageMap.get(EXPLORER_FALLBACK_VIDEO_MODEL) ?? 0);
  }
  if (
    modelCode === "video-preview-4s"
    && !limits.allowedModelCodes.includes(EXPLORER_FALLBACK_VIDEO_MODEL)
  ) {
    return (usageMap.get("video-preview-4s") ?? 0) + (usageMap.get(EXPLORER_FALLBACK_VIDEO_MODEL) ?? 0);
  }
  return direct;
}
