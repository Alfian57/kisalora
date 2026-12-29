import "server-only";
import { and, asc, desc, eq, max, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { auditLogs, mockSubscriptions, planProductMappings, plans } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { getPaymentProviderMode } from "@/lib/config";
import { planCodes, planLimits, resolvePlanPriceCents } from "@/modules/plans/catalog";
import { dodoClient, dodoMode, productCode, validateDodoProduct } from "@/modules/billing/dodo-provider";
import { recordConfigAudit } from "./audit";

const versionLimits = planLimits.strict().extend({
  universes: z.number().int().min(0).max(1_000_000),
  characters: z.number().int().min(0).max(1_000_000),
  locations: z.number().int().min(0).max(1_000_000),
  stories: z.number().int().min(0).max(1_000_000),
  scenes: z.number().int().min(0).max(1_000_000),
  shots: z.number().int().min(0).max(1_000_000),
  storageBytes: z.number().int().min(0).max(1_000_000_000_000),
  versions: z.number().int().min(0).max(1_000_000),
  jobs: z.number().int().min(0).max(1_000),
  credits: z.number().int().min(1).max(1_000_000),
  renders: z.number().int().min(0).max(1_000_000).nullable(),
  maxRenderSeconds: z.number().int().min(0).max(14_400).nullable(),
  maxRenderHeight: z.union([z.literal(0), z.literal(720), z.literal(1080)]),
  monthlyLlmCalls: z.number().int().min(0).max(1_000_000),
  allowedModelCodes: z.array(z.string().min(1).max(40)).max(100),
  modelMonthlyCaps: z.record(z.string().min(1).max(40), z.number().int().min(0).max(1_000_000)),
}).refine((limits) => limits.renders === 0 || (limits.sequencer && (limits.maxRenderSeconds === null || limits.maxRenderSeconds > 0) && limits.maxRenderHeight > 0));

export const planVersionInput = z.strictObject({
  code: z.enum(planCodes),
  priceCents: z.number().int().min(0).max(1_000_000),
  annualPriceCents: z.number().int().min(0).max(12_000_000).optional(),
  limits: versionLimits,
});

export const planFeaturesInput = z.strictObject({
  limits: versionLimits,
});

export const planProductInput = z.strictObject({
  paymentMode: z.enum(["test", "live"]),
  billingInterval: z.enum(["month", "year"]).default("month"),
  productId: z.string().trim().min(1).max(80),
});

function unavailable() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function conflict() {
  return new ApiError(409, "PLAN_CATALOG_CONFLICT", "admin.planConflict");
}

function isUniqueConflict(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== "object") return false;
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

export async function listPlanVersions() {
  const mode = getPaymentProviderMode();
  const [rows, mappings] = await Promise.all([
    getDatabase().select().from(plans).orderBy(asc(plans.code), desc(plans.version)),
    getDatabase().select().from(planProductMappings),
  ]);
  return {
    paymentMode: mode,
    plans: rows.map((plan) => ({ ...plan, limits: planLimits.parse(plan.limits),
      products: mappings.filter((mapping) => mapping.planId === plan.id) })),
  };
}

export async function createPlanVersion(actorId: string, input: z.infer<typeof planVersionInput>) {
  if (
    (input.code === "explorer" && (input.priceCents !== 0 || (input.annualPriceCents ?? 0) !== 0))
    || (input.code !== "explorer" && (input.priceCents === 0 || (input.annualPriceCents !== undefined && input.annualPriceCents <= 0)))
  ) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  const db = getDatabase();
  const created = await db.transaction(async (tx) => {
    const [active] = await tx.select().from(plans).where(and(eq(plans.code, input.code), eq(plans.active, true))).for("update");
    if (!active) throw unavailable();
    const [latest] = await tx.select({ version: max(plans.version) }).from(plans).where(eq(plans.code, input.code));
    const version = Number(latest?.version ?? active.version) + 1;
    const limits = versionLimits.parse(input.limits);
    const annualPriceCents = input.code === "explorer"
      ? 0
      : (input.annualPriceCents ?? Math.round(input.priceCents * 12 * 0.8));
    const [row] = await tx.insert(plans).values({ code: input.code, version, priceCents: input.priceCents,
      annualPriceCents, currency: active.currency, active: false, limits }).returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "plan.version.created",
      entityType: "plan",
      entityId: row!.id,
      summary: `Created plan version ${input.code} v${version}`,
      after: { code: input.code, version, priceCents: input.priceCents, ...limits },
    });
    return { ...row!, limits };
  });
  await invalidateCacheTags([CacheTag.plans], { revalidateNext: true });
  return created;
}

