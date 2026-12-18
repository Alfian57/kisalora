import { z } from "zod";

export const modelCodes = ["image-draft", "image-reference", "video-5s", "video-10s", "voice-en", "voice-id"] as const;
export const imageSize = 768;

export const generationModels = {
  "image-draft": { version: 1, kind: "image", credits: 2, referenceImages: 0, bytes: 2_500_000 },
  "image-reference": { version: 1, kind: "image", credits: 10, referenceImages: 1, bytes: 2_500_000 },
  "video-5s": { version: 1, kind: "video", credits: 30, referenceImages: 1, bytes: 100_000_000, durationSeconds: 5 },
  "video-10s": { version: 1, kind: "video", credits: 55, referenceImages: 1, bytes: 180_000_000, durationSeconds: 10 },
  "voice-en": { version: 1, kind: "audio", credits: 4, referenceImages: 0, bytes: 20_000_000, language: "en" },
  "voice-id": { version: 1, kind: "audio", credits: 4, referenceImages: 0, bytes: 20_000_000, language: "id" },
} as const;

export const imageModels = {
  "image-draft": generationModels["image-draft"],
  "image-reference": generationModels["image-reference"],
} as const;

const generationParameters = z.strictObject({
  prompt: z.string().trim().min(1).max(2000).optional(),
  text: z.string().trim().min(1).max(4000).optional(),
  language: z.enum(["en", "id"]).optional(),
}).refine((parameters) => Boolean(parameters.prompt || parameters.text));

export const quoteInput = z.strictObject({
  universeId: z.uuid(),
  modelCode: z.enum(modelCodes),
  kind: z.enum(["image", "video", "audio"]),
  providerProcessingAccepted: z.literal(true).optional(),
  parameters: generationParameters,
  referenceVersionIds: z.array(z.uuid()).max(1).default([]),
}).refine((input) => {
  const model = generationModels[input.modelCode];
  return input.kind === model.kind
    && input.referenceVersionIds.length === model.referenceImages
    && (model.kind !== "audio" || !input.parameters.prompt)
    && (model.kind === "audio" || !input.parameters.text)
    && (!input.parameters.language || model.kind === "audio" && input.parameters.language === model.language);
}, { path: ["modelCode"], message: "Model, input kind, language, or reference count is invalid." });

export const jobInput = z.strictObject({
  quoteId: z.uuid(),
  acknowledgedWarningIds: z.array(z.uuid()).max(0).default([]),
});

export const idempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
export const pageInput = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const statuses = ["QUEUED", "PROCESSING", "SAVING", "COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION"] as const;
export const terminalStatuses = new Set<string>(["COMPLETED", "FAILED", "CANCELLED", "RECONCILIATION"]);

export const jobView = z.object({
  id: z.uuid(),
  universeId: z.uuid(),
  status: z.enum(statuses),
  modelCode: z.enum(modelCodes),
  creditAmount: z.number(),
  creditsReserved: z.number(),
  cancelRequestedAt: z.string().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  assetId: z.uuid().nullable(),
  provider: z.enum(["mock", "fal"]),
});
