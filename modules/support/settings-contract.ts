import { z } from "zod";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";

export const SUPPORT_CHAT_SETTING_KEY = "support_chat" as const;

/**
 * Deterministic UUID representing the singleton support_chat setting in audit_logs.
 */
export const SUPPORT_CHAT_SETTING_ENTITY_ID = "00000000-0000-4000-8000-00000000c4a7" as const;

export const supportChatModes = ["catalog", "rag_only"] as const;
export type SupportChatMode = (typeof supportChatModes)[number];

export const supportChatSettingSchema = z.strictObject({
  mode: z.enum(supportChatModes),
  modelCode: z.string().trim().min(2).max(40).nullable(),
  maxOutputTokens: z.number().int().min(150).max(800),
  temperature: z.number().min(0).max(0.5),
});

export type SupportChatSetting = z.infer<typeof supportChatSettingSchema>;

export const DEFAULT_SUPPORT_CHAT_SETTING: SupportChatSetting = {
  mode: "catalog",
  modelCode: "llm-qwen-flash",
  maxOutputTokens: 450,
  temperature: 0.2,
};

export const supportChatSettingUpdateSchema = z
  .strictObject({
    mode: z.enum(supportChatModes),
    modelCode: z.string().trim().min(2).max(40).nullable().optional(),
    maxOutputTokens: z.number().int().min(150).max(800).default(450),
    temperature: z.number().min(0).max(0.5).default(0.2),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "catalog") {
      const entry = val.modelCode ? getModelRegistryEntry(val.modelCode) : undefined;
      if (!entry || entry.kind !== "llm") {
        ctx.addIssue({
          code: "custom",
          path: ["modelCode"],
          message: "Select an active LLM model from the catalog.",
        });
      }
    }
  });

export type SupportChatSettingUpdateInput = z.infer<typeof supportChatSettingUpdateSchema>;

const LEGACY_REMOVED_LLM_CODES = new Set([
  "llm-deepseek-v3",
  "llm-gpt-mini",
  "llm-claude-sonnet",
  "support-custom",
]);

export function normalizeSupportChatSetting(raw: unknown): SupportChatSetting {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SUPPORT_CHAT_SETTING };
  }
  const record = raw as Record<string, unknown>;
  const rawMode = record.mode === "rag_only" ? "rag_only" : "catalog";
  const rawModel = typeof record.modelCode === "string" ? record.modelCode.trim() : null;
  const maxOutputTokens =
    typeof record.maxOutputTokens === "number" && Number.isInteger(record.maxOutputTokens)
      ? Math.min(800, Math.max(150, record.maxOutputTokens))
      : DEFAULT_SUPPORT_CHAT_SETTING.maxOutputTokens;
  const temperature =
    typeof record.temperature === "number" && Number.isFinite(record.temperature)
      ? Math.min(0.5, Math.max(0, record.temperature))
      : DEFAULT_SUPPORT_CHAT_SETTING.temperature;

  const modelCode =
    rawMode === "rag_only"
      ? null
      : !rawModel || LEGACY_REMOVED_LLM_CODES.has(rawModel)
        ? DEFAULT_SUPPORT_CHAT_SETTING.modelCode
        : rawModel;

  return {
    mode: rawMode,
    modelCode,
    maxOutputTokens,
    temperature,
  };
}
