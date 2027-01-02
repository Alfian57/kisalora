import { and, count, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { aiProviderSpendLedger, generationJobs, generationQuotes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { jakartaStartOfDay, jakartaStartOfMonth } from "@/lib/time/jakarta";
import {
  activeAiProviders,
  getModelRegistryEntry,
  type ActiveAiProvider,
  type ModelProvider,
} from "./model-registry";
import { getEffectiveProviderConfig } from "./providers/config-store";

function parseBudgetInt(value: string | undefined): number | null {
  if (!value) return null;
  const num = Number(value.trim());
  return Number.isSafeInteger(num) && num > 0 && num <= 100_000_000_000 ? num : null;
}

export function configuredModelCost(
  code: string,
  catalogFallbackMicroUsd?: number | null,
): number | null {
  const allowlistRaw = process.env.AI_ENABLED_MODELS ?? process.env.ELEVENLABS_ENABLED_MODELS;
  const enabled = allowlistRaw?.split(",").map((item) => item.trim()).filter(Boolean);
  if (enabled && enabled.length > 0 && !enabled.includes(code)) return null;

  const upperCode = code.toUpperCase().replaceAll("-", "_");
  const envOverride =
    process.env[`AI_COST_MICRO_USD_${upperCode}`]
    ?? process.env[`ELEVENLABS_COST_MICRO_USD_${upperCode}`];
  if (envOverride !== undefined && envOverride.trim() !== "") {
    return parseBudgetInt(envOverride);
  }
  if (
    typeof catalogFallbackMicroUsd === "number"
    && Number.isSafeInteger(catalogFallbackMicroUsd)
    && catalogFallbackMicroUsd > 0
  ) {
    return catalogFallbackMicroUsd;
  }
  const registryCost = getModelRegistryEntry(code)?.estimatedCostMicroUsd;
  return typeof registryCost === "number" && registryCost > 0 ? registryCost : null;
}

const PROVIDER_ENV_PREFIX: Readonly<Record<ActiveAiProvider, string>> = {
  elevenlabs: "ELEVENLABS",
  vertex: "VERTEX",
  alibaba: "ALIBABA",
  nexabot: "NEXABOT",
};

export function resolveProviderMaxJobMicroUsd(
  provider: ActiveAiProvider,
  dbOverrideMicroUsd?: number | null,
): number | null {
  if (typeof dbOverrideMicroUsd === "number" && Number.isSafeInteger(dbOverrideMicroUsd) && dbOverrideMicroUsd > 0) {
    return dbOverrideMicroUsd;
  }
  const prefix = PROVIDER_ENV_PREFIX[provider];
  return parseBudgetInt(process.env[`${prefix}_MAX_JOB_MICRO_USD`])
    ?? parseBudgetInt(process.env.AI_MAX_JOB_MICRO_USD)
    ?? (provider !== "elevenlabs" ? parseBudgetInt(process.env.AI_LLM_MAX_JOB_MICRO_USD) : null);
}

export function budgetQuoteForProvider(input: {
  provider: ActiveAiProvider;
  code: string;
  credits: number;
  unitCredits?: number;
  catalogFallbackMicroUsd?: number | null;
  explicitCostMicroUsd?: number | null;
  maxJobOverrideMicroUsd?: number | null;
}): number {
  const baseCredits = input.unitCredits ?? getModelRegistryEntry(input.code)?.credits ?? 1;
  const unit = configuredModelCost(input.code, input.catalogFallbackMicroUsd);
  const maximum = resolveProviderMaxJobMicroUsd(input.provider, input.maxJobOverrideMicroUsd);

  const cost =
    typeof input.explicitCostMicroUsd === "number"
    && Number.isSafeInteger(input.explicitCostMicroUsd)
    && input.explicitCostMicroUsd > 0
      ? input.explicitCostMicroUsd
      : unit !== null
        ? Math.round(unit * (input.credits / baseCredits))
        : null;

  if (!unit || !maximum || cost === null || !Number.isSafeInteger(cost) || cost <= 0 || cost > maximum) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  return cost;
}

/**
 * Computes and validates LLM/Vision spend against the resolved provider's per-job cap.
 */
export function llmBudgetQuote(
  costPerCall: number,
  calls: number,
  provider: ActiveAiProvider = "alibaba",
  maxJobOverrideMicroUsd?: number | null,
): number {
  const max = resolveProviderMaxJobMicroUsd(provider, maxJobOverrideMicroUsd);
  const cost = Math.round(costPerCall * calls);
  if (!max || !Number.isSafeInteger(cost) || cost <= 0 || cost > max) {
    throw new ApiError(503, "PROVIDER_BUDGET_UNAVAILABLE", "errors.unavailable");
  }
  return cost;
}

export const DIRECT_LLM_SPEND_FEATURES = [
  "expand_prompt",
  "sketch_to_shots",
  "visual_consistency",
  "keyframe_qa",
  "audio_audit",
] as const;

/**
 * Counts monthly LLM usage consistently across submitted non-failed/non-cancelled LLM jobs
 * and reserved/committed direct LLM spend ledger entries (never counting unsubmitted quotes).
 */
export async function countMonthlyLlmUsage(
  tx: Database | Transaction,
  ownerUserId: string,
  periodStart: Date,
): Promise<number> {
  const [[{ jobCalls }], [{ directCalls }]] = await Promise.all([
    tx
      .select({ jobCalls: count() })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
      .where(
        and(
          eq(generationJobs.ownerUserId, ownerUserId),
          eq(generationQuotes.kind, "llm"),
          notInArray(generationJobs.status, ["FAILED", "CANCELLED"]),
          gte(generationJobs.createdAt, periodStart),
        ),
      ),
    tx
      .select({ directCalls: count() })
      .from(aiProviderSpendLedger)
      .where(
        and(
          eq(aiProviderSpendLedger.ownerUserId, ownerUserId),
          inArray(aiProviderSpendLedger.feature, [...DIRECT_LLM_SPEND_FEATURES]),
          inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
          gte(aiProviderSpendLedger.createdAt, periodStart),
        ),
      ),
  ]);
  return Number(jobCalls) + Number(directCalls);
}

/**
 * Atomically enforces per-provider per-job, daily, and monthly spend limits (including both
 * already-committed spend AND currently reserved in-flight spend) and records a RESERVED
 * entry in `ai_provider_spend_ledger`.
 *
 * Fail-closed: throws 503 PROVIDER_BUDGET_UNAVAILABLE if provider budgets are not configured,
 * 503 PROVIDER_DISABLED if provider is disabled, or 503 PROVIDER_BUDGET_EXCEEDED when cap is hit.
 */
export async function reserveProviderSpend(
  tx: Transaction,
  input: {
    provider: ActiveAiProvider;
    jobId?: string | null;
    ownerUserId?: string | null;
    feature: string;
    modelCode: string;
    modelVersion?: number;
    estimatedMicroUsd: number;
    now?: Date;
  },
): Promise<{ spendId: string }> {
  const now = input.now ?? new Date();
  const cfg = await getEffectiveProviderConfig(tx, input.provider);

  if (!cfg.enabled) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const maxJob = cfg.maxJobMicroUsd ?? resolveProviderMaxJobMicroUsd(input.provider);
  const daily = cfg.dailyBudgetMicroUsd;
  const monthly = cfg.monthlyBudgetMicroUsd;

  if (!daily || !monthly || !maxJob) {
    throw new ApiError(503, "PROVIDER_BUDGET_UNAVAILABLE", "errors.unavailable");
  }
  if (!Number.isSafeInteger(input.estimatedMicroUsd) || input.estimatedMicroUsd <= 0 || input.estimatedMicroUsd > maxJob) {
    throw new ApiError(503, "PROVIDER_BUDGET_EXCEEDED", "errors.unavailable");
  }

  const dayStart = jakartaStartOfDay(now);
  const monthStart = jakartaStartOfMonth(now);

  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`provider-budget:${input.provider}`}, 382414035))`,
  );

  const [totals] = await tx
    .select({
      today: sql<number>`coalesce(sum(coalesce(${aiProviderSpendLedger.actualMicroUsd}, ${aiProviderSpendLedger.estimatedMicroUsd})::bigint) FILTER (WHERE ${aiProviderSpendLedger.createdAt} >= ${dayStart.toISOString()}::timestamptz), 0)`.mapWith(Number),
      month: sql<number>`coalesce(sum(coalesce(${aiProviderSpendLedger.actualMicroUsd}, ${aiProviderSpendLedger.estimatedMicroUsd})::bigint), 0)`.mapWith(Number),
    })
    .from(aiProviderSpendLedger)
    .where(
      and(
        eq(aiProviderSpendLedger.provider, input.provider),
        inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
        gte(aiProviderSpendLedger.createdAt, monthStart),
      ),
    );

  const todaySpend = totals?.today ?? 0;
  const monthSpend = totals?.month ?? 0;

  if (todaySpend + input.estimatedMicroUsd > daily || monthSpend + input.estimatedMicroUsd > monthly) {
    throw new ApiError(503, "PROVIDER_BUDGET_EXCEEDED", "errors.unavailable");
  }

  const [row] = await tx
    .insert(aiProviderSpendLedger)
    .values({
      provider: input.provider,
      jobId: input.jobId ?? null,
      ownerUserId: input.ownerUserId ?? null,
      feature: input.feature.slice(0, 32),
      modelCode: input.modelCode.slice(0, 40),
      modelVersion: input.modelVersion ?? 1,
      status: "RESERVED",
      estimatedMicroUsd: input.estimatedMicroUsd,
      createdAt: now,
    })
    .returning({ id: aiProviderSpendLedger.id });

  return { spendId: row!.id };
}

export async function commitProviderSpendById(
  tx: Database | Transaction,
  spendId: string,
  options?: {
    actualMicroUsd?: number;
    inputTokens?: number;
    outputTokens?: number;
    now?: Date;
  },
): Promise<void> {
  const now = options?.now ?? new Date();
  await tx
    .update(aiProviderSpendLedger)
    .set({
      status: "COMMITTED",
      ...(options?.actualMicroUsd !== undefined ? { actualMicroUsd: Math.max(0, Math.round(options.actualMicroUsd)) } : {}),
      ...(options?.inputTokens !== undefined ? { inputTokens: Math.max(0, Math.round(options.inputTokens)) } : {}),
      ...(options?.outputTokens !== undefined ? { outputTokens: Math.max(0, Math.round(options.outputTokens)) } : {}),
      settledAt: now,
    })
    .where(and(eq(aiProviderSpendLedger.id, spendId), eq(aiProviderSpendLedger.status, "RESERVED")));
}

export async function releaseProviderSpendById(
  tx: Database | Transaction,
  spendId: string,
  now = new Date(),
): Promise<void> {
  await tx
    .update(aiProviderSpendLedger)
    .set({
      status: "RELEASED",
      actualMicroUsd: 0,
      settledAt: now,
    })
    .where(and(eq(aiProviderSpendLedger.id, spendId), eq(aiProviderSpendLedger.status, "RESERVED")));
}

export async function settleProviderSpendForJob(
  tx: Transaction,
  jobId: string,
  outcome: "COMMITTED" | "RELEASED",
  options?: { actualMicroUsd?: number; inputTokens?: number; outputTokens?: number; now?: Date },
): Promise<void> {
  const now = options?.now ?? new Date();
  await tx
    .update(aiProviderSpendLedger)
    .set({
      status: outcome,
      ...(outcome === "RELEASED"
        ? { actualMicroUsd: 0 }
        : options?.actualMicroUsd !== undefined
          ? { actualMicroUsd: Math.max(0, Math.round(options.actualMicroUsd)) }
          : {}),
      ...(options?.inputTokens !== undefined ? { inputTokens: Math.max(0, Math.round(options.inputTokens)) } : {}),
      ...(options?.outputTokens !== undefined ? { outputTokens: Math.max(0, Math.round(options.outputTokens)) } : {}),
      settledAt: now,
    })
    .where(and(eq(aiProviderSpendLedger.jobId, jobId), eq(aiProviderSpendLedger.status, "RESERVED")));
}

export type ProviderSpendSummary = {
  provider: ActiveAiProvider;
  todayCommittedMicroUsd: number;
  todayReservedMicroUsd: number;
  monthCommittedMicroUsd: number;
  monthReservedMicroUsd: number;
  maxJobMicroUsd: number | null;
  dailyBudgetMicroUsd: number | null;
  monthlyBudgetMicroUsd: number | null;
};

export async function getAllProvidersSpendSummary(
  db: Database,
  now = new Date(),
): Promise<Record<ActiveAiProvider, ProviderSpendSummary>> {
  const dayStart = jakartaStartOfDay(now);
  const monthStart = jakartaStartOfMonth(now);

  const rows = await db
    .select({
      provider: aiProviderSpendLedger.provider,
      todayCommitted: sql<number>`coalesce(sum(coalesce(${aiProviderSpendLedger.actualMicroUsd}, ${aiProviderSpendLedger.estimatedMicroUsd})::bigint) FILTER (WHERE ${aiProviderSpendLedger.status} = 'COMMITTED' AND ${aiProviderSpendLedger.createdAt} >= ${dayStart.toISOString()}::timestamptz), 0)`.mapWith(Number),
      todayReserved: sql<number>`coalesce(sum(${aiProviderSpendLedger.estimatedMicroUsd}::bigint) FILTER (WHERE ${aiProviderSpendLedger.status} = 'RESERVED' AND ${aiProviderSpendLedger.createdAt} >= ${dayStart.toISOString()}::timestamptz), 0)`.mapWith(Number),
      monthCommitted: sql<number>`coalesce(sum(coalesce(${aiProviderSpendLedger.actualMicroUsd}, ${aiProviderSpendLedger.estimatedMicroUsd})::bigint) FILTER (WHERE ${aiProviderSpendLedger.status} = 'COMMITTED'), 0)`.mapWith(Number),
      monthReserved: sql<number>`coalesce(sum(${aiProviderSpendLedger.estimatedMicroUsd}::bigint) FILTER (WHERE ${aiProviderSpendLedger.status} = 'RESERVED'), 0)`.mapWith(Number),
    })
    .from(aiProviderSpendLedger)
    .where(
      and(
        inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
        gte(aiProviderSpendLedger.createdAt, monthStart),
      ),
    )
    .groupBy(aiProviderSpendLedger.provider);

  const byProvider = new Map<ModelProvider, (typeof rows)[number]>(rows.map((r) => [r.provider, r]));

  const out = {} as Record<ActiveAiProvider, ProviderSpendSummary>;
  for (const provider of activeAiProviders) {
    const cfg = await getEffectiveProviderConfig(db, provider);
    const stat = byProvider.get(provider);
    out[provider] = {
      provider,
      todayCommittedMicroUsd: stat?.todayCommitted ?? 0,
      todayReservedMicroUsd: stat?.todayReserved ?? 0,
      monthCommittedMicroUsd: stat?.monthCommitted ?? 0,
      monthReservedMicroUsd: stat?.monthReserved ?? 0,
      maxJobMicroUsd: cfg.maxJobMicroUsd,
      dailyBudgetMicroUsd: cfg.dailyBudgetMicroUsd,
      monthlyBudgetMicroUsd: cfg.monthlyBudgetMicroUsd,
    };
  }
  return out;
}

/**
 * Computes actual micro-USD cost from LLM token usage for Vertex AI & Alibaba Model Studio.
 */
export function calculateLlmActualMicroUsd(
  modelCode: string,
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number },
): number | undefined {
  if (modelCode === "llm-nexabot-chat") return 2_000;
  if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) return undefined;
  // Rates per 1M tokens in micro-USD (1 USD = 1_000_000 micro-USD):
  // costMicroUsd = (tokens * usdPerMillion)
  const rates: Record<string, { inPerM: number; outPerM: number; cachePerM?: number }> = {
    "llm-qwen-flash": { inPerM: 0.15, outPerM: 0.47 },
    "llm-qwen-plus": { inPerM: 0.4, outPerM: 1.6 },
    "llm-qwen-max": { inPerM: 1.413, outPerM: 4.24, cachePerM: 0.071 },
    "llm-gemini-flash-lite": { inPerM: 0.3, outPerM: 2.5, cachePerM: 0.03 },
    "llm-gemini-flash": { inPerM: 1.5, outPerM: 7.5, cachePerM: 0.15 },
    "llm-gemini-pro": { inPerM: 3.0, outPerM: 15.0, cachePerM: 0.15 },
  };
  const rate = rates[modelCode];
  if (!rate) return undefined;
  const cached = Math.max(0, usage.cachedTokens ?? 0);
  const billableInput = Math.max(0, (usage.inputTokens ?? 0) - cached);
  const output = Math.max(0, usage.outputTokens ?? 0);
  const totalMicro =
    billableInput * rate.inPerM
    + cached * (rate.cachePerM ?? rate.inPerM)
    + output * rate.outPerM;
  return Math.max(1, Math.round(totalMicro));
}
