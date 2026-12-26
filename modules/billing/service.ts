import { createHash } from "node:crypto";
import { and, count, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  billingReviews, checkoutIntents, creditGrants, creditLedger, mockPaymentEvents, mockSubscriptions,
  paymentWebhookEvents, paymentWebhookFailures, planProductMappings, plans, user, vouchers,
  type BillingInterval,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig, getPaymentProviderMode, paymentAvailable, simulationEnabled } from "@/lib/config";
import { expireAndReadCredit, grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import { planLimits, resolvePlanPriceCents, type PlanCode } from "@/modules/plans/catalog";
import { clawbackReferralOnRefund, qualifyReferralOnPaidCheckout } from "@/modules/referral/service";
import { type checkoutInput, type paymentAction, topUps } from "./contracts";
import { calculateVoucherDiscount, reserveVoucherForCheckout, settleVoucherRedemption, validateVoucherForPurchase } from "./vouchers";
import { createDodoSession, dodoClient, dodoHostedUrl, dodoMode, productCode, unwrapDodoWebhook, validateDodoProduct } from "./dodo-provider";

function requireSimulation() {
  if (!simulationEnabled("payment")) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
}

function stateError(code: string, message: string) {
  return new ApiError(409, code, message);
}

async function planByCode(tx: Transaction, code: PlanCode) {
  const [plan] = await tx.select().from(plans).where(and(eq(plans.code, code), eq(plans.active, true)));
  if (!plan || !plan.priceCents) throw new ApiError(503, "PLAN_UNAVAILABLE", "errors.unavailable");
  return plan;
}

async function planProductId(
  tx: Transaction,
  plan: typeof plans.$inferSelect,
  mode: "test" | "live",
  interval: BillingInterval = "month",
) {
  const [mapping] = await tx.select({ productId: planProductMappings.productId }).from(planProductMappings)
    .where(and(
      eq(planProductMappings.planId, plan.id),
      eq(planProductMappings.paymentMode, mode),
      eq(planProductMappings.billingInterval, interval),
    )).limit(1);
  if (mapping) return mapping.productId;
  if (plan.version === 1) {
    try {
      return productCode("subscription", plan.code, mode, interval);
    } catch {
      // Existing v1 subscribers keep their original environment mapping.
    }
  }
  throw new ApiError(503, "PLAN_PRODUCT_UNVERIFIED", "errors.unavailable");
}

async function planForProduct(
  tx: Transaction,
  mode: "test" | "live",
  productId: string,
): Promise<{ plan: typeof plans.$inferSelect; interval: BillingInterval } | null> {
  const [mapped] = await tx.select({ plan: plans, interval: planProductMappings.billingInterval }).from(planProductMappings)
    .innerJoin(plans, eq(plans.id, planProductMappings.planId)).where(and(
      eq(planProductMappings.paymentMode, mode), eq(planProductMappings.productId, productId),
    )).limit(1);
  if (mapped) return mapped;
  for (const code of ["starter", "creator", "studio"] as const) {
    for (const interval of ["month", "year"] as const) {
      try {
        if (productCode("subscription", code, mode, interval) !== productId) continue;
      } catch {
        continue;
      }
      const [legacy] = await tx.select().from(plans).where(and(eq(plans.code, code), eq(plans.version, 1))).limit(1);
      if (legacy) return { plan: legacy, interval };
    }
  }
  return null;
}

type Intent = typeof checkoutIntents.$inferSelect;
type Subscription = typeof mockSubscriptions.$inferSelect;

function active(subscription: Subscription | undefined, now: Date): subscription is Subscription {
  return Boolean(subscription && !subscription.endedAt && subscription.periodStart <= now && subscription.periodEnd > now);
}

function nextMonth(start: Date) {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const end = new Date(start);
  end.setUTCFullYear(year, month + 1, Math.min(start.getUTCDate(), new Date(Date.UTC(year, month + 2, 0)).getUTCDate()));
  return end;
}

function nextYear(start: Date) {
  const year = start.getUTCFullYear() + 1;
  const month = start.getUTCMonth();
  const end = new Date(start);
  end.setUTCFullYear(year, month, Math.min(start.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate()));
  return end;
}

function minDate(a: Date, b: Date) {
  return a.getTime() <= b.getTime() ? a : b;
}

function publicIntent(intent: Intent) {
  return {
    id: intent.id, kind: intent.kind, code: intent.code,
    billingInterval: intent.billingInterval ?? "month",
    priceCents: intent.priceCents,
    originalPriceCents: intent.originalPriceCents ?? intent.priceCents,
    discountCents: intent.discountCents ?? 0,
    voucherCode: intent.voucherCode ?? null,
    credits: intent.credits, currency: intent.currency, status: intent.status,
    expiresAt: intent.expiresAt, createdAt: intent.createdAt,
    provider: intent.paymentMode === "test" || intent.paymentMode === "live" ? "dodo" as const : "mock" as const,
    providerMode: intent.paymentMode,
    checkoutUrl: intent.checkoutUrl,
  };
}

async function ownedIntent(tx: Transaction, ownerId: string, id: string) {
  const [intent] = await tx.select().from(checkoutIntents).where(and(
    eq(checkoutIntents.id, id), eq(checkoutIntents.ownerUserId, ownerId),
  ));
  if (!intent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return intent;
}

async function accountSubscription(tx: Transaction, ownerId: string) {
  const currentMode = getPaymentProviderMode();
  const mode = currentMode === "test" || currentMode === "live" ? currentMode : "mock";
  const [subscription] = await tx.select().from(mockSubscriptions).where(and(
    eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, mode),
  ));
  return subscription;
}

async function assertBillable(tx: Transaction, ownerId: string) {
  const [review] = await tx.select({ id: billingReviews.intentId }).from(billingReviews)
    .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))).limit(1);
  if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
}

function checkPurchase(kind: string, subscription: Subscription | undefined, now: Date) {
  if (kind === "subscription" && active(subscription, now)) {
    throw stateError("SUBSCRIPTION_ACTIVE", "errors.subscriptionActive");
  }
  if (kind === "topup" && !active(subscription, now)) {
    throw new ApiError(403, "SUBSCRIPTION_REQUIRED", "errors.subscriptionRequired");
  }
}

