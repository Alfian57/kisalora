import "server-only";
import { and, eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { appSettings, generationModelCatalog } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { recordConfigAudit } from "@/modules/admin/audit";
import { listCachedActiveModelRows } from "@/modules/generation/catalog-cache";
import {
  getModelRegistryEntry,
  isLlmSupportedProvider,
  type ActiveAiProvider,
} from "@/modules/generation/model-registry";
import {
  DEFAULT_SUPPORT_LLM_PRIORITY,
  getProviderAvailabilityMap,
  resolveAvailableModel,
} from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import { getLlmProviderMode, type LlmProviderMode } from "@/modules/generation/providers/llm";
import {
  DEFAULT_SUPPORT_CHAT_SETTING,
  SUPPORT_CHAT_SETTING_ENTITY_ID,
  SUPPORT_CHAT_SETTING_KEY,
  normalizeSupportChatSetting,
  type SupportChatSetting,
  type SupportChatSettingUpdateInput,
} from "./settings-contract";

export {
  DEFAULT_SUPPORT_CHAT_SETTING,
  SUPPORT_CHAT_SETTING_KEY,
  supportChatModes,
  supportChatSettingSchema,
  supportChatSettingUpdateSchema,
  type SupportChatMode,
  type SupportChatSetting,
  type SupportChatSettingUpdateInput,
} from "./settings-contract";

export type SupportChatRuntimeModel =
  | {
      mode: "rag_only";
      displayName: string;
      maxOutputTokens: number;
      temperature: number;
      fallbackFromModelCode?: string | null;
      fallbackReason?: "provider_disabled" | "model_disabled" | null;
    }
  | {
      mode: "catalog";
      modelCode: string;
      provider: ActiveAiProvider;
      endpoint: string;
      displayName: string;
      estimatedCostMicroUsd: number;
      maxOutputTokens: number;
      temperature: number;
      fallbackFromModelCode?: string | null;
      fallbackReason?: "provider_disabled" | "model_disabled" | null;
    };

export type SupportChatAdminSummary = {
  settings: SupportChatSetting;
  updatedAt: string | null;
  llmProviderMode: LlmProviderMode;
  effectiveRuntime?: {
    mode: "rag_only" | "catalog";
    modelCode: string | null;
    provider: ActiveAiProvider | null;
    displayName: string;
    fallbackFromModelCode: string | null;
    fallbackReason: "provider_disabled" | "model_disabled" | null;
  };
};

export function invalidateSupportChatSettingsCache() {
  void invalidateCacheTags([CacheTag.supportSettings]);
}

export async function getSupportChatSettings(): Promise<SupportChatAdminSummary> {
  const llmProviderMode = getLlmProviderMode();
  try {
    const cached = await cachedRead({
      namespace: "support",
      key: "settings",
      tags: [CacheTag.supportSettings],
      ttlSeconds: 300,
      staleSeconds: 60,
      l1TtlSeconds: 15,
      loader: async () => {
        const [row] = await getDatabase()
          .select({ value: appSettings.value, updatedAt: appSettings.updatedAt })
          .from(appSettings)
          .where(eq(appSettings.key, SUPPORT_CHAT_SETTING_KEY));
        return {
          settings: normalizeSupportChatSetting(row?.value),
          updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
        };
      },
    });
    const runtime = await resolveSupportChatRuntimeModel(cached.settings).catch(() => null);
    return {
      ...cached,
      llmProviderMode,
      ...(runtime
        ? {
            effectiveRuntime:
              runtime.mode === "rag_only"
                ? {
                    mode: "rag_only" as const,
                    modelCode: null,
                    provider: null,
                    displayName: runtime.displayName,
                    fallbackFromModelCode: runtime.fallbackFromModelCode ?? null,
                    fallbackReason: runtime.fallbackReason ?? null,
                  }
                : {
                    mode: "catalog" as const,
                    modelCode: runtime.modelCode,
                    provider: runtime.provider,
                    displayName: runtime.displayName,
                    fallbackFromModelCode: runtime.fallbackFromModelCode ?? null,
                    fallbackReason: runtime.fallbackReason ?? null,
                  },
          }
        : {}),
    };
  } catch {
    return {
      settings: { ...DEFAULT_SUPPORT_CHAT_SETTING },
      updatedAt: null,
      llmProviderMode,
    };
  }
}

export async function listActiveLlmModels() {
  const db = getDatabase();
  const [rows, availability] = await Promise.all([
    listCachedActiveModelRows(db),
    getProviderAvailabilityMap(db),
  ]);

  return rows
    .filter((row) => row.kind === "llm" && isLlmSupportedProvider(row.provider))
    .map((row) => {
      const registry = getModelRegistryEntry(row.code);
      const providerKey = row.provider as ActiveAiProvider;
      const providerEnabled = availability[providerKey] !== false;
      return {
        code: row.code,
        displayName: row.displayName || registry?.displayName || row.code,
        provider: row.provider,
        endpoint: row.endpoint || registry?.endpoint || "",
        tier: row.tier || registry?.tier || "draft",
        enabled: row.enabled,
        providerEnabled,
        effectiveEnabled: row.enabled && providerEnabled,
        estimatedCostMicroUsd: row.estimatedCostMicroUsd || registry?.estimatedCostMicroUsd || 0,
      };
    });
}

export async function resolveSupportChatRuntimeModel(
  preloadedSettings?: SupportChatSetting,
): Promise<SupportChatRuntimeModel> {
  const settings = preloadedSettings ?? (await getSupportChatSettings()).settings;
  if (settings.mode === "rag_only") {
    return {
      mode: "rag_only",
      displayName: "RAG-only (Deterministic)",
      maxOutputTokens: settings.maxOutputTokens,
      temperature: settings.temperature,
      fallbackFromModelCode: null,
      fallbackReason: null,
    };
  }

  const targetCode = settings.modelCode ?? DEFAULT_SUPPORT_CHAT_SETTING.modelCode ?? "llm-qwen-flash";
  try {
    const db = getDatabase();
    const [[catalogRow], availability] = await Promise.all([
      db
        .select()
        .from(generationModelCatalog)
        .where(
          and(
            eq(generationModelCatalog.code, targetCode),
            eq(generationModelCatalog.active, true),
            eq(generationModelCatalog.kind, "llm"),
          ),
        ),
      getProviderAvailabilityMap(db),
    ]);
    if (catalogRow && isLlmSupportedProvider(catalogRow.provider)) {
      const providerEnabled = availability[catalogRow.provider] !== false;
      if (catalogRow.enabled && providerEnabled) {
        const reg = getModelRegistryEntry(catalogRow.code);
        return {
          mode: "catalog",
          modelCode: catalogRow.code,
          provider: catalogRow.provider,
          endpoint: catalogRow.endpoint || reg?.endpoint || "qwen-3.8-flash",
          displayName: catalogRow.displayName || reg?.displayName || catalogRow.code,
          estimatedCostMicroUsd: catalogRow.estimatedCostMicroUsd || reg?.estimatedCostMicroUsd || 1000,
          maxOutputTokens: settings.maxOutputTokens,
          temperature: settings.temperature,
          fallbackFromModelCode: null,
          fallbackReason: null,
        };
      }

      // Option A: Auto-failover to the cheapest enabled LLM on any remaining active provider,
      // falling back to deterministic RAG-only only if ALL LLM providers are disabled.
      const fallbackReason: "provider_disabled" | "model_disabled" = !providerEnabled
        ? "provider_disabled"
        : "model_disabled";
      const fallbackModel = await resolveAvailableModel(db, {
        kind: "llm",
        preferredCodes: DEFAULT_SUPPORT_LLM_PRIORITY,
        ignoreGenerationOff: true,
      });
      if (fallbackModel && isLlmSupportedProvider(fallbackModel.provider)) {
        return {
          mode: "catalog",
          modelCode: fallbackModel.code,
          provider: fallbackModel.provider,
          endpoint: fallbackModel.endpoint,
          displayName: fallbackModel.displayName,
          estimatedCostMicroUsd: fallbackModel.estimatedCostMicroUsd || 1000,
          maxOutputTokens: settings.maxOutputTokens,
          temperature: settings.temperature,
          fallbackFromModelCode: targetCode,
          fallbackReason,
        };
      }
      return {
        mode: "rag_only",
        displayName: "RAG-only (Deterministic Fallback)",
        maxOutputTokens: settings.maxOutputTokens,
        temperature: settings.temperature,
        fallbackFromModelCode: targetCode,
        fallbackReason,
      };
    }
  } catch {
    // Fallback to static registry when DB is unavailable
  }

  const fallbackEntry =
    getModelRegistryEntry(targetCode) ??
    getModelRegistryEntry("llm-qwen-flash");
  const entry = fallbackEntry && fallbackEntry.kind === "llm" ? fallbackEntry : null;

  return {
    mode: "catalog",
    modelCode: entry?.code ?? "llm-qwen-flash",
    provider: entry?.provider ?? "alibaba",
    endpoint: entry?.endpoint ?? "qwen-3.8-flash",
    displayName: entry?.displayName ?? "Qwen 3.8 Flash",
    estimatedCostMicroUsd: entry?.estimatedCostMicroUsd ?? 1000,
    maxOutputTokens: settings.maxOutputTokens,
    temperature: settings.temperature,
    fallbackFromModelCode: null,
    fallbackReason: null,
  };
}

export async function updateSupportChatSettings(
  actorId: string,
  input: SupportChatSettingUpdateInput,
): Promise<SupportChatAdminSummary> {
  const db = getDatabase();
  const normalizedTemperature = Math.round(input.temperature * 100) / 100;

  const nextValue: SupportChatSetting = {
    mode: input.mode,
    modelCode: input.mode === "catalog" ? (input.modelCode ?? null) : null,
    maxOutputTokens: input.maxOutputTokens,
    temperature: normalizedTemperature,
  };

  const result = await db.transaction(async (tx) => {
    if (nextValue.mode === "catalog") {
      if (!nextValue.modelCode) {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      const [catalogRow] = await tx
        .select({
          code: generationModelCatalog.code,
          kind: generationModelCatalog.kind,
          provider: generationModelCatalog.provider,
          enabled: generationModelCatalog.enabled,
        })
        .from(generationModelCatalog)
        .where(
          and(
            eq(generationModelCatalog.code, nextValue.modelCode),
            eq(generationModelCatalog.active, true),
          ),
        );
      if (
        !catalogRow
        || catalogRow.kind !== "llm"
        || !isLlmSupportedProvider(catalogRow.provider)
      ) {
        throw new ApiError(400, "INVALID_SUPPORT_MODEL", "errors.validation");
      }
      if (!catalogRow.enabled) {
        throw new ApiError(400, "MODEL_DISABLED", "errors.modelDisabled");
      }
      const providerCfg = await getEffectiveProviderConfig(tx, catalogRow.provider);
      if (!providerCfg.enabled) {
        throw new ApiError(400, "PROVIDER_DISABLED", "errors.modelDisabled");
      }
    }

    const [existing] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SUPPORT_CHAT_SETTING_KEY))
      .for("update");
    const before = normalizeSupportChatSetting(existing?.value);
    const now = new Date();

    const [saved] = await tx
      .insert(appSettings)
      .values({
        key: SUPPORT_CHAT_SETTING_KEY,
        value: nextValue,
        updatedBy: actorId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          value: nextValue,
          updatedBy: actorId,
          updatedAt: now,
        },
      })
      .returning({ updatedAt: appSettings.updatedAt });

    const targetLabel =
      nextValue.mode === "rag_only"
        ? "rag_only"
        : `catalog:${nextValue.modelCode}`;

    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "support_chat.settings.updated",
      entityType: "support_chat_settings",
      entityId: SUPPORT_CHAT_SETTING_ENTITY_ID,
      summary: `Updated support chat model to ${targetLabel}`,
      before,
      after: nextValue,
    });

    return {
      settings: nextValue,
      updatedAt: saved?.updatedAt ? saved.updatedAt.toISOString() : now.toISOString(),
    };
  });

  await invalidateCacheTags([CacheTag.supportSettings]);
  return {
    ...result,
    llmProviderMode: getLlmProviderMode(),
  };
}
