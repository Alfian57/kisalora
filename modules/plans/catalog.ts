import { z } from "zod";
import { defaultPlanAllowedModels, MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT } from "@/modules/generation/model-registry";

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
  renders: count.nullable().default(null),
  maxRenderSeconds: count.nullable().default(null),
  maxRenderHeight: count,
  renderWatermark: z.boolean().default(false),
  collaborators: count.default(0),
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
  annualPriceCents: number;
  version: number;
  limits: PlanLimits;
};

const explorer: PlanLimits = {
  universes: 1,
  characters: 3,
  locations: 3,
  stories: 1,
  scenes: 10,
  shots: 10,
  storageBytes: 250_000_000,
  versions: 2,
  jobs: 1,
  credits: 30,
  creditPeriod: "once",
  renders: null,
  maxRenderSeconds: null,
  maxRenderHeight: 720,
  renderWatermark: true,
  collaborators: 0,
  fullReferenceKit: false,
  advancedContinuity: false,
  standardVideo: true,
  premiumGeneration: false,
  individualShotRegeneration: true,
  sequencer: true,
  priorityQueue: false,
  aiImageGeneration: true,
  aiCharacterStudio: true,
  aiWorldStudio: true,
  aiSceneGenerator: true,
  aiVoiceGeneration: true,
  aiAutoCaption: false,
  monthlyLlmCalls: 20,
  allowedModelCodes: [...defaultPlanAllowedModels.explorer],
  modelMonthlyCaps: { "video-seedance-lite-5s": 1, "video-preview-4s": 1 },
};

const starter: PlanLimits = {
  ...explorer,
  universes: 3,
  characters: 10,
  locations: 10,
  stories: 5,
  scenes: 50,
  shots: 15,
  storageBytes: 2_000_000_000,
  versions: 5,
  jobs: 2,
  credits: 450,
  creditPeriod: "month",
  renders: null,
  maxRenderSeconds: null,
  maxRenderHeight: 1080,
  renderWatermark: false,
  collaborators: 0,
  fullReferenceKit: true,
  standardVideo: true,
  individualShotRegeneration: true,
  sequencer: true,
  aiAutoCaption: true,
  monthlyLlmCalls: 200,
  allowedModelCodes: [...defaultPlanAllowedModels.starter],
  modelMonthlyCaps: {},
};

const creator: PlanLimits = {
  ...starter,
  universes: 10,
  characters: 30,
  locations: 30,
  stories: 15,
  scenes: 150,
  shots: 30,
  storageBytes: 8_000_000_000,
  versions: 15,
  jobs: 4,
  credits: 1400,
  renders: null,
  maxRenderSeconds: null,
  maxRenderHeight: 1080,
  collaborators: 2,
  advancedContinuity: true,
  premiumGeneration: true,
  priorityQueue: true,
  monthlyLlmCalls: 600,
  allowedModelCodes: [...defaultPlanAllowedModels.creator],
  modelMonthlyCaps: {},
};

const studio: PlanLimits = {
  ...creator,
  universes: 30,
  characters: 100,
  locations: 100,
  stories: 50,
  scenes: 300,
  shots: 50,
  storageBytes: 25_000_000_000,
  versions: 30,
  jobs: 8,
  credits: 4200,
  renders: null,
  maxRenderSeconds: null,
  collaborators: 10,
  monthlyLlmCalls: 2500,
  allowedModelCodes: [...defaultPlanAllowedModels.studio],
  modelMonthlyCaps: {},
};

export const plansCatalog: readonly Plan[] = [
  { code: "explorer", currency: "USD", priceCents: 0, annualPriceCents: 0, version: 1, limits: explorer },
  { code: "starter", currency: "USD", priceCents: 1299, annualPriceCents: 11988, version: 1, limits: starter },
  { code: "creator", currency: "USD", priceCents: 2999, annualPriceCents: 28788, version: 1, limits: creator },
  { code: "studio", currency: "USD", priceCents: 7999, annualPriceCents: 76788, version: 1, limits: studio },
];

export const ANNUAL_DISCOUNT_PERCENT = 20;

export function resolvePlanPriceCents(
  plan: { priceCents: number; annualPriceCents?: number | null },
  interval: "month" | "year",
): number {
  if (interval === "year") {
    if (typeof plan.annualPriceCents === "number" && plan.annualPriceCents > 0) {
      return plan.annualPriceCents;
    }
    return Math.round(plan.priceCents * 12 * (1 - ANNUAL_DISCOUNT_PERCENT / 100));
  }
  return plan.priceCents;
}

