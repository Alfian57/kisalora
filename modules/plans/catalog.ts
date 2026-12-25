import { z } from "zod";
import { defaultPlanAllowedModels } from "@/modules/generation/model-registry";

export const planCodes = ["explorer", "starter", "creator", "studio"] as const;

const count = z.number().int().nonnegative();
export const planLimits = z.object({
  universes: count,
  characters: count,
  locations: count,
  stories: count,
  scenes: count,
  shots: count,
  storageBytes: count,
  versions: count,
  jobs: count,
  credits: count,
  creditPeriod: z.enum(["once", "month"]),
  renders: count,
  maxRenderSeconds: count,
  maxRenderHeight: count,
  renderWatermark: z.boolean().default(false),
  fullReferenceKit: z.boolean(),
  advancedContinuity: z.boolean(),
  standardVideo: z.boolean(),
  premiumGeneration: z.boolean(),
  individualShotRegeneration: z.boolean(),
  sequencer: z.boolean(),
  priorityQueue: z.boolean(),
  aiImageGeneration: z.boolean().default(true),
  aiCharacterStudio: z.boolean().default(true),
  aiWorldStudio: z.boolean().default(true),
  aiSceneGenerator: z.boolean().default(true),
  aiVoiceGeneration: z.boolean().default(true),
  aiAutoCaption: z.boolean().default(false),
  monthlyLlmCalls: count.default(20),
  allowedModelCodes: z.array(z.string().min(1).max(40)).default([...defaultPlanAllowedModels.explorer]),
  modelMonthlyCaps: z.record(z.string().min(1).max(40), count).default({}),
});

export const aiPlanFeatureKeys = [
  "aiImageGeneration",
  "aiCharacterStudio",
  "aiWorldStudio",
  "aiSceneGenerator",
  "standardVideo",
  "aiVoiceGeneration",
  "aiAutoCaption",
  "individualShotRegeneration",
  "premiumGeneration",
] as const;

export const productionPlanFeatureKeys = [
  "fullReferenceKit",
  "advancedContinuity",
  "sequencer",
  "renderWatermark",
  "priorityQueue",
] as const;

export const allPlanFeatureKeys = [
  ...aiPlanFeatureKeys,
  ...productionPlanFeatureKeys,
] as const;

export type PlanFeatureKey = (typeof allPlanFeatureKeys)[number];

export type PlanLimits = z.infer<typeof planLimits>;
export type PlanCode = (typeof planCodes)[number];
export type Plan = {
  code: PlanCode;
  currency: "USD";
  priceCents: number;
  version: number;
  limits: PlanLimits;
};

const explorer: PlanLimits = {
  universes: 1, characters: 3, locations: 3, stories: 1, scenes: 10, shots: 10,
  storageBytes: 250_000_000, versions: 2, jobs: 1, credits: 30, creditPeriod: "once",
  renders: 3, maxRenderSeconds: 30, maxRenderHeight: 720, renderWatermark: true,
  fullReferenceKit: false, advancedContinuity: false, standardVideo: true,
  premiumGeneration: false, individualShotRegeneration: true, sequencer: true,
  priorityQueue: false,
  aiImageGeneration: true, aiCharacterStudio: true, aiWorldStudio: true,
  aiSceneGenerator: true, aiVoiceGeneration: true, aiAutoCaption: false,
  monthlyLlmCalls: 20,
  allowedModelCodes: [...defaultPlanAllowedModels.explorer],
  modelMonthlyCaps: { "video-seedance-lite-5s": 1 },
};

const starter: PlanLimits = {
  ...explorer,
  universes: 3, characters: 10, locations: 10, stories: 5, scenes: 50, shots: 15,
  storageBytes: 1_000_000_000, versions: 5, jobs: 2, credits: 400, creditPeriod: "month",
  renders: 10, maxRenderSeconds: 60, maxRenderHeight: 720, renderWatermark: false,
  fullReferenceKit: true, standardVideo: true, individualShotRegeneration: true,
  sequencer: true, aiAutoCaption: true,
  monthlyLlmCalls: 200,
  allowedModelCodes: [...defaultPlanAllowedModels.starter],
  modelMonthlyCaps: {},
};

const creator: PlanLimits = {
  ...starter,
  universes: 10, characters: 30, locations: 30, stories: 15, scenes: 150, shots: 30,
  storageBytes: 5_000_000_000, versions: 15, jobs: 4, credits: 1200,
  renders: 30, maxRenderSeconds: 180, maxRenderHeight: 1080,
  advancedContinuity: true, premiumGeneration: true, priorityQueue: true,
  monthlyLlmCalls: 600,
  allowedModelCodes: [...defaultPlanAllowedModels.creator],
  modelMonthlyCaps: {},
};

const studio: PlanLimits = {
  ...creator,
  universes: 30, characters: 100, locations: 100, stories: 50, scenes: 300, shots: 50,
  storageBytes: 15_000_000_000, versions: 30, jobs: 8, credits: 3000,
  renders: 60, maxRenderSeconds: 300,
  monthlyLlmCalls: 2000,
  allowedModelCodes: [...defaultPlanAllowedModels.studio],
  modelMonthlyCaps: {},
};

export const plansCatalog: readonly Plan[] = [
  { code: "explorer", currency: "USD", priceCents: 0, version: 1, limits: explorer },
  { code: "starter", currency: "USD", priceCents: 900, version: 1, limits: starter },
  { code: "creator", currency: "USD", priceCents: 1900, version: 1, limits: creator },
  { code: "studio", currency: "USD", priceCents: 3900, version: 1, limits: studio },
];

export function isModelAllowedForPlan(limits: PlanLimits, modelCode: string): boolean {
  if (Array.isArray(limits.allowedModelCodes) && limits.allowedModelCodes.length > 0) {
    return limits.allowedModelCodes.includes(modelCode);
  }
  return false;
}

export function requiredPlanForModel(modelCode: string, catalog: readonly Plan[] = plansCatalog): PlanCode | null {
  for (const plan of catalog) {
    if (isModelAllowedForPlan(plan.limits, modelCode)) return plan.code;
  }
  return null;
}