export async function createCheckout(
  db: Database, ownerId: string, input: z.infer<typeof checkoutInput>, key: string, now = new Date(),
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const intentKey = `create:${createHash("sha256").update(key).digest("hex")}`;
    const billingInterval: BillingInterval = input.kind === "subscription" ? (input.interval ?? "month") : "month";
    const [previous] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, intentKey),
    ));
    if (previous) {
      const normalizedVoucher = input.voucherCode?.trim().toUpperCase() || null;
      if (
        previous.code !== input.code
        || previous.kind !== input.kind
        || previous.billingInterval !== billingInterval
        || (previous.voucherCode ?? null) !== normalizedVoucher
      ) {
        throw stateError("IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return publicIntent(previous);
    }
    await assertBillable(tx, ownerId);
    checkPurchase(input.kind, await accountSubscription(tx, ownerId), now);
    const [{ recent }] = await tx.select({ recent: count() }).from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), gt(checkoutIntents.createdAt, new Date(now.getTime() - 60_000)),
    ));
    if (recent >= 10) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    const plan = input.kind === "subscription" ? await planByCode(tx, input.code) : null;
    const purchase = input.kind === "topup" ? topUps[input.code] : {
      priceCents: plan ? resolvePlanPriceCents(plan, billingInterval) : 0,
      credits: planLimits.parse(plan?.limits).credits,
    };
    const appliedVoucher = input.voucherCode
      ? await validateVoucherForPurchase(tx, ownerId, {
          code: input.voucherCode,
          kind: input.kind,
          itemCode: input.code,
          originalPriceCents: purchase.priceCents,
          paymentMode: "mock",
          now,
        })
      : null;
    const finalPriceCents = appliedVoucher ? appliedVoucher.finalPriceCents : purchase.priceCents;
    const discountCents = appliedVoucher ? appliedVoucher.discountCents : 0;
    const [intent] = await tx.insert(checkoutIntents).values({
      priceCents: finalPriceCents,
      originalPriceCents: purchase.priceCents,
      discountCents,
      voucherId: appliedVoucher?.voucher.id ?? null,
      voucherCode: appliedVoucher?.voucher.code ?? null,
      credits: purchase.credits,
      billingInterval,
      ownerUserId: ownerId, key: intentKey, kind: input.kind, code: input.code,
      planId: plan?.id, currency: plan?.currency ?? "USD", expiresAt: new Date(now.getTime() + 900_000),
      createdAt: now, updatedAt: now,
    }).returning();
    if (appliedVoucher) {
      await reserveVoucherForCheckout(tx, ownerId, {
        voucherId: appliedVoucher.voucher.id,
        checkoutIntentId: intent.id,
        paymentMode: "mock",
        originalPriceCents: purchase.priceCents,
        discountCents,
        finalPriceCents,
      });
    }
    return publicIntent(intent);
  });
}

export async function createProviderCheckout(
  db: Database, ownerId: string, input: z.infer<typeof checkoutInput>, key: string,
  locale: "en" | "id", now = new Date(),
) {
  const mode = dodoMode();
  const billingInterval: BillingInterval = input.kind === "subscription" ? (input.interval ?? "month") : "month";
  const intentKey = `${mode}:create:${createHash("sha256").update(key).digest("hex")}`;
  const prepared = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [previous] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, intentKey),
    ));
    if (previous) {
      const normalizedVoucher = input.voucherCode?.trim().toUpperCase() || null;
      if (
        previous.code !== input.code
        || previous.kind !== input.kind
        || previous.billingInterval !== billingInterval
        || previous.paymentMode !== mode
        || (previous.voucherCode ?? null) !== normalizedVoucher
      ) {
        throw stateError("IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
        .where(eq(user.id, ownerId));
      if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      const [plan] = previous.planId
        ? await tx.select().from(plans).where(eq(plans.id, previous.planId)).limit(1) : [];
      const [voucherRow] = previous.voucherId
        ? await tx.select({ dodoDiscountCode: vouchers.dodoDiscountCode }).from(vouchers)
            .where(eq(vouchers.id, previous.voucherId)).limit(1) : [];
      if (previous.voucherId && !voucherRow?.dodoDiscountCode?.trim()) {
        throw new ApiError(422, "VOUCHER_UNAVAILABLE_FOR_PROVIDER", "errors.voucherUnavailableForProvider");
      }
      return {
        intent: previous,
        account,
        productId: plan ? await planProductId(tx, plan, mode, previous.billingInterval) : undefined,
        dodoDiscountCode: voucherRow?.dodoDiscountCode ?? null,
      };
    }
    await assertBillable(tx, ownerId);
    checkPurchase(input.kind, await accountSubscription(tx, ownerId), now);
    if (input.kind === "subscription") {
      const [pendingSub] = await tx.select({ id: checkoutIntents.id }).from(checkoutIntents).where(and(
        eq(checkoutIntents.ownerUserId, ownerId),
        eq(checkoutIntents.paymentMode, mode),
        eq(checkoutIntents.kind, "subscription"),
        eq(checkoutIntents.status, "PENDING"),
        gt(checkoutIntents.expiresAt, now),
      )).limit(1);
      if (pendingSub) throw stateError("SUBSCRIPTION_CHECKOUT_PENDING", "errors.checkoutUnavailable");
    }
    const [{ recent }] = await tx.select({ recent: count() }).from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), gt(checkoutIntents.createdAt, new Date(now.getTime() - 60_000)),
    ));
    if (recent >= 10) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    const plan = input.kind === "subscription" ? await planByCode(tx, input.code) : null;
    const purchase = input.kind === "topup" ? topUps[input.code] : {
      priceCents: plan ? resolvePlanPriceCents(plan, billingInterval) : 0,
      credits: planLimits.parse(plan?.limits).credits,
    };
    const appliedVoucher = input.voucherCode
      ? await validateVoucherForPurchase(tx, ownerId, {
          code: input.voucherCode,
          kind: input.kind,
          itemCode: input.code,
          originalPriceCents: purchase.priceCents,
          paymentMode: mode,
          now,
        })
      : null;
    const finalPriceCents = appliedVoucher ? appliedVoucher.finalPriceCents : purchase.priceCents;
    const discountCents = appliedVoucher ? appliedVoucher.discountCents : 0;
    const [intent] = await tx.insert(checkoutIntents).values({
      priceCents: finalPriceCents,
      originalPriceCents: purchase.priceCents,
      discountCents,
      voucherId: appliedVoucher?.voucher.id ?? null,
      voucherCode: appliedVoucher?.voucher.code ?? null,
      credits: purchase.credits,
      billingInterval,
      ownerUserId: ownerId, key: intentKey, kind: input.kind, code: input.code,
      planId: plan?.id, currency: plan?.currency ?? "USD", paymentMode: mode,
      expiresAt: new Date(now.getTime() + 900_000), createdAt: now, updatedAt: now,
    }).returning();
    if (appliedVoucher) {
      await reserveVoucherForCheckout(tx, ownerId, {
        voucherId: appliedVoucher.voucher.id,
        checkoutIntentId: intent.id,
        paymentMode: mode,
        originalPriceCents: purchase.priceCents,
        discountCents,
        finalPriceCents,
      });
    }
    const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
      .where(eq(user.id, ownerId));
    if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return {
      intent,
      account,
      productId: plan ? await planProductId(tx, plan, mode, billingInterval) : undefined,
      dodoDiscountCode: appliedVoucher?.voucher.dodoDiscountCode ?? null,
    };
  });
  if (prepared.intent.checkoutUrl) return publicIntent(prepared.intent);

  let session: Awaited<ReturnType<typeof createDodoSession>>;
  try {
    session = await createDodoSession({
      mode, kind: input.kind, code: input.code, interval: billingInterval, productId: prepared.productId, intentId: prepared.intent.id,
      email: prepared.account.email, name: prepared.account.name,
      locale: prepared.account.locale === "id" ? "id" : locale,
      expectedPriceCents: prepared.intent.originalPriceCents ?? prepared.intent.priceCents,
      dodoDiscountCode: prepared.dodoDiscountCode,
    });
  } catch (error) {
    await db.transaction(async (tx) => {
      const [cancelled] = await tx.update(checkoutIntents).set({
        status: "CANCELLED",
        updatedAt: new Date(),
      }).where(and(
        eq(checkoutIntents.id, prepared.intent.id),
        eq(checkoutIntents.paymentMode, mode),
        eq(checkoutIntents.status, "PENDING"),
        isNull(checkoutIntents.providerSessionId),
      )).returning({ id: checkoutIntents.id });
      if (cancelled) {
        await settleVoucherRedemption(tx, prepared.intent.id, "RELEASED");
      }
    }).catch(() => undefined);
    throw error;
  }
  const [updated] = await db.update(checkoutIntents).set({
    providerSessionId: session.sessionId, checkoutUrl: session.checkoutUrl, updatedAt: new Date(),
  }).where(and(eq(checkoutIntents.id, prepared.intent.id), eq(checkoutIntents.paymentMode, mode)))
    .returning();
  if (!updated) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  return publicIntent(updated);
}

