import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { appSettings, generationModelCatalog } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { recordConfigAudit } from "@/modules/admin/audit";
import { getModelRegistryEntry, type ModelProvider } from "@/modules/generation/model-registry";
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
      mode: "catalog" | "custom";
      modelCode: string;
      provider: ModelProvider;
      endpoint: string;
      displayName: string;
      maxOutputTokens: number;
      temperature: number;
    };

export type SupportChatAdminSummary = {
  settings: SupportChatSetting;
  updatedAt: string | null;
  llmProviderMode: LlmProviderMode;
};

const SETTINGS_CACHE_TTL_MS = 15_000;
let cachedSetting: { at: number; settings: SupportChatSetting; updatedAt: string | null } | null = null;

export function invalidateSupportChatSettingsCache() {
  cachedSetting = null;
}

export async function getSupportChatSettings(): Promise<SupportChatAdminSummary> {
  const llmProviderMode = getLlmProviderMode();
  const now = Date.now();
  if (cachedSetting && now - cachedSetting.at < SETTINGS_CACHE_TTL_MS) {
    return {
      settings: cachedSetting.settings,
      updatedAt: cachedSetting.updatedAt,
      llmProviderMode,
    };
  }

  try {
    const [row] = await getDatabase()
      .select({ value: appSettings.value, updatedAt: appSettings.updatedAt })
      .from(appSettings)
      .where(eq(appSettings.key, SUPPORT_CHAT_SETTING_KEY));
    const settings = normalizeSupportChatSetting(row?.value);
    const updatedAt = row?.updatedAt ? row.updatedAt.toISOString() : null;
    cachedSetting = { at: now, settings, updatedAt };
    return { settings, updatedAt, llmProviderMode };
  } catch {
    return {
      settings: { ...DEFAULT_SUPPORT_CHAT_SETTING },
      updatedAt: null,
      llmProviderMode,
    };
  }
}

export async function listActiveLlmModels() {
  const rows = await getDatabase()
    .select()
    .from(generationModelCatalog)
    .where(and(eq(generationModelCatalog.active, true), eq(generationModelCatalog.kind, "llm")))
    .orderBy(asc(generationModelCatalog.sortOrder), asc(generationModelCatalog.code));

  return rows.map((row) => {
    const registry = getModelRegistryEntry(row.code);
    return {
      code: row.code,
      displayName: row.displayName || registry?.displayName || row.code,
      provider: row.provider || registry?.provider || "openrouter",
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

  if (settings.mode === "custom" && settings.customModelEndpoint) {
    return {
      mode: "custom",
      modelCode: "support-custom",
      provider: "openrouter",
      endpoint: settings.customModelEndpoint,
      displayName: settings.customModelEndpoint,
      maxOutputTokens: settings.maxOutputTokens,
      temperature: settings.temperature,
    };
  }

  const targetCode = settings.modelCode ?? DEFAULT_SUPPORT_CHAT_SETTING.modelCode ?? "llm-deepseek-v3";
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
    if (catalogRow) {
      const reg = getModelRegistryEntry(catalogRow.code);
      return {
        mode: "catalog",
        modelCode: catalogRow.code,
        provider: catalogRow.provider || reg?.provider || "openrouter",
        endpoint: catalogRow.endpoint || reg?.endpoint || "deepseek/deepseek-chat-v3",
        displayName: catalogRow.displayName || reg?.displayName || catalogRow.code,
        maxOutputTokens: settings.maxOutputTokens,
        temperature: settings.temperature,
      };
    }
  } catch {
    // Fallback to static registry when DB is unavailable
  }

  const fallbackEntry =
    getModelRegistryEntry(targetCode) ??
    getModelRegistryEntry("llm-deepseek-v3");
  const entry = fallbackEntry && fallbackEntry.kind === "llm" ? fallbackEntry : null;

  return {
    mode: "catalog",
    modelCode: entry?.code ?? "llm-deepseek-v3",
    provider: entry?.provider ?? "openrouter",
    endpoint: entry?.endpoint ?? "deepseek/deepseek-chat-v3",
    displayName: entry?.displayName ?? "DeepSeek V3",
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
    modelCode: input.mode === "catalog" ? (input.modelCode ?? null) : (input.modelCode ?? null),
    customModelEndpoint:
      input.mode === "custom" ? (input.customModelEndpoint?.trim() ?? null) : null,
    maxOutputTokens: input.maxOutputTokens,
    temperature: normalizedTemperature,
  };

  const result = await db.transaction(async (tx) => {
    if (nextValue.mode === "catalog") {
      if (!nextValue.modelCode) {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      const [catalogRow] = await tx
        .select({ code: generationModelCatalog.code, kind: generationModelCatalog.kind })
        .from(generationModelCatalog)
        .where(
          and(
            eq(generationModelCatalog.code, nextValue.modelCode),
            eq(generationModelCatalog.active, true),
          ),
        );
      if (!catalogRow || catalogRow.kind !== "llm") {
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
        : nextValue.mode === "custom"
          ? `custom:${nextValue.customModelEndpoint}`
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

  invalidateSupportChatSettingsCache();
  return {
    ...result,
    llmProviderMode: getLlmProviderMode(),
  };
}
