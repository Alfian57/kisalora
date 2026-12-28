import { sql, and, eq, ne, gte, isNotNull } from "drizzle-orm";
import { generationJobs, generationQuotes } from "@/db/schema";
import type { Transaction } from "@/db/connect";
import { ApiError } from "@/lib/api-error";
import { jakartaStartOfDay, jakartaStartOfMonth } from "@/lib/time/jakarta";
import { getModelRegistryEntry } from "./model-registry";

function setting(value: string | undefined) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 100_000_000_000 ? number : null;
}

export function configuredModelCost(code: string, catalogFallbackMicroUsd?: number | null) {
  const enabled = process.env.ELEVENLABS_ENABLED_MODELS?.split(",").map((item) => item.trim()).filter(Boolean);
  if (enabled && enabled.length > 0 && !enabled.includes(code)) return null;
  const rawEnv = process.env[`ELEVENLABS_COST_MICRO_USD_${code.toUpperCase().replaceAll("-", "_")}`];
  if (rawEnv !== undefined && rawEnv.trim() !== "") {
    return setting(rawEnv);
  }
  if (typeof catalogFallbackMicroUsd === "number" && Number.isSafeInteger(catalogFallbackMicroUsd) && catalogFallbackMicroUsd > 0) {
    return catalogFallbackMicroUsd;
  }
  const registryCost = getModelRegistryEntry(code)?.estimatedCostMicroUsd;
  return typeof registryCost === "number" && registryCost > 0 ? registryCost : null;
}

export function budgetQuote(
  code: string,
  credits: number,
  unitCredits?: number,
  catalogFallbackMicroUsd?: number | null,
) {
  const baseCredits = unitCredits ?? getModelRegistryEntry(code)?.credits ?? 1;
  const unit = configuredModelCost(code, catalogFallbackMicroUsd);
  const maximum = setting(process.env.ELEVENLABS_MAX_JOB_MICRO_USD);
  const cost = unit !== null ? Math.round(unit * (credits / baseCredits)) : null;
  if (!unit || !maximum || cost === null || !Number.isSafeInteger(cost) || cost > maximum) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  return cost;
}

export function llmBudgetQuote(costPerCall: number, calls: number) {
  const max = setting(process.env.AI_LLM_MAX_JOB_MICRO_USD);
  const cost = costPerCall * calls;
  if (!max || !Number.isSafeInteger(cost) || cost <= 0 || cost > max) {
    throw new ApiError(503, "PROVIDER_BUDGET_UNAVAILABLE", "errors.unavailable");
  }
  return cost;
}

export async function reserveProviderBudget(tx: Transaction, cost: number, now: Date, llm = false) {
  const daily = setting(llm ? process.env.AI_LLM_DAILY_BUDGET_MICRO_USD : process.env.ELEVENLABS_DAILY_BUDGET_MICRO_USD);
  const monthly = setting(llm ? process.env.AI_LLM_MONTHLY_BUDGET_MICRO_USD : process.env.ELEVENLABS_MONTHLY_BUDGET_MICRO_USD);
  if (!daily || !monthly) throw new ApiError(503, "PROVIDER_BUDGET_UNAVAILABLE", "errors.unavailable");
  const dayStart = jakartaStartOfDay(now);
  const monthStart = jakartaStartOfMonth(now);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(382414035)`);
  const [{ today, month }] = await tx.select({
    today: sql<number>`coalesce(sum(${generationJobs.providerBudget}::bigint) FILTER (WHERE ${generationJobs.createdAt} >= ${dayStart.toISOString()}::timestamptz),0)`.mapWith(Number),
    month: sql<number>`coalesce(sum(${generationJobs.providerBudget}::bigint),0)`.mapWith(Number),
  }).from(generationJobs).innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
    .where(and(gte(generationJobs.createdAt, monthStart), isNotNull(generationJobs.providerBudget),
      llm ? eq(generationQuotes.kind, "llm") : ne(generationQuotes.kind, "llm")));
  if (today + cost > daily || month + cost > monthly) {
    throw new ApiError(503, "PROVIDER_BUDGET_EXCEEDED", "errors.unavailable");
  }
}