export async function readCheckout(db: Database, ownerId: string, id: string) {
  const mode = getPaymentProviderMode();
  if (mode === "off") throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return db.transaction(async (tx) => {
    const intent = await ownedIntent(tx, ownerId, id);
    if (intent.paymentMode !== mode) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return publicIntent(intent);
  });
}

export async function billingActivity(db: Database, ownerId: string) {
  const mode = getPaymentProviderMode();
  if (mode === "off") return { purchases: [], subscription: null, scheduledPlan: null };
  return db.transaction(async (tx) => {
    const [purchases, subscription] = await Promise.all([
      tx.select().from(checkoutIntents).where(and(
        eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.paymentMode, mode),
      ))
        .orderBy(desc(checkoutIntents.createdAt), desc(checkoutIntents.id)).limit(20),
      accountSubscription(tx, ownerId),
    ]);
    const [scheduled] = subscription?.scheduledPlanId
      ? await tx.select({ code: plans.code }).from(plans).where(eq(plans.id, subscription.scheduledPlanId))
      : [];
    return { purchases: purchases.map(publicIntent), subscription, scheduledPlan: scheduled?.code ?? null };
  });
}

async function event(
  tx: Transaction, ownerId: string, key: string, intentId: string, type: string, now: Date,
) {
  await tx.insert(mockPaymentEvents).values({ key, ownerUserId: ownerId, intentId, type, createdAt: now });
}

async function activate(
  tx: Transaction, ownerId: string, planId: string, credits: number, intentId: string, now: Date,
  mode: "mock" | "test" | "live" = "mock", providerSubscriptionId?: string,
  billingInterval: BillingInterval = "month",
) {
  const periodEnd = billingInterval === "year" ? nextYear(now) : nextMonth(now);
  const firstCycleEnd = billingInterval === "year" ? minDate(nextMonth(now), periodEnd) : periodEnd;
  const grantId = await grantCredit(tx, ownerId, "SUBSCRIPTION", `${mode}:subscription:${intentId}`, credits, firstCycleEnd, mode);
  if (!grantId) throw new Error("Activation credit already exists.");
  const values = {
    planId, billingInterval, periodStart: now, periodEnd,
    creditCyclesGranted: 1,
    nextCreditDripAt: billingInterval === "year" ? firstCycleEnd : null,
    endedAt: null, updatedAt: now,
    scheduledPlanId: null, cancelAtPeriodEnd: false, paymentMode: mode,
    providerSubscriptionId: providerSubscriptionId ?? null,
  };
  await tx.insert(mockSubscriptions).values({ ownerUserId: ownerId, ...values })
    .onConflictDoUpdate({ target: [mockSubscriptions.ownerUserId, mockSubscriptions.paymentMode], set: values });
  return grantId;
}

async function confirm(tx: Transaction, intent: Intent, now: Date) {
  if (intent.status === "PAID") return intent;
  if (intent.status !== "PENDING" || intent.expiresAt <= now) {
    throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
  }
  const ownerId = intent.ownerUserId;
  await assertBillable(tx, ownerId);
  checkPurchase(intent.kind, await accountSubscription(tx, ownerId), now);
  await event(tx, ownerId, `mock:paid:${intent.id}`, intent.id, "PAID", now);
  const grantId = intent.kind === "subscription" && intent.planId
    ? await activate(tx, ownerId, intent.planId, intent.credits, intent.id, now, "mock", undefined, intent.billingInterval)
    : await grantCredit(tx, ownerId, "TOPUP", `mock:topup:${intent.id}`, intent.credits, null, "mock");
  if (!grantId) throw new Error("Payment credit already exists.");
  const [paid] = await tx.update(checkoutIntents).set({ status: "PAID", grantId, updatedAt: now })
    .where(eq(checkoutIntents.id, intent.id)).returning();
  await settleVoucherRedemption(tx, intent.id, "REDEEMED");
  if (intent.kind === "subscription") {
    await qualifyReferralOnPaidCheckout(tx, {
      refereeUserId: ownerId,
      planCode: intent.code as PlanCode,
      interval: intent.billingInterval,
      checkoutIntentId: intent.id,
      paymentMode: "mock",
      now,
    });
  }
  return paid;
}

