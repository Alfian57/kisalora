import { and, count, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { mockSubscriptions, plans, projectPasses, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode } from "@/lib/config";
import { planLimits, type PlanLimits } from "./catalog";

export type { Transaction } from "@/db/connect";

export async function readEffectivePlan(
  tx: Transaction,
  ownerId: string,
  now = new Date(),
  universeId?: string,
) {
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

  let effectiveLimits = parsed.data;
  let projectPassActive = false;
  let projectPassExpiresAt: Date | null = null;

  // Phase 4: One-Project Pass elevates a specific universe to Creator-grade capabilities for 30 days.
  if (universeId && mode !== "off" && (plan.code === "explorer" || plan.code === "starter")) {
    const [activePass] = await tx
      .select({ tier: projectPasses.tier, expiresAt: projectPasses.expiresAt })
      .from(projectPasses)
      .where(
        and(
          eq(projectPasses.ownerUserId, ownerId),
          eq(projectPasses.universeId, universeId),
          eq(projectPasses.paymentMode, mode),
          lte(projectPasses.startsAt, now),
          gt(projectPasses.expiresAt, now),
          isNull(projectPasses.revokedAt),
        ),
      )
      .limit(1);

    if (activePass) {
      const [tierPlan] = await tx
        .select({ limits: plans.limits })
        .from(plans)
        .where(and(eq(plans.code, activePass.tier), eq(plans.active, true)))
        .limit(1);
      const tierParsed = planLimits.safeParse(tierPlan?.limits);
      if (tierParsed.success) {
        const boost = tierParsed.data;
        effectiveLimits = {
          ...effectiveLimits,
          characters: Math.max(effectiveLimits.characters, boost.characters),
          locations: Math.max(effectiveLimits.locations, boost.locations),
          stories: Math.max(effectiveLimits.stories, boost.stories),
          scenes: Math.max(effectiveLimits.scenes, boost.scenes),
          shots: Math.max(effectiveLimits.shots, boost.shots),
          versions: Math.max(effectiveLimits.versions, boost.versions),
          jobs: Math.max(effectiveLimits.jobs, boost.jobs),
          renders: effectiveLimits.renders === null || boost.renders === null
            ? null
            : Math.max(effectiveLimits.renders, boost.renders),
          maxRenderSeconds: effectiveLimits.maxRenderSeconds === null || boost.maxRenderSeconds === null
            ? null
            : Math.max(effectiveLimits.maxRenderSeconds, boost.maxRenderSeconds),
          maxRenderHeight: Math.max(effectiveLimits.maxRenderHeight, boost.maxRenderHeight),
          renderWatermark: false,
          collaborators: Math.max(effectiveLimits.collaborators, boost.collaborators),
          fullReferenceKit: true,
          advancedContinuity: true,
          standardVideo: true,
          premiumGeneration: true,
          individualShotRegeneration: true,
          sequencer: true,
          priorityQueue: true,
          aiAutoCaption: true,
          monthlyLlmCalls: Math.max(effectiveLimits.monthlyLlmCalls, boost.monthlyLlmCalls),
          allowedModelCodes: [...new Set([...effectiveLimits.allowedModelCodes, ...boost.allowedModelCodes])],
          modelMonthlyCaps: {},
        };
        projectPassActive = true;
        projectPassExpiresAt = activePass.expiresAt;
      }
    }
  }

  return { ...plan, limits: effectiveLimits, projectPassActive, projectPassExpiresAt };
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
      .where(and(eq(storedImages.ownerUserId, ownerId), isNull(universes.deletedAt))),
  ]);
  if (projects > limits.universes || bytes > limits.storageBytes) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
}
