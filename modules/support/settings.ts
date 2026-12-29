import "server-only";
import { and, eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { appSettings, generationModelCatalog } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { cachedRead, invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { recordConfigAudit } from "@/modules/admin/audit";
import { listCachedActiveModelRows } from "@/modules/generation/catalog-cache";
import { getModelRegistryEntry, type ActiveAiProvider } from "@/modules/generation/model-registry";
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
    };

export type SupportChatAdminSummary = {
  settings: SupportChatSetting;
  updatedAt: string | null;
  llmProviderMode: LlmProviderMode;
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
    return { ...cached, llmProviderMode };
  } catch {
    return {
      settings: { ...DEFAULT_SUPPORT_CHAT_SETTING },
      updatedAt: null,
      llmProviderMode,
    };
  }
}

export async function listActiveLlmModels() {
  const rows = await listCachedActiveModelRows(getDatabase());

  return rows
    .filter((row) => row.kind === "llm" && (row.provider === "vertex" || row.provider === "alibaba"))
    .map((row) => {
      const registry = getModelRegistryEntry(row.code);
      return {
        code: row.code,
        displayName: row.displayName || registry?.displayName || row.code,
        provider: row.provider,
        endpoint: row.endpoint || registry?.endpoint || "",
        tier: row.tier || registry?.tier || "draft",
        enabled: row.enabled,
        estimatedCostMicroUsd: row.estimatedCostMicroUsd || registry?.estimatedCostMicroUsd || 0,
      };
    });
}

export async function resolveSupportChatRuntimeModel(): Promise<SupportChatRuntimeModel> {
  const { settings } = await getSupportChatSettings();
  if (settings.mode === "rag_only") {
    return {
      mode: "rag_only",
      displayName: "RAG-only (Deterministic)",
      maxOutputTokens: settings.maxOutputTokens,
      temperature: settings.temperature,
    };
  }

  const targetCode = settings.modelCode ?? DEFAULT_SUPPORT_CHAT_SETTING.modelCode ?? "llm-qwen-flash";
  try {
    const [catalogRow] = await getDatabase()
      .select()
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.code, targetCode),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.kind, "llm"),
        ),
      );
    if (catalogRow && (catalogRow.provider === "vertex" || catalogRow.provider === "alibaba")) {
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
        || (catalogRow.provider !== "vertex" && catalogRow.provider !== "alibaba")
      ) {
        throw new ApiError(400, "INVALID_SUPPORT_MODEL", "errors.validation");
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