async function refund(tx: Transaction, intent: Intent, now: Date) {
  if (intent.status === "REFUNDED") return intent;
  const { ownerUserId: ownerId, grantId } = intent;
  if (intent.status !== "PAID" || !grantId) {
    throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
  }
  const { grants } = await expireAndReadCredit(tx, ownerId, now);
  const grant = grants.find((item) => item.id === grantId);
  if (!grant) throw new Error("Payment grant is missing.");
  const [{ committed }] = await tx.select({
    committed: sql<number>`coalesce(sum(-${creditLedger.reservedDelta}), 0)`.mapWith(Number),
  }).from(creditLedger).where(and(eq(creditLedger.grantId, grantId), eq(creditLedger.type, "COMMIT")));
  await event(tx, ownerId, `mock:refunded:${intent.id}`, intent.id, "REFUNDED", now);
  await tx.update(creditGrants).set({ revokedAt: now }).where(and(
    eq(creditGrants.id, grantId), isNull(creditGrants.revokedAt),
  ));
  if (grant.available > 0) {
    await tx.insert(creditLedger).values({
      ownerUserId: ownerId, grantId, eventKey: `refund:${intent.id}`,
      type: "ADJUSTMENT", availableDelta: -grant.available, reservedDelta: 0,
    });
  }
  if (grant.reserved > 0 || committed > 0) {
    await tx.insert(billingReviews).values({ ownerUserId: ownerId, intentId: intent.id,
      providerPaymentId: `mock:${intent.id}`, paymentMode: "mock" }).onConflictDoNothing();
  }
  if (intent.kind === "subscription" && grant.expiresAt && intent.planId) {
    await tx.update(mockSubscriptions).set({ endedAt: now, updatedAt: now }).where(and(
      eq(mockSubscriptions.ownerUserId, ownerId),
      eq(mockSubscriptions.paymentMode, "mock"),
      eq(mockSubscriptions.planId, intent.planId),
      eq(mockSubscriptions.periodEnd, grant.expiresAt),
    ));
  }
  const [refunded] = await tx.update(checkoutIntents).set({ status: "REFUNDED", updatedAt: now })
    .where(eq(checkoutIntents.id, intent.id)).returning();
  await clawbackReferralOnRefund(tx, {
    checkoutIntentId: intent.id,
    paymentMode: "mock",
    now,
  });
  return refunded;
}

export async function simulateCheckout(
  db: Database, ownerId: string, id: string, action: z.infer<typeof paymentAction>["action"], now = new Date(),
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const intent = await ownedIntent(tx, ownerId, id);
    if (intent.paymentMode !== "mock") {
      throw stateError("INVALID_PAYMENT_MODE", "errors.checkoutUnavailable");
    }
    if (action === "confirm") return publicIntent(await confirm(tx, intent, now));
    if (action === "refund") return publicIntent(await refund(tx, intent, now));
    if (intent.status === "CANCELLED") return publicIntent(intent);
    if (intent.status !== "PENDING") throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
    await event(tx, ownerId, `mock:cancelled:${intent.id}`, intent.id, "CANCELLED", now);
    const [cancelled] = await tx.update(checkoutIntents).set({ status: "CANCELLED", updatedAt: now })
      .where(eq(checkoutIntents.id, id)).returning();
    await settleVoucherRedemption(tx, id, "RELEASED");
    return publicIntent(cancelled);
  });
}

export async function scheduleSubscription(
  db: Database, ownerId: string, code: PlanCode | null, now = new Date(),
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const subscription = await accountSubscription(tx, ownerId);
    if (!active(subscription, now)) throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    const plan = code ? await planByCode(tx, code) : null;
    if (plan) await assertBillable(tx, ownerId);
    await tx.update(mockSubscriptions).set({
      scheduledPlanId: plan?.id ?? null, cancelAtPeriodEnd: !plan, updatedAt: now,
    }).where(and(eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, "mock")));
    return { periodEnd: subscription.periodEnd, scheduledPlan: plan?.code ?? null, cancelAtPeriodEnd: !plan };
  });
}

export async function changeSubscription(
  db: Database,
  ownerId: string,
  code: PlanCode | null,
  now = new Date(),
  requestedInterval?: BillingInterval,
) {
  if (!paymentAvailable()) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  if (getPaymentProviderMode() === "mock") return scheduleSubscription(db, ownerId, code, now);
  const mode = dodoMode();
  const { subscription, plan, productId, targetInterval } = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const subscription = await accountSubscription(tx, ownerId);
    if (!active(subscription, now) || !subscription.providerSubscriptionId) {
      throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    }
    if (code) await assertBillable(tx, ownerId);
    const plan = code ? await planByCode(tx, code) : null;
    const targetInterval: BillingInterval = requestedInterval ?? subscription.billingInterval ?? "month";
    return {
      subscription,
      plan,
      targetInterval,
      productId: plan ? await planProductId(tx, plan, mode, targetInterval) : null,
    };
  });
  const subscriptionId = subscription.providerSubscriptionId;
  if (!subscriptionId) throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
  const client = dodoClient(mode);
  const remote = await client.subscriptions.retrieve(subscriptionId);
  const nextBill = new Date(remote.next_billing_date);
  if (remote.status !== "active" || !Number.isFinite(nextBill.getTime()) || nextBill <= now) {
    throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
  }
  if (plan) {
    if (!productId) throw new ApiError(503, "PLAN_PRODUCT_UNVERIFIED", "errors.unavailable");
    if (remote.cancel_at_next_billing_date || remote.product_id === productId ||
      (remote.scheduled_change && remote.scheduled_change.product_id !== productId)) {
      throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    }
    if (!remote.scheduled_change) {
      await validateDodoProduct(client, productId, "subscription", resolvePlanPriceCents(plan, targetInterval), targetInterval);
      await client.subscriptions.changePlan(subscriptionId, {
        product_id: productId, quantity: 1, effective_at: "next_billing_date",
        proration_billing_mode: "full_immediately", on_payment_failure: "prevent_change",
      }, { idempotencyKey: `kisalora:${subscriptionId}:${nextBill.toISOString()}:${plan.code}:${targetInterval}` });
    }
  } else {
    if (remote.scheduled_change) throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    if (!remote.cancel_at_next_billing_date) await client.subscriptions.update(subscriptionId, { cancel_at_next_billing_date: true });
  }
  const confirmed = await client.subscriptions.retrieve(subscriptionId);
  const confirmedProduct = confirmed.scheduled_change?.product_id;
  if ((plan && confirmedProduct !== productId)
    || (!plan && !confirmed.cancel_at_next_billing_date)) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  await db.update(mockSubscriptions).set({
    scheduledPlanId: plan?.id ?? null, cancelAtPeriodEnd: confirmed.cancel_at_next_billing_date, updatedAt: new Date(),
  }).where(and(eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, mode),
    eq(mockSubscriptions.providerSubscriptionId, subscriptionId), eq(mockSubscriptions.periodEnd, subscription.periodEnd)));
  return { periodEnd: nextBill, scheduledPlan: plan?.code ?? null, cancelAtPeriodEnd: confirmed.cancel_at_next_billing_date };
}