export async function updatePlanFeatures(actorId: string, planId: string, input: z.infer<typeof planFeaturesInput>) {
  const limits = versionLimits.parse(input.limits);
  const db = getDatabase();
  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(plans).where(eq(plans.id, planId)).for("update");
    if (!existing) throw unavailable();
    const [row] = await tx.update(plans).set({ limits }).where(eq(plans.id, planId)).returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "plan.limits.updated",
      entityType: "plan",
      entityId: planId,
      summary: `Updated plan limits for ${existing.code} v${existing.version}`,
      before: {
        credits: existing.limits.credits,
        storageBytes: existing.limits.storageBytes,
        renders: existing.limits.renders,
        renderWatermark: existing.limits.renderWatermark ?? false,
        aiAutoCaption: existing.limits.aiAutoCaption ?? false,
        monthlyLlmCalls: existing.limits.monthlyLlmCalls,
        allowedModels: existing.limits.allowedModelCodes?.length ?? 0,
      },
      after: {
        credits: limits.credits,
        storageBytes: limits.storageBytes,
        renders: limits.renders,
        renderWatermark: limits.renderWatermark,
        aiAutoCaption: limits.aiAutoCaption,
        monthlyLlmCalls: limits.monthlyLlmCalls,
        allowedModels: limits.allowedModelCodes.length,
        active: existing.active,
        code: existing.code,
        version: existing.version,
      },
    });
    return { ...row!, limits };
  });
  await invalidateCacheTags([CacheTag.plans], { revalidateNext: true });
  return updated;
}

export async function mapDodoPlanProduct(actorId: string, planId: string, input: z.input<typeof planProductInput>) {
  const currentMode = dodoMode();
  if (input.paymentMode !== currentMode) throw conflict();
  const billingInterval = input.billingInterval ?? "month";
  const db = getDatabase();
  const [plan] = await db.select().from(plans).where(eq(plans.id, planId)).limit(1);
  if (!plan) throw unavailable();
  const expectedPriceCents = resolvePlanPriceCents(plan, billingInterval);
  if (plan.code === "explorer" || expectedPriceCents <= 0) throw conflict();
  const [existingMapping] = await db.select().from(planProductMappings).where(and(
    eq(planProductMappings.planId, planId),
    eq(planProductMappings.paymentMode, currentMode),
    eq(planProductMappings.billingInterval, billingInterval),
  )).limit(1);
  if (existingMapping) throw conflict();
  if (plan.active) {
    if (plan.version === 1) {
      try {
        if (input.productId !== productCode("subscription", plan.code, currentMode, billingInterval)) throw conflict();
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw conflict();
      }
    } else {
      const [subscription] = await db.select({ ownerUserId: mockSubscriptions.ownerUserId }).from(mockSubscriptions)
        .where(and(eq(mockSubscriptions.planId, plan.id), eq(mockSubscriptions.paymentMode, currentMode))).limit(1);
      if (subscription) throw conflict();
    }
  }
  try {
    await validateDodoProduct(dodoClient(currentMode), input.productId, "subscription", expectedPriceCents, billingInterval);
  } catch {
    throw new ApiError(422, "PLAN_PRODUCT_INVALID", "admin.productInvalid");
  }
  try {
    const mapped = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(plans).where(eq(plans.id, planId)).for("update");
      const currentExpectedPrice = current ? resolvePlanPriceCents(current, billingInterval) : -1;
      if (!current || currentExpectedPrice !== expectedPriceCents) throw conflict();
      if (current.active) {
        if (current.version === 1) {
          let legacyProductId: string;
          try {
            legacyProductId = productCode("subscription", current.code, currentMode, billingInterval);
          } catch {
            throw conflict();
          }
          if (input.productId !== legacyProductId) throw conflict();
        } else {
          const [subscription] = await tx.select({ ownerUserId: mockSubscriptions.ownerUserId }).from(mockSubscriptions)
            .where(and(eq(mockSubscriptions.planId, current.id), eq(mockSubscriptions.paymentMode, currentMode)))
            .limit(1).for("update");
          if (subscription) throw conflict();
        }
      }
      const [mapping] = await tx.insert(planProductMappings).values({
        planId, paymentMode: currentMode, billingInterval, productId: input.productId,
        verifiedPriceCents: expectedPriceCents, currency: current.currency, validatedAt: new Date(),
      }).onConflictDoNothing().returning({ planId: planProductMappings.planId });
      if (!mapping) throw conflict();
      await tx.insert(auditLogs).values({ actorUserId: actorId, action: "plan.product.verified",
        entityType: "plan", entityId: planId,
        details: { code: current.code, version: current.version, paymentMode: currentMode, billingInterval,
          productId: input.productId, verifiedPriceCents: expectedPriceCents, currency: current.currency } });
      return { planId, paymentMode: currentMode, billingInterval, productId: input.productId, validated: true };
    });
    await invalidateCacheTags([CacheTag.plans], { revalidateNext: true });
    return mapped;
  } catch (error) {
    if (isUniqueConflict(error)) throw new ApiError(409, "PLAN_PRODUCT_IN_USE", "admin.productInUse");
    throw error;
  }
}

