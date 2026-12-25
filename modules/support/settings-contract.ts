import { z } from "zod";

export const SUPPORT_CHAT_SETTING_KEY = "support_chat" as const;

/**
 * Deterministic UUID representing the singleton support_chat setting in audit_logs.
 */
export const SUPPORT_CHAT_SETTING_ENTITY_ID = "00000000-0000-4000-8000-00000000c4a7" as const;

export const supportChatModes = ["catalog", "custom", "rag_only"] as const;
export type SupportChatMode = (typeof supportChatModes)[number];

/**
 * Strict provider/model endpoint format (e.g. "google/gemini-2.5-flash-lite", "deepseek/deepseek-chat-v3").
 */
export const CUSTOM_MODEL_ENDPOINT_PATTERN = /^[a-z0-9][a-z0-9._-]{1,40}\/[a-z0-9][a-z0-9._:-]{1,100}$/i;

export const supportChatSettingSchema = z.strictObject({
  mode: z.enum(supportChatModes),
  modelCode: z.string().trim().min(2).max(40).nullable(),
  customModelEndpoint: z
    .string()
    .trim()
    .regex(CUSTOM_MODEL_ENDPOINT_PATTERN, "Use provider/model-id format")
    .nullable(),
  maxOutputTokens: z.number().int().min(150).max(800),
  temperature: z.number().min(0).max(0.5),
});

export type SupportChatSetting = z.infer<typeof supportChatSettingSchema>;

export const DEFAULT_SUPPORT_CHAT_SETTING: SupportChatSetting = {
  mode: "catalog",
  modelCode: "llm-deepseek-v3",
  customModelEndpoint: null,
  maxOutputTokens: 450,
  temperature: 0.2,
};

export const supportChatSettingUpdateSchema = z
  .strictObject({
    mode: z.enum(supportChatModes),
    modelCode: z.string().trim().min(2).max(40).nullable().optional(),
    customModelEndpoint: z.string().trim().max(150).nullable().optional(),
    maxOutputTokens: z.number().int().min(150).max(800).default(450),
    temperature: z.number().min(0).max(0.5).default(0.2),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "catalog") {
      if (!val.modelCode) {
        ctx.addIssue({
          code: "custom",
          path: ["modelCode"],
          message: "Select an LLM model from the catalog.",
        });
      }
    }
    if (val.mode === "custom") {
      const endpoint = val.customModelEndpoint?.trim() ?? "";
      if (!endpoint || !CUSTOM_MODEL_ENDPOINT_PATTERN.test(endpoint)) {
        ctx.addIssue({
          code: "custom",
          path: ["customModelEndpoint"],
          message: "Enter a valid model endpoint in provider/model-id format.",
        });
      }
    }
  });

export type SupportChatSettingUpdateInput = z.infer<typeof supportChatSettingUpdateSchema>;

export function normalizeSupportChatSetting(raw: unknown): SupportChatSetting {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SUPPORT_CHAT_SETTING };
  }
  const parsed = supportChatSettingSchema.safeParse(raw);
  if (!parsed.success) {
    return { ...DEFAULT_SUPPORT_CHAT_SETTING };
  }
  const data = parsed.data;
  if (data.mode === "catalog" && !data.modelCode) {
    return { ...data, modelCode: DEFAULT_SUPPORT_CHAT_SETTING.modelCode };
  }
  if (data.mode === "custom" && !data.customModelEndpoint) {
    return { ...DEFAULT_SUPPORT_CHAT_SETTING };
  }
  return data;
}