export async function createBillingPortal(db: Database, ownerId: string, locale: "en" | "id") {
  const mode = dodoMode();
  const subscription = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    return accountSubscription(tx, ownerId);
  });
  if (!subscription?.providerSubscriptionId) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const client = dodoClient(mode);
  const remote = await client.subscriptions.retrieve(subscription.providerSubscriptionId);
  const { url } = getAuthConfig();
  const session = await client.customers.customerPortal.create(remote.customer.customer_id, {
    return_url: `${url}/${locale}/studio/billing`,
  });
  return { checkoutUrl: dodoHostedUrl(session.link) };
}

export async function simulateRenewal(db: Database, ownerId: string, periodEnd: Date, now = new Date()) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const key = `renew:${periodEnd.toISOString()}`;
    const [prior] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, key),
    ));
    if (prior) return publicIntent(prior);
    const subscription = await accountSubscription(tx, ownerId);
    if (!subscription || subscription.endedAt || subscription.cancelAtPeriodEnd
      || subscription.periodEnd.getTime() !== periodEnd.getTime() || periodEnd > now) {
      throw stateError("RENEWAL_UNAVAILABLE", "errors.renewalUnavailable");
    }
    await assertBillable(tx, ownerId);
    const [plan] = await tx.select().from(plans)
      .where(eq(plans.id, subscription.scheduledPlanId ?? subscription.planId));
    if (!plan || !plan.priceCents) throw new ApiError(503, "PLAN_UNAVAILABLE", "errors.unavailable");
    const credits = planLimits.parse(plan.limits).credits;
    const interval = subscription.billingInterval ?? "month";
    const renewalPriceCents = resolvePlanPriceCents(plan, interval);
    const [intent] = await tx.insert(checkoutIntents).values({
      ownerUserId: ownerId, key, kind: "subscription", code: plan.code, billingInterval: interval, planId: plan.id,
      priceCents: renewalPriceCents, currency: plan.currency, credits, status: "PAID",
      expiresAt: now, createdAt: now, updatedAt: now,
    }).returning();
    await event(tx, ownerId, `mock:renewed:${intent.id}`, intent.id, "RENEWED", now);
    const grantId = await activate(tx, ownerId, plan.id, credits, intent.id, now, "mock", undefined, interval);
    const [paid] = await tx.update(checkoutIntents).set({ grantId })
      .where(eq(checkoutIntents.id, intent.id)).returning();
    return publicIntent(paid);
  });
}

