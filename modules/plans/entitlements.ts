import { and, count, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { mockSubscriptions, plans, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode } from "@/lib/config";
import {
  applyProviderFallbacksToPlanLimits,
  getProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import { planLimits, type PlanLimits } from "./catalog";

export type { Transaction } from "@/db/connect";

export async function readEffectivePlan(tx: Transaction, ownerId: string, now = new Date()) {
  const mode = getPaymentProviderMode();
  const [paid] = mode !== "off" ? await tx.select({
    code: plans.code, limits: plans.limits, billingInterval: mockSubscriptions.billingInterval,
    periodStart: mockSubscriptions.periodStart,
    periodEnd: mockSubscriptions.periodEnd, cancelAtPeriodEnd: mockSubscriptions.cancelAtPeriodEnd,
  }).from(mockSubscriptions).innerJoin(plans, eq(plans.id, mockSubscriptions.planId)).where(and(
    eq(mockSubscriptions.ownerUserId, ownerId), lte(mockSubscriptions.periodStart, now),
    gt(mockSubscriptions.periodEnd, now), isNull(mockSubscriptions.endedAt), eq(mockSubscriptions.paymentMode, mode),
  )).limit(1) : [];
  const [explorer] = await tx.select({ code: plans.code, limits: plans.limits }).from(plans)
    .where(and(eq(plans.code, "explorer"), eq(plans.active, true))).limit(1);
  const plan = paid ?? (explorer && {
    ...explorer, billingInterval: "month" as const, periodStart: null, periodEnd: null, cancelAtPeriodEnd: false,
  });
  const parsed = planLimits.safeParse(plan?.limits);
  if (!plan || !parsed.success) {
    throw new ApiError(503, "PLAN_UNAVAILABLE", "errors.unavailable");
  }
  const providerAvailability = await getProviderAvailabilityMap(tx);
  const effectiveLimits = applyProviderFallbacksToPlanLimits(parsed.data, providerAvailability);
  return { ...plan, limits: effectiveLimits };
}

export function enforceCount(used: number, limit: number) {
  if (used >= limit) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
}

export async function enforceAccountCapacity(tx: Transaction, ownerId: string, limits: PlanLimits) {
  const [[{ projects }], [{ bytes }]] = await Promise.all([
    tx.select({ projects: count() }).from(universes)
      .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt))),
    tx.select({ bytes: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number) })
      .from(storedImages)
      .innerJoin(universes, eq(universes.id, storedImages.universeId))
      .where(and(eq(universes.ownerUserId, ownerId), isNull(universes.deletedAt))),
  ]);
  if (projects > limits.universes || bytes > limits.storageBytes) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
}