export function effectiveMonthlyPriceCents(
  plan: { priceCents: number; annualPriceCents?: number | null },
  interval: "month" | "year",
): number {
  if (interval === "year") {
    return Math.round(resolvePlanPriceCents(plan, "year") / 12);
  }
  return plan.priceCents;
}

/**
 * Resolves the active monthly quota window anchored to the subscription start day
 * so annual subscriptions still reset monthly LLM/render/model caps every month.
 */
export function resolveCurrentMonthlyWindow(periodStart: Date | null, now = new Date()): { start: Date; end: Date } {
  if (!periodStart || periodStart > now) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
    return { start, end };
  }
  const anchorDay = periodStart.getUTCDate();
  const addMonths = (base: Date, months: number) => {
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth() + months;
    const maxDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(
      y,
      m,
      Math.min(anchorDay, maxDay),
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds(),
    ));
  };
  let offset = (now.getUTCFullYear() - periodStart.getUTCFullYear()) * 12
    + (now.getUTCMonth() - periodStart.getUTCMonth());
  if (offset < 0) offset = 0;
  let start = addMonths(periodStart, offset);
  if (start > now && offset > 0) {
    offset -= 1;
    start = addMonths(periodStart, offset);
  }
  let end = addMonths(periodStart, offset + 1);
  while (end <= now) {
    offset += 1;
    start = end;
    end = addMonths(periodStart, offset + 1);
  }
  return { start, end };
}

export type PlanUnitEconomicsReport = {
  code: PlanCode;
  interval: "month" | "year";
  monthlyRevenueCents: number;
  apiCeilingCents: number;
  paymentFeeCents: number;
  variableReserveCents: number;
  contributionCents: number;
  contributionPct: number;
  freeUsersSubsidized: number;
};

const FREE_USER_COST_CENTS = 18; // 30 credits @ 0.42c = 12.6c + ~5c storage/overhead

export function evaluatePlanUnitEconomics(
  plan: Plan,
  interval: "month" | "year",
  options?: { paymentFeeBps?: number; paymentFeeFixedCents?: number },
): PlanUnitEconomicsReport {
  const feeBps = options?.paymentFeeBps ?? 750; // 7.5% conservative Dodo international + FX reserve
  const feeFixed = options?.paymentFeeFixedCents ?? 45; // $0.45 / tx
  const apiCeilingPerCreditCents = MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT / 10_000;
  const variableReserveCents =
    plan.code === "explorer" ? 5 : plan.code === "starter" ? 75 : plan.code === "creator" ? 180 : 450;

  if (plan.code === "explorer") {
    const apiCeilingCents = Math.round(plan.limits.credits * apiCeilingPerCreditCents);
    const contributionCents = -(apiCeilingCents + variableReserveCents);
    return {
      code: plan.code,
      interval,
      monthlyRevenueCents: 0,
      apiCeilingCents,
      paymentFeeCents: 0,
      variableReserveCents,
      contributionCents,
      contributionPct: 0,
      freeUsersSubsidized: 0,
    };
  }

  const billedCents = resolvePlanPriceCents(plan, interval);
  const months = interval === "year" ? 12 : 1;
  const monthlyRevenueCents = Math.round(billedCents / months);
  const apiCeilingCents = Math.round(plan.limits.credits * apiCeilingPerCreditCents);
  const totalTxFeeCents = Math.round((billedCents * feeBps) / 10_000) + feeFixed;
  const paymentFeeCents = Math.round(totalTxFeeCents / months);
  const contributionCents = monthlyRevenueCents - apiCeilingCents - paymentFeeCents - variableReserveCents;
  const contributionPct = monthlyRevenueCents > 0
    ? Number(((contributionCents / monthlyRevenueCents) * 100).toFixed(1))
    : 0;
  return {
    code: plan.code,
    interval,
    monthlyRevenueCents,
    apiCeilingCents,
    paymentFeeCents,
    variableReserveCents,
    contributionCents,
    contributionPct,
    freeUsersSubsidized: Math.max(0, Math.floor(contributionCents / FREE_USER_COST_CENTS)),
  };
}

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