function providerPeriod(event: Extract<ReturnType<typeof unwrapDodoWebhook>, { type: "payment.succeeded" }>, subscriptionId: string) {
  const period = event.data.service_periods.find((entry) => entry.subscription_id === subscriptionId);
  const start = period ? new Date(period.starts_at) : null;
  const end = period ? new Date(period.ends_at) : null;
  if (!start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  return { start, end };
}

function resolveUsdPaymentAmount(payment: Extract<ReturnType<typeof unwrapDodoWebhook>, { type: "payment.succeeded" }>["data"]) {
  if (payment.currency === "USD") {
    const tax = typeof payment.tax === "number" && Number.isFinite(payment.tax) && payment.tax >= 0 ? payment.tax : 0;
    return payment.total_amount - tax;
  }
  if (payment.settlement_currency === "USD" && typeof payment.settlement_amount === "number" && Number.isFinite(payment.settlement_amount)) {
    const tax = typeof payment.settlement_tax === "number" && Number.isFinite(payment.settlement_tax) && payment.settlement_tax >= 0
      ? payment.settlement_tax : 0;
    return payment.settlement_amount - tax;
  }
  throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
}

async function resolveExpectedRenewalDiscountedCents(
  tx: Transaction,
  ownerUserId: string,
  subscriptionId: string,
  mode: "test" | "live",
  planPriceCents: number,
): Promise<number | null> {
  const literalPrefix = `dodo:${mode}:period:${subscriptionId}:`;
  const prefixMatch = sql`left(${creditGrants.sourceEvent}, ${literalPrefix.length}) = ${literalPrefix}`;
  const [original] = await tx
    .select({
      voucher: vouchers,
    })
    .from(checkoutIntents)
    .innerJoin(creditGrants, eq(creditGrants.id, checkoutIntents.grantId))
    .innerJoin(vouchers, eq(vouchers.id, checkoutIntents.voucherId))
    .where(and(
      eq(checkoutIntents.ownerUserId, ownerUserId),
      eq(checkoutIntents.paymentMode, mode),
      eq(checkoutIntents.kind, "subscription"),
      eq(checkoutIntents.status, "PAID"),
      eq(creditGrants.ownerUserId, ownerUserId),
      prefixMatch,
    ))
    .limit(1);
  if (!original) return null;
  const [{ grantedCount }] = await tx
    .select({ grantedCount: count() })
    .from(creditGrants)
    .where(and(
      eq(creditGrants.ownerUserId, ownerUserId),
      eq(creditGrants.mode, mode),
      prefixMatch,
    ));
  const maxCycles = original.voucher.recurringCycles;
  if (maxCycles !== null && Number(grantedCount) >= maxCycles) return null;
  return calculateVoucherDiscount(planPriceCents, {
    discountType: original.voucher.discountType,
    percentBps: original.voucher.percentBps,
    fixedAmountCents: original.voucher.fixedAmountCents,
    maxDiscountCents: original.voucher.maxDiscountCents,
    minPurchaseCents: original.voucher.minPurchaseCents,
    appliesTo: original.voucher.appliesTo,
    allowedPlanCodes: original.voucher.allowedPlanCodes,
  }).finalPriceCents;
}

class ReconciliationMismatchError extends ApiError {
  constructor(
    public readonly review: { ownerUserId: string; intentId: string | null; providerPaymentId: string },
  ) {
    super(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
}

async function holdRefundedCredits(
  tx: Transaction, paymentId: string, mode: "test" | "live", now: Date,
) {
  const [grant] = await tx.select().from(creditGrants).where(and(
    eq(creditGrants.providerPaymentId, paymentId), eq(creditGrants.mode, mode),
  ));
  if (!grant) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  await lockVerifiedOwner(tx, grant.ownerUserId);
  await tx.update(creditGrants).set({ revokedAt: now }).where(and(
    eq(creditGrants.id, grant.id), isNull(creditGrants.revokedAt),
  ));
  const { grants } = await expireAndReadCredit(tx, grant.ownerUserId, now);
  const balance = grants.find((item) => item.id === grant.id);
  if (!balance) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  if (balance.available > 0) {
    const [inserted] = await tx.insert(creditLedger).values({
      ownerUserId: grant.ownerUserId, grantId: grant.id,
      eventKey: `provider-refund:${paymentId}`, type: "ADJUSTMENT",
      availableDelta: -balance.available, reservedDelta: 0,
    }).onConflictDoNothing().returning({ id: creditLedger.id });
    if (!inserted) {
      await tx.insert(creditLedger).values({
        ownerUserId: grant.ownerUserId, grantId: grant.id,
        eventKey: `provider-revoke:${paymentId}:${balance.available}:${now.getTime()}`, type: "ADJUSTMENT",
        availableDelta: -balance.available, reservedDelta: 0,
      }).onConflictDoNothing();
    }
  }
  const [intent] = await tx.select({ id: checkoutIntents.id }).from(checkoutIntents).where(and(
    eq(checkoutIntents.grantId, grant.id), eq(checkoutIntents.ownerUserId, grant.ownerUserId),
  )).limit(1);
  if (intent) {
    await tx.update(checkoutIntents).set({ status: "REFUNDED", updatedAt: now }).where(and(
      eq(checkoutIntents.id, intent.id), eq(checkoutIntents.status, "PAID"),
    ));
  }
  if (grant.source === "SUBSCRIPTION" && grant.expiresAt) {
    await tx.update(mockSubscriptions).set({ endedAt: now, cancelAtPeriodEnd: false, updatedAt: now }).where(and(
      eq(mockSubscriptions.ownerUserId, grant.ownerUserId),
      eq(mockSubscriptions.paymentMode, mode),
      eq(mockSubscriptions.periodEnd, grant.expiresAt),
    ));
  }
  await tx.insert(billingReviews).values({ ownerUserId: grant.ownerUserId, intentId: intent?.id ?? null,
    providerPaymentId: paymentId, paymentMode: mode })
    .onConflictDoNothing();
  await clawbackReferralOnRefund(tx, {
    checkoutIntentId: intent?.id ?? null,
    providerPaymentId: paymentId,
    paymentMode: mode,
    now,
  });
}

export async function processDodoWebhook(db: Database, rawBody: string, headers: Headers) {
  const mode = dodoMode();
  const eventId = headers.get("webhook-id")?.trim();
  if (!eventId || eventId.length > 128) throw new ApiError(401, "INVALID_WEBHOOK", "errors.unauthenticated");
  let event: ReturnType<typeof unwrapDodoWebhook>;
  try {
    event = unwrapDodoWebhook(rawBody, headers, mode);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof SyntaxError) throw new ApiError(400, "WEBHOOK_INVALID", "errors.validation");
    throw new ApiError(401, "WEBHOOK_INVALID", "errors.forbidden");
  }
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:${eventId}`}), 5840301)`);
      const [prior] = await tx.select({ eventId: paymentWebhookEvents.eventId }).from(paymentWebhookEvents)
        .where(eq(paymentWebhookEvents.eventId, eventId));
      if (prior) {
        await tx.delete(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, eventId));
        return { received: true, duplicate: true };
      }

      if (event.type === "payment.succeeded") {
        const payment = event.data;
        const [credited] = await tx.select({ id: creditGrants.id }).from(creditGrants).where(and(
          eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, payment.payment_id),
        ));
        if (credited) {
          await tx.insert(paymentWebhookEvents).values({ eventId, paymentMode: mode, eventType: event.type });
          await tx.delete(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, eventId));
          return { received: true, duplicate: true };
        }
        const intentId = z.uuid().safeParse(payment.metadata.kisalora_intent_id);
        const product = payment.product_cart?.length === 1 ? payment.product_cart[0] : null;
        if (!product || product.quantity !== 1) {
          throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
        }
        const paidNetCents = resolveUsdPaymentAmount(payment);
        const now = new Date();
        const intent = intentId.success ? (await tx.select().from(checkoutIntents).where(and(
          eq(checkoutIntents.id, intentId.data), eq(checkoutIntents.paymentMode, mode),
        )).for("update"))[0] : undefined;
        if (intent?.status === "PENDING") {
          let expectedProduct: string | null;
          if (intent.kind === "subscription" && intent.planId) {
            const [plan] = await tx.select().from(plans).where(eq(plans.id, intent.planId)).limit(1);
            expectedProduct = plan ? await planProductId(tx, plan, mode, intent.billingInterval) : null;
          } else {
            expectedProduct = productCode("topup", intent.code, mode);
          }
          if (product.product_id !== expectedProduct || payment.checkout_session_id !== intent.providerSessionId) {
            throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
          }
          if (paidNetCents !== intent.priceCents) {
            throw new ReconciliationMismatchError({
              ownerUserId: intent.ownerUserId,
              intentId: intent.id,
              providerPaymentId: payment.payment_id,
            });
          }
          let grantId: string | null = null;
          let subscriptionId: string | null = null;
          if (intent.kind === "subscription" && intent.planId) {
            subscriptionId = payment.subscription_ids[0] ?? null;
            if (!subscriptionId || payment.subscription_ids.length !== 1) {
              throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
            }
            await lockVerifiedOwner(tx, intent.ownerUserId);
            const [existingSub] = await tx.select().from(mockSubscriptions).where(and(
              eq(mockSubscriptions.ownerUserId, intent.ownerUserId),
              eq(mockSubscriptions.paymentMode, mode),
            )).for("update");
            if (active(existingSub, now) && existingSub.providerSubscriptionId && existingSub.providerSubscriptionId !== subscriptionId) {
              throw new ReconciliationMismatchError({
                ownerUserId: intent.ownerUserId,
                intentId: intent.id,
                providerPaymentId: payment.payment_id,
              });
            }
            const period = providerPeriod(event, subscriptionId);
            const isAnnual = intent.billingInterval === "year";
            const firstGrantExpiry = isAnnual ? minDate(nextMonth(period.start), period.end) : period.end;
            grantId = await grantCredit(tx, intent.ownerUserId, "SUBSCRIPTION",
              `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`, intent.credits, firstGrantExpiry, mode, payment.payment_id);
            if (grantId) {
              await tx.insert(mockSubscriptions).values({
                ownerUserId: intent.ownerUserId, planId: intent.planId, billingInterval: intent.billingInterval,
                periodStart: period.start, periodEnd: period.end,
                creditCyclesGranted: 1,
                nextCreditDripAt: isAnnual && firstGrantExpiry < period.end ? firstGrantExpiry : null,
                endedAt: null, scheduledPlanId: null, cancelAtPeriodEnd: false,
                paymentMode: mode, providerSubscriptionId: subscriptionId,
              }).onConflictDoUpdate({
                target: [mockSubscriptions.ownerUserId, mockSubscriptions.paymentMode],
                set: {
                  planId: intent.planId, billingInterval: intent.billingInterval,
                  periodStart: period.start, periodEnd: period.end,
                  creditCyclesGranted: 1,
                  nextCreditDripAt: isAnnual && firstGrantExpiry < period.end ? firstGrantExpiry : null,
                  endedAt: null, scheduledPlanId: null, cancelAtPeriodEnd: false,
                  providerSubscriptionId: subscriptionId, updatedAt: now,
                },
              });
            }
          } else if (intent.kind === "topup" && payment.subscription_ids.length === 0) {
            grantId = await grantCredit(tx, intent.ownerUserId, "TOPUP",
              `dodo:${mode}:payment:${payment.payment_id}`, intent.credits, null, mode, payment.payment_id);
          }
          if (!grantId) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
          await tx.update(checkoutIntents).set({
            status: "PAID", grantId, providerPaymentId: payment.payment_id, updatedAt: now,
          }).where(eq(checkoutIntents.id, intent.id));
          await settleVoucherRedemption(tx, intent.id, "REDEEMED");
          if (intent.kind === "subscription") {
            await qualifyReferralOnPaidCheckout(tx, {
              refereeUserId: intent.ownerUserId,
              planCode: intent.code as PlanCode,
              interval: intent.billingInterval,
              checkoutIntentId: intent.id,
              providerPaymentId: payment.payment_id,
              paymentMode: mode,
              now,
            });
          }
        } else if (payment.subscription_ids.length === 1 && product.product_id) {
          const subscriptionId = payment.subscription_ids[0];
          const [subscription] = await tx.select().from(mockSubscriptions).where(and(
            eq(mockSubscriptions.providerSubscriptionId, subscriptionId), eq(mockSubscriptions.paymentMode, mode),
          )).for("update");
          const mappedPlan = await planForProduct(tx, mode, product.product_id);
          const plan = mappedPlan?.plan ?? null;
          const mappedInterval: BillingInterval = mappedPlan?.interval ?? subscription?.billingInterval ?? "month";
          if (!subscription || !plan || (intent && intent.status !== "PAID")) {
            throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
          }
          const expectedPlanPriceCents = resolvePlanPriceCents(plan, mappedInterval);
          if (paidNetCents !== expectedPlanPriceCents) {
            const expectedDiscounted = await resolveExpectedRenewalDiscountedCents(
              tx, subscription.ownerUserId, subscriptionId, mode, expectedPlanPriceCents,
            );
            if (expectedDiscounted === null || paidNetCents !== expectedDiscounted) {
              throw new ReconciliationMismatchError({
                ownerUserId: subscription.ownerUserId,
                intentId: intent?.id ?? null,
                providerPaymentId: payment.payment_id,
              });
            }
          }
          const period = providerPeriod(event, subscriptionId);
          const isAnnual = mappedInterval === "year";
          const firstGrantExpiry = isAnnual ? minDate(nextMonth(period.start), period.end) : period.end;
          const grantId = await grantCredit(tx, subscription.ownerUserId, "SUBSCRIPTION",
            `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`,
            planLimits.parse(plan.limits).credits, firstGrantExpiry, mode, payment.payment_id);
          if (grantId && period.start >= subscription.periodStart) await tx.update(mockSubscriptions).set({
            planId: plan.id, billingInterval: mappedInterval, periodStart: period.start, periodEnd: period.end,
            creditCyclesGranted: 1,
            nextCreditDripAt: isAnnual && firstGrantExpiry < period.end ? firstGrantExpiry : null,
            endedAt: null, cancelAtPeriodEnd: false,
            scheduledPlanId: null, updatedAt: now,
          }).where(and(
            eq(mockSubscriptions.ownerUserId, subscription.ownerUserId),
            eq(mockSubscriptions.paymentMode, mode),
          ));
        } else {
          throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
        }
      } else if (event.type === "refund.succeeded") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date());
      } else if (event.type === "dispute.opened" || event.type === "dispute.lost") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date());
      } else if (
        event.type === "subscription.cancelled"
        || event.type === "subscription.expired"
        || event.type === "subscription.on_hold"
        || event.type === "subscription.plan_changed"
        || event.type === "subscription.updated"
      ) {
        const subData = event.data;
        const [subscription] = await tx.select().from(mockSubscriptions).where(and(
          eq(mockSubscriptions.providerSubscriptionId, subData.subscription_id),
          eq(mockSubscriptions.paymentMode, mode),
        )).for("update");
        if (subscription) {
          const now = new Date();
          const whereClause = and(
            eq(mockSubscriptions.ownerUserId, subscription.ownerUserId),
            eq(mockSubscriptions.paymentMode, mode),
            eq(mockSubscriptions.providerSubscriptionId, subData.subscription_id),
          );
          if (event.type === "subscription.cancelled") {
            const ended = subData.cancelled_at ? new Date(subData.cancelled_at) : now;
            await tx.update(mockSubscriptions).set({
              endedAt: Number.isFinite(ended.getTime()) ? ended : now,
              cancelAtPeriodEnd: false,
              scheduledPlanId: null,
              updatedAt: now,
            }).where(whereClause);
          } else if (event.type === "subscription.expired") {
            const ended = subData.expires_at ? new Date(subData.expires_at) : now;
            await tx.update(mockSubscriptions).set({
              endedAt: Number.isFinite(ended.getTime()) ? ended : now,
              cancelAtPeriodEnd: false,
              scheduledPlanId: null,
              updatedAt: now,
            }).where(whereClause);
          } else if (event.type === "subscription.on_hold") {
            await tx.update(mockSubscriptions).set({
              endedAt: now,
              updatedAt: now,
            }).where(whereClause);
          } else if (event.type === "subscription.plan_changed") {
            const mappedNext = await planForProduct(tx, mode, subData.product_id);
            if (!mappedNext) {
              throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
            }
            const nextStart = new Date(subData.previous_billing_date);
            const nextEnd = new Date(subData.next_billing_date);
            await tx.update(mockSubscriptions).set({
              planId: mappedNext.plan.id,
              billingInterval: mappedNext.interval,
              scheduledPlanId: null,
              cancelAtPeriodEnd: subData.cancel_at_next_billing_date,
              ...(Number.isFinite(nextStart.getTime()) && Number.isFinite(nextEnd.getTime()) && nextEnd > nextStart
                ? { periodStart: nextStart, periodEnd: nextEnd }
                : {}),
              updatedAt: now,
            }).where(whereClause);
          } else if (event.type === "subscription.updated") {
            const scheduledProductId = subData.scheduled_change?.product_id ?? null;
            const mappedScheduled = scheduledProductId ? await planForProduct(tx, mode, scheduledProductId) : null;
            if (scheduledProductId && !mappedScheduled) {
              throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
            }
            const nextEnd = new Date(subData.next_billing_date);
            await tx.update(mockSubscriptions).set({
              cancelAtPeriodEnd: subData.cancel_at_next_billing_date,
              scheduledPlanId: mappedScheduled?.plan.id ?? null,
              ...(Number.isFinite(nextEnd.getTime()) && nextEnd > subscription.periodStart
                ? { periodEnd: nextEnd }
                : {}),
              ...(subData.status === "cancelled" || subData.status === "expired"
                ? { endedAt: now }
                : {}),
              updatedAt: now,
            }).where(whereClause);
          }
        }
      }

      await tx.insert(paymentWebhookEvents).values({ eventId, paymentMode: mode, eventType: event.type });
      await tx.delete(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, eventId));
      return { received: true, duplicate: false };
    });
  } catch (error) {
    if (error instanceof ReconciliationMismatchError) {
      try {
        await db.insert(billingReviews).values({
          ownerUserId: error.review.ownerUserId,
          intentId: error.review.intentId,
          providerPaymentId: error.review.providerPaymentId,
          paymentMode: mode,
        }).onConflictDoNothing();
      } catch {
        console.error("[billing] Could not record a reconciliation mismatch review.");
      }
    }
    const code = error instanceof ApiError ? z.string().regex(/^[A-Z0-9_]{1,48}$/).safeParse(error.code) : null;
    const failureCode = code?.success ? code.data : "WEBHOOK_PROCESSING_FAILED";
    try {
      await db.insert(paymentWebhookFailures).values({ eventId, paymentMode: mode, failureCode, attempts: 1 })
        .onConflictDoUpdate({ target: paymentWebhookFailures.eventId, set: {
          paymentMode: mode, failureCode, attempts: sql`${paymentWebhookFailures.attempts} + 1`, lastSeenAt: new Date(),
        } });
    } catch {
      console.error("[billing] Could not record a verified webhook processing failure.");
    }
    throw error;
  }
}

