import { sql, and, gte, isNotNull } from "drizzle-orm";
import { generationJobs } from "@/db/schema";
import type { Transaction } from "@/db/connect";
import { ApiError } from "@/lib/api-error";
import { getModelRegistryEntry } from "./model-registry";

function setting(value: string | undefined) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 100_000_000_000 ? number : null;
}

export function configuredModelCost(code: string) {
  const enabled = process.env.FAL_ENABLED_MODELS?.split(",").map((item) => item.trim());
  if (!enabled?.includes(code)) return null;
  return setting(process.env[`FAL_COST_MICRO_USD_${code.toUpperCase().replaceAll("-", "_")}`]);
}

export function budgetQuote(code: string, credits: number, unitCredits?: number) {
  const baseCredits = unitCredits ?? getModelRegistryEntry(code)?.credits ?? 1;
  const unit = configuredModelCost(code);
  const maximum = setting(process.env.FAL_MAX_JOB_MICRO_USD);
  const cost = unit !== null ? Math.round(unit * (credits / baseCredits)) : null;
  if (!unit || !maximum || cost === null || !Number.isSafeInteger(cost) || cost > maximum) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  return cost;
}

export async function reserveProviderBudget(tx: Transaction, cost: number, now: Date) {
  const daily = setting(process.env.FAL_DAILY_BUDGET_MICRO_USD);
  const monthly = setting(process.env.FAL_MONTHLY_BUDGET_MICRO_USD);
  if (!daily || !monthly) throw new ApiError(503, "PROVIDER_BUDGET_UNAVAILABLE", "errors.unavailable");
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  await tx.execute(sql`SELECT pg_advisory_xact_lock(382414035)`);
  const [{ today, month }] = await tx.select({
    today: sql<number>`coalesce(sum(${generationJobs.providerBudget}::bigint) FILTER (WHERE ${generationJobs.createdAt} >= ${dayStart.toISOString()}::timestamptz),0)`.mapWith(Number),
    month: sql<number>`coalesce(sum(${generationJobs.providerBudget}::bigint),0)`.mapWith(Number),
  }).from(generationJobs).where(and(gte(generationJobs.createdAt, monthStart), isNotNull(generationJobs.providerBudget)));
  if (today + cost > daily || month + cost > monthly) {
    throw new ApiError(503, "PROVIDER_BUDGET_EXCEEDED", "errors.unavailable");
  }
}