export async function activatePlanVersion(actorId: string, planId: string) {
  const db = getDatabase();
  const mode = getPaymentProviderMode();
  const [identity] = await db.select({ id: plans.id, code: plans.code, active: plans.active }).from(plans)
    .where(eq(plans.id, planId)).limit(1);
  if (!identity) throw unavailable();

  let verifiedMonthlyProductId: string | null = null;
  let verifiedAnnualProductId: string | null = null;
  if (!identity.active && (mode === "test" || mode === "live") && identity.code !== "explorer") {
    const [plan] = await db.select().from(plans).where(eq(plans.id, planId)).limit(1);
    const mappings = await db.select().from(planProductMappings).where(and(
      eq(planProductMappings.planId, planId),
      eq(planProductMappings.paymentMode, mode),
    ));
    const monthly = mappings.find((m) => m.billingInterval === "month");
    const annual = mappings.find((m) => m.billingInterval === "year");
    const expectedAnnualPriceCents = plan ? resolvePlanPriceCents(plan, "year") : 0;
    if (!plan || !monthly || monthly.verifiedPriceCents !== plan.priceCents || monthly.currency !== plan.currency) {
      throw new ApiError(409, "PLAN_PRODUCT_UNVERIFIED", "admin.productRequired");
    }
    if (expectedAnnualPriceCents > 0 && (!annual || annual.verifiedPriceCents !== expectedAnnualPriceCents || annual.currency !== plan.currency)) {
      throw new ApiError(409, "PLAN_PRODUCT_UNVERIFIED", "admin.productRequired");
    }
    const client = dodoClient(mode);
    try {
      await validateDodoProduct(client, monthly.productId, "subscription", plan.priceCents, "month");
      verifiedMonthlyProductId = monthly.productId;
      if (expectedAnnualPriceCents > 0 && annual) {
        await validateDodoProduct(client, annual.productId, "subscription", expectedAnnualPriceCents, "year");
        verifiedAnnualProductId = annual.productId;
      }
    } catch {
      throw new ApiError(409, "PLAN_PRODUCT_INVALID", "admin.productInvalid");
    }
  }

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`plan-version:${identity.code}`}), 1350913)`);
    const [next] = await tx.select().from(plans).where(eq(plans.id, planId)).for("update");
    if (!next) throw unavailable();
    if (next.active) return { id: next.id, active: true };
    if ((mode === "test" || mode === "live") && next.code !== "explorer") {
      const mappings = await tx.select({
        billingInterval: planProductMappings.billingInterval,
        productId: planProductMappings.productId,
        verifiedPriceCents: planProductMappings.verifiedPriceCents,
        currency: planProductMappings.currency,
      }).from(planProductMappings).where(and(
        eq(planProductMappings.planId, next.id),
        eq(planProductMappings.paymentMode, mode),
      ));
      const monthly = mappings.find((m) =>
        m.billingInterval === "month" && m.verifiedPriceCents === next.priceCents && m.currency === next.currency,
      );
      if (!monthly) throw new ApiError(409, "PLAN_PRODUCT_UNVERIFIED", "admin.productRequired");
      if (monthly.productId !== verifiedMonthlyProductId) {
        throw new ApiError(409, "PLAN_PRODUCT_INVALID", "admin.productInvalid");
      }
      const expectedAnnualPriceCents = resolvePlanPriceCents(next, "year");
      if (expectedAnnualPriceCents > 0) {
        const annual = mappings.find((m) =>
          m.billingInterval === "year" && m.verifiedPriceCents === expectedAnnualPriceCents && m.currency === next.currency,
        );
        if (!annual) throw new ApiError(409, "PLAN_PRODUCT_UNVERIFIED", "admin.productRequired");
        if (annual.productId !== verifiedAnnualProductId) {
          throw new ApiError(409, "PLAN_PRODUCT_INVALID", "admin.productInvalid");
        }
      }
    }
    const [previous] = await tx.select({ id: plans.id, version: plans.version }).from(plans).where(and(
      eq(plans.code, next.code), eq(plans.active, true),
    )).for("update");
    if (previous) {
      await tx.update(plans).set({ active: false }).where(eq(plans.id, previous.id));
      await tx.insert(auditLogs).values({ actorUserId: actorId, action: "plan.version.deactivated",
        entityType: "plan", entityId: previous.id,
        details: { code: next.code, version: previous.version, replacedByVersion: next.version, paymentMode: mode } });
    }
    const [activated] = await tx.update(plans).set({ active: true }).where(eq(plans.id, next.id)).returning();
    await tx.insert(auditLogs).values({ actorUserId: actorId, action: "plan.version.activated",
      entityType: "plan", entityId: next.id,
      details: { code: next.code, version: next.version, previousVersion: previous?.version ?? null, paymentMode: mode } });
    return { id: activated!.id, code: activated!.code, version: activated!.version, active: activated!.active };
  });
  await invalidateCacheTags([CacheTag.plans], { revalidateNext: true });
  return result;
}