/**
 * Safely drips monthly credits (cycles 2..12) for active annual subscriptions
 * so users never receive 12 months of Fal API exposure upfront on Day 1.
 */
export async function processAnnualCreditDrips(db: Database, now = new Date()): Promise<number> {
  const candidates = await db
    .select({
      ownerUserId: mockSubscriptions.ownerUserId,
      paymentMode: mockSubscriptions.paymentMode,
    })
    .from(mockSubscriptions)
    .where(and(
      eq(mockSubscriptions.billingInterval, "year"),
      isNull(mockSubscriptions.endedAt),
      lte(mockSubscriptions.nextCreditDripAt, now),
      gt(mockSubscriptions.periodEnd, now),
      sql`${mockSubscriptions.creditCyclesGranted} < 12`,
    ))
    .limit(50);

  let dripped = 0;
  for (const candidate of candidates) {
    const granted = await db.transaction(async (tx) => {
      const [sub] = await tx
        .select()
        .from(mockSubscriptions)
        .where(and(
          eq(mockSubscriptions.ownerUserId, candidate.ownerUserId),
          eq(mockSubscriptions.paymentMode, candidate.paymentMode),
        ))
        .for("update");
      if (
        !sub
        || sub.billingInterval !== "year"
        || sub.endedAt
        || !sub.nextCreditDripAt
        || sub.nextCreditDripAt > now
        || sub.periodEnd <= now
        || sub.creditCyclesGranted >= 12
      ) {
        return false;
      }
      const [openReview] = await tx
        .select({ id: billingReviews.id })
        .from(billingReviews)
        .where(and(eq(billingReviews.ownerUserId, sub.ownerUserId), isNull(billingReviews.resolvedAt)))
        .limit(1);
      if (openReview) return false;

      const [plan] = await tx.select().from(plans).where(eq(plans.id, sub.planId)).limit(1);
      if (!plan) return false;
      const credits = planLimits.parse(plan.limits).credits;
      const nextCycle = sub.creditCyclesGranted + 1;
      const cycleStart = sub.nextCreditDripAt;
      const cycleEnd = minDate(nextMonth(cycleStart), sub.periodEnd);
      const mode = sub.paymentMode === "test" || sub.paymentMode === "live" ? sub.paymentMode : "mock";
      const sourceEvent = `annual_drip:${mode}:${sub.ownerUserId}:${sub.periodStart.toISOString()}:cycle:${nextCycle}`;
      await grantCredit(tx, sub.ownerUserId, "SUBSCRIPTION", sourceEvent, credits, cycleEnd, mode);
      await tx
        .update(mockSubscriptions)
        .set({
          creditCyclesGranted: nextCycle,
          nextCreditDripAt: nextCycle < 12 && cycleEnd < sub.periodEnd ? cycleEnd : null,
          updatedAt: now,
        })
        .where(and(
          eq(mockSubscriptions.ownerUserId, sub.ownerUserId),
          eq(mockSubscriptions.paymentMode, sub.paymentMode),
        ));
      return true;
    });
    if (granted) dripped += 1;
  }
  return dripped;
}
