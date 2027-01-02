import { createHash } from "node:crypto";
import type DodoPayments from "dodopayments";
import { and, count, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  auditLogs, billingReviews, checkoutIntents, creditGrants, creditLedger, mockPaymentEvents, mockSubscriptions,
  paymentWebhookEvents, paymentWebhookFailures, planProductMappings, plans, user, vouchers,
  type BillingInterval,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig, getPaymentProviderMode, paymentAvailable, simulationEnabled } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { findActiveAccountBan, notActivelyBanned } from "@/modules/account/ban-predicate";
import { expireAndReadCredit, grantCredit, lockAccountOwner, lockVerifiedOwner } from "@/modules/credit/ledger";
import { planLimits, resolvePlanPriceCents, type PlanCode } from "@/modules/plans/catalog";
import { clawbackReferralOnRefund, qualifyReferralOnPaidCheckout } from "@/modules/referral/service";
import { type BillingReviewReasonCode, type checkoutInput, type paymentAction, type TopUpCode } from "./contracts";
import { resolveTopUpPack } from "./topups";
import { calculateVoucherDiscount, reserveVoucherForCheckout, settleVoucherRedemption, validateVoucherForPurchase } from "./vouchers";
import {
  createDodoSession, dodoClient, dodoHostedUrl, dodoMode, mapDodoUpstreamError,
  productCode, unwrapDodoWebhook, validateDodoProduct, type DodoMode, type LocalVoucherDodoSpec,
} from "./dodo-provider";
import { syncRefundRequestFromDodoWebhookTx } from "./refund-webhook-sync";

const MOCK_CHECKOUT_TTL_MS = 900_000; // 15 minutes
export const DODO_CHECKOUT_TTL_MS = 24 * 3_600_000; // 24 hours (matches Dodo hosted session lifetime)

const validProviderStatuses = new Set([
  "pending", "active", "past_due", "on_hold", "paused", "cancelled", "failed", "expired",
]);

function normalizeProviderStatus(value: string | null | undefined): string | null {
  if (!value) return null;
  return validProviderStatuses.has(value) ? value : null;
}

function safeDate(value: string | null | undefined, fallback: Date): Date {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : fallback;
}

function optionalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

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

export async function planProductId(
  tx: Transaction,
  plan: typeof plans.$inferSelect,
  mode: DodoMode,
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

function optionalTopUpProductCode(code: string, mode: DodoMode): string | undefined {
  try {
    return productCode("topup", code, mode);
  } catch {
    return undefined;
  }
}

export async function topUpProductId(
  tx: Transaction,
  code: string,
  mode: DodoMode,
  options?: { allowMissing?: boolean },
) {
  const pack = await resolveTopUpPack(tx, code as TopUpCode, { includeInactive: true }).catch(() => null);
  const dbId = pack
    ? (mode === "test" ? pack.dodoProductIdTest : pack.dodoProductIdLive)?.trim()
    : undefined;
  if (dbId) return dbId;
  if (options?.allowMissing) return optionalTopUpProductCode(code, mode);
  return productCode("topup", code, mode);
}

const log = createLogger("billing-service");

export async function planForProduct(
  tx: Transaction,
  mode: DodoMode,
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

export function publicIntent(intent: Intent) {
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
  const [review] = await tx.select({ id: billingReviews.id }).from(billingReviews)
    .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))).limit(1);
  if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
}

function checkPurchase(kind: string, subscription: Subscription | undefined, now: Date) {
  if (kind === "subscription" && active(subscription, now)) {
    throw stateError("SUBSCRIPTION_ACTIVE", "errors.subscriptionActive");
  }
  // Top-ups are open to all plans including Explorer (free) per owner decision.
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
    const topUpPack = input.kind === "topup" ? await resolveTopUpPack(tx, input.code) : null;
    const purchase = input.kind === "topup"
      ? { priceCents: topUpPack!.priceCents, credits: topUpPack!.credits }
      : {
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
      planId: plan?.id, currency: plan?.currency ?? "USD", expiresAt: new Date(now.getTime() + MOCK_CHECKOUT_TTL_MS),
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
        itemKind: input.kind,
        itemCode: input.code,
        billingInterval,
        now,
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
      if (previous.status === "CANCELLED") {
        throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
      }
      if (previous.status !== "PENDING") {
        return {
          intent: previous,
          account: null,
          productId: undefined,
          dodoDiscountCode: null,
          dodoDiscountSpec: null,
        };
      }
      const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
        .where(eq(user.id, ownerId));
      if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      const [plan] = previous.planId
        ? await tx.select().from(plans).where(eq(plans.id, previous.planId)).limit(1) : [];
      const [voucherRow] = previous.voucherId
        ? await tx.select().from(vouchers)
            .where(eq(vouchers.id, previous.voucherId)).limit(1) : [];
      if (previous.voucherId && !voucherRow?.dodoDiscountCode?.trim()) {
        throw new ApiError(422, "VOUCHER_UNAVAILABLE_FOR_PROVIDER", "billing.voucherUnavailableForProvider");
      }
      const dodoDiscountSpec: LocalVoucherDodoSpec | null = voucherRow
        ? {
            discountType: voucherRow.discountType,
            percentBps: voucherRow.percentBps,
            fixedAmountCents: voucherRow.fixedAmountCents,
            maxDiscountCents: voucherRow.maxDiscountCents,
            minPurchaseCents: voucherRow.minPurchaseCents,
            recurringCycles: voucherRow.recurringCycles,
            startsAt: voucherRow.startsAt,
            firstPurchaseOnly: voucherRow.firstPurchaseOnly,
          }
        : null;
      return {
        intent: previous,
        account,
        productId: plan
          ? await planProductId(tx, plan, mode, previous.billingInterval)
          : await topUpProductId(tx, previous.code, mode, { allowMissing: true }),
        dodoDiscountCode: voucherRow?.dodoDiscountCode ?? null,
        dodoDiscountSpec,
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
    const topUpPack = input.kind === "topup" ? await resolveTopUpPack(tx, input.code) : null;
    const purchase = input.kind === "topup"
      ? { priceCents: topUpPack!.priceCents, credits: topUpPack!.credits }
      : {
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
      expiresAt: new Date(now.getTime() + DODO_CHECKOUT_TTL_MS), createdAt: now, updatedAt: now,
    }).returning();
    if (appliedVoucher) {
      await reserveVoucherForCheckout(tx, ownerId, {
        voucherId: appliedVoucher.voucher.id,
        checkoutIntentId: intent.id,
        paymentMode: mode,
        originalPriceCents: purchase.priceCents,
        discountCents,
        finalPriceCents,
        itemKind: input.kind,
        itemCode: input.code,
        billingInterval,
        now,
      });
    }
    const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
      .where(eq(user.id, ownerId));
    if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const resolvedProductId = plan
      ? await planProductId(tx, plan, mode, billingInterval)
      : (mode === "test" ? topUpPack?.dodoProductIdTest?.trim() : topUpPack?.dodoProductIdLive?.trim())
        || optionalTopUpProductCode(input.code, mode);
    const dodoDiscountSpec: LocalVoucherDodoSpec | null = appliedVoucher
      ? {
          discountType: appliedVoucher.voucher.discountType,
          percentBps: appliedVoucher.voucher.percentBps,
          fixedAmountCents: appliedVoucher.voucher.fixedAmountCents,
          maxDiscountCents: appliedVoucher.voucher.maxDiscountCents,
          minPurchaseCents: appliedVoucher.voucher.minPurchaseCents,
          recurringCycles: appliedVoucher.voucher.recurringCycles,
          startsAt: appliedVoucher.voucher.startsAt,
          firstPurchaseOnly: appliedVoucher.voucher.firstPurchaseOnly,
        }
      : null;
    return {
      intent,
      account,
      productId: resolvedProductId,
      dodoDiscountCode: appliedVoucher?.voucher.dodoDiscountCode ?? null,
      dodoDiscountSpec,
    };
  });
  if (prepared.intent.status !== "PENDING" || prepared.intent.checkoutUrl || !prepared.account) {
    return publicIntent(prepared.intent);
  }

  let session: Awaited<ReturnType<typeof createDodoSession>>;
  try {
    session = await createDodoSession({
      mode, kind: input.kind, code: input.code, interval: billingInterval, productId: prepared.productId, intentId: prepared.intent.id,
      email: prepared.account.email, name: prepared.account.name,
      locale: prepared.account.locale === "id" ? "id" : locale,
      expectedPriceCents: prepared.intent.originalPriceCents ?? prepared.intent.priceCents,
      dodoDiscountCode: prepared.dodoDiscountCode,
      dodoDiscountSpec: prepared.dodoDiscountSpec,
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
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }
  const [updated] = await db.update(checkoutIntents).set({
    providerSessionId: session.sessionId, checkoutUrl: session.checkoutUrl, updatedAt: new Date(),
  }).where(and(
    eq(checkoutIntents.id, prepared.intent.id),
    eq(checkoutIntents.paymentMode, mode),
    eq(checkoutIntents.status, "PENDING"),
  )).returning();
  if (!updated) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  return publicIntent(updated);
}

export async function cancelProviderCheckout(
  db: Database, ownerId: string, id: string, now = new Date(),
) {
  const mode = dodoMode();
  const intent = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const found = await ownedIntent(tx, ownerId, id);
    if (found.paymentMode !== mode) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return found;
  });
  if (intent.status === "CANCELLED") return publicIntent(intent);
  if (intent.status !== "PENDING") {
    throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
  }
  if (intent.providerSessionId) {
    let remoteStatus: DodoPayments.CheckoutSessions.CheckoutSessionStatus;
    try {
      remoteStatus = await dodoClient(mode).checkoutSessions.retrieve(intent.providerSessionId);
    } catch (error) {
      throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
    }
    if (remoteStatus.payment_status === "succeeded") {
      throw stateError("CHECKOUT_ALREADY_PAID", "errors.checkoutUnavailable");
    }
    if (remoteStatus.payment_status === "processing") {
      throw stateError("CHECKOUT_PROCESSING", "errors.checkoutUnavailable");
    }
  }
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [current] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.id, id),
      eq(checkoutIntents.ownerUserId, ownerId),
      eq(checkoutIntents.paymentMode, mode),
    )).for("update");
    if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (current.status === "CANCELLED") return publicIntent(current);
    if (current.status !== "PENDING") {
      throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
    }
    const [cancelled] = await tx.update(checkoutIntents).set({
      status: "CANCELLED",
      updatedAt: now,
    }).where(eq(checkoutIntents.id, current.id)).returning();
    await settleVoucherRedemption(tx, current.id, "RELEASED");
    return publicIntent(cancelled!);
  });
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

export async function billingActivity(
  db: Database,
  ownerId: string,
  options: { page?: number; limit?: number } = {},
) {
  const limit = Math.min(Math.max(options.limit ?? 15, 1), 100);
  const mode = getPaymentProviderMode();
  if (mode === "off") {
    return {
      purchases: [],
      purchasesPagination: { page: 1, pageSize: limit, total: 0, totalPages: 1 },
      subscription: null,
      scheduledPlan: null,
      scheduledBillingInterval: null,
    };
  }
  return db.transaction(async (tx) => {
    const where = and(eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.paymentMode, mode));
    const [[{ value: total = 0 } = { value: 0 }], subscription] = await Promise.all([
      tx.select({ value: sql<number>`count(*)::int` }).from(checkoutIntents).where(where),
      accountSubscription(tx, ownerId),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);
    const purchases = await tx.select().from(checkoutIntents).where(where)
      .orderBy(desc(checkoutIntents.createdAt), desc(checkoutIntents.id))
      .limit(limit)
      .offset((currentPage - 1) * limit);
    const [scheduled] = subscription?.scheduledPlanId
      ? await tx.select({ code: plans.code }).from(plans).where(eq(plans.id, subscription.scheduledPlanId))
      : [];
    return {
      purchases: purchases.map(publicIntent),
      purchasesPagination: { page: currentPage, pageSize: limit, total, totalPages },
      subscription,
      scheduledPlan: scheduled?.code ?? null,
      scheduledBillingInterval: subscription?.scheduledBillingInterval ?? null,
    };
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
    scheduledPlanId: null, scheduledBillingInterval: null, cancelAtPeriodEnd: false, paymentMode: mode,
    providerSubscriptionId: providerSubscriptionId ?? null,
    providerStatus: "active" as const,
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
  if (intent.kind === "subscription" && intent.priceCents > 0) {
    await qualifyReferralOnPaidCheckout(tx, {
      refereeUserId: ownerId,
      planCode: intent.code as PlanCode,
      interval: intent.billingInterval,
      checkoutIntentId: intent.id,
      paymentMode: "mock",
      paidPriceCents: intent.priceCents,
      now,
    });
  }
  return paid;
}

async function revokeAnnualDrippedGrants(
  tx: Transaction,
  ownerId: string,
  mode: "mock" | "test" | "live",
  periodStartIso: string,
  refundKeyPrefix: string,
  now: Date,
): Promise<{ anySpentOrReserved: boolean }> {
  const dripPrefix = `annual_drip:${mode}:${ownerId}:${periodStartIso}:cycle:`;
  const drippedGrants = await tx
    .select({ id: creditGrants.id, totalCredits: creditGrants.totalCredits })
    .from(creditGrants)
    .where(and(
      eq(creditGrants.ownerUserId, ownerId),
      eq(creditGrants.mode, mode),
      eq(creditGrants.source, "SUBSCRIPTION"),
      sql`left(${creditGrants.sourceEvent}, ${dripPrefix.length}) = ${dripPrefix}`,
    ));
  if (drippedGrants.length === 0) return { anySpentOrReserved: false };

  const { grants } = await expireAndReadCredit(tx, ownerId, now);
  let anySpentOrReserved = false;
  for (const drip of drippedGrants) {
    await tx.update(creditGrants).set({ revokedAt: now }).where(and(
      eq(creditGrants.id, drip.id), isNull(creditGrants.revokedAt),
    ));
    const balance = grants.find((item) => item.id === drip.id);
    if (!balance) continue;
    if (balance.available > 0) {
      await tx.insert(creditLedger).values({
        ownerUserId: ownerId,
        grantId: drip.id,
        eventKey: `${refundKeyPrefix}:drip:${drip.id}`,
        type: "ADJUSTMENT",
        availableDelta: -balance.available,
        reservedDelta: 0,
      }).onConflictDoNothing();
    }
    const [{ committed }] = await tx.select({
      committed: sql<number>`coalesce(sum(-${creditLedger.reservedDelta}), 0)`.mapWith(Number),
    }).from(creditLedger).where(and(eq(creditLedger.grantId, drip.id), eq(creditLedger.type, "COMMIT")));
    if (balance.reserved > 0 || committed > 0) {
      anySpentOrReserved = true;
    }
  }
  return { anySpentOrReserved };
}

export async function executeMockRefundTx(tx: Transaction, intent: Intent, now: Date) {
  return refund(tx, intent, now);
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
  let dripSpentOrReserved = false;
  if (intent.kind === "subscription" && intent.planId) {
    const [sub] = await tx.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, ownerId),
      eq(mockSubscriptions.paymentMode, "mock"),
      eq(mockSubscriptions.planId, intent.planId),
    )).for("update");
    const matchesMonthlyEnd = Boolean(sub && grant.expiresAt && sub.periodEnd.getTime() === grant.expiresAt.getTime());
    const matchesAnnualCycle = Boolean(
      sub
      && sub.billingInterval === "year"
      && grant.expiresAt
      && sub.periodStart <= grant.createdAt
      && sub.periodEnd >= grant.expiresAt,
    );
    if (sub && (matchesMonthlyEnd || matchesAnnualCycle)) {
      if (sub.billingInterval === "year") {
        const dripResult = await revokeAnnualDrippedGrants(
          tx, ownerId, "mock", sub.periodStart.toISOString(), `refund:${intent.id}`, now,
        );
        dripSpentOrReserved = dripResult.anySpentOrReserved;
      }
      await tx.update(mockSubscriptions).set({
        endedAt: now,
        cancelAtPeriodEnd: false,
        scheduledPlanId: null,
        scheduledBillingInterval: null,
        nextCreditDripAt: null,
        providerStatus: "cancelled",
        updatedAt: now,
      }).where(and(
        eq(mockSubscriptions.ownerUserId, ownerId),
        eq(mockSubscriptions.paymentMode, "mock"),
      ));
    }
  }
  if (grant.reserved > 0 || committed > 0 || dripSpentOrReserved) {
    await tx.insert(billingReviews).values({
      ownerUserId: ownerId, intentId: intent.id,
      providerPaymentId: `mock:${intent.id}`, paymentMode: "mock",
      reasonCode: "REFUND_SPENT_CREDITS",
    }).onConflictDoNothing();
  }
  const [refunded] = await tx.update(checkoutIntents).set({ status: "REFUNDED", updatedAt: now })
    .where(eq(checkoutIntents.id, intent.id)).returning();
  await settleVoucherRedemption(tx, intent.id, "REFUNDED", { now });
  await clawbackReferralOnRefund(tx, {
    checkoutIntentId: intent.id,
    paymentMode: "mock",
    now,
  });
  return refunded;
}

export async function simulateCheckout(
  db: Database,
  ownerId: string,
  id: string,
  action: z.infer<typeof paymentAction>["action"],
  now = new Date(),
  options?: { paymentMethodConfirmed?: boolean },
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const intent = await ownedIntent(tx, ownerId, id);
    if (intent.paymentMode !== "mock") {
      throw stateError("INVALID_PAYMENT_MODE", "errors.checkoutUnavailable");
    }
    if (action === "confirm") {
      if (intent.kind === "subscription" && intent.priceCents === 0 && options?.paymentMethodConfirmed === false) {
        throw new ApiError(422, "PAYMENT_METHOD_REQUIRED", "errors.validation");
      }
      return publicIntent(await confirm(tx, intent, now));
    }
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
  db: Database,
  ownerId: string,
  code: PlanCode | null,
  now = new Date(),
  requestedInterval?: BillingInterval,
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const subscription = await accountSubscription(tx, ownerId);
    if (!active(subscription, now)) throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    const plan = code ? await planByCode(tx, code) : null;
    if (plan) await assertBillable(tx, ownerId);
    const scheduledInterval = plan ? (requestedInterval ?? subscription.billingInterval ?? "month") : null;
    if (
      plan
      && !subscription.cancelAtPeriodEnd
      && subscription.planId === plan.id
      && scheduledInterval === subscription.billingInterval
    ) {
      throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    }
    await tx.update(mockSubscriptions).set({
      scheduledPlanId: plan?.id ?? null,
      scheduledBillingInterval: scheduledInterval,
      cancelAtPeriodEnd: !plan,
      updatedAt: now,
    }).where(and(eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, "mock")));
    return {
      periodEnd: subscription.periodEnd,
      scheduledPlan: plan?.code ?? null,
      scheduledBillingInterval: scheduledInterval,
      cancelAtPeriodEnd: !plan,
    };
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
  if (getPaymentProviderMode() === "mock") return scheduleSubscription(db, ownerId, code, now, requestedInterval);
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
  let remote: DodoPayments.Subscriptions.Subscription;
  try {
    remote = await client.subscriptions.retrieve(subscriptionId);
  } catch (error) {
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }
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
      try {
        await validateDodoProduct(client, productId, "subscription", resolvePlanPriceCents(plan, targetInterval), targetInterval);
        await client.subscriptions.changePlan(subscriptionId, {
          product_id: productId, quantity: 1, effective_at: "next_billing_date",
          proration_billing_mode: "full_immediately", on_payment_failure: "prevent_change",
        }, { idempotencyKey: `kisalora:${subscriptionId}:${nextBill.toISOString()}:${plan.code}:${targetInterval}` });
      } catch (error) {
        throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
      }
    }
  } else {
    if (remote.scheduled_change) throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    if (!remote.cancel_at_next_billing_date) {
      try {
        await client.subscriptions.update(subscriptionId, { cancel_at_next_billing_date: true });
      } catch (error) {
        throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
      }
    }
  }
  let confirmed: DodoPayments.Subscriptions.Subscription;
  try {
    confirmed = await client.subscriptions.retrieve(subscriptionId);
  } catch (error) {
    throw mapDodoUpstreamError(error, "PAYMENT_RECONCILIATION_REQUIRED");
  }
  const confirmedProduct = confirmed.scheduled_change?.product_id;
  if ((plan && confirmedProduct !== productId)
    || (!plan && !confirmed.cancel_at_next_billing_date)) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  await db.update(mockSubscriptions).set({
    scheduledPlanId: plan?.id ?? null,
    scheduledBillingInterval: plan ? targetInterval : null,
    cancelAtPeriodEnd: confirmed.cancel_at_next_billing_date,
    providerCustomerId: confirmed.customer?.customer_id ?? subscription.providerCustomerId,
    providerStatus: normalizeProviderStatus(confirmed.status) ?? subscription.providerStatus,
    updatedAt: new Date(),
  }).where(and(
    eq(mockSubscriptions.ownerUserId, ownerId),
    eq(mockSubscriptions.paymentMode, mode),
    eq(mockSubscriptions.providerSubscriptionId, subscriptionId),
  ));
  return {
    periodEnd: nextBill,
    scheduledPlan: plan?.code ?? null,
    scheduledBillingInterval: plan ? targetInterval : null,
    cancelAtPeriodEnd: confirmed.cancel_at_next_billing_date,
  };
}

export async function cancelScheduledPlanChange(
  db: Database, ownerId: string, now = new Date(),
) {
  if (!paymentAvailable()) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  const mode = getPaymentProviderMode();
  if (mode === "mock") {
    return db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      const subscription = await accountSubscription(tx, ownerId);
      if (!active(subscription, now)) throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
      await tx.update(mockSubscriptions).set({
        scheduledPlanId: null,
        scheduledBillingInterval: null,
        updatedAt: now,
      }).where(and(eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, "mock")));
      return { periodEnd: subscription.periodEnd, scheduledPlan: null, scheduledBillingInterval: null };
    });
  }
  const activeMode = dodoMode();
  const subscription = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const found = await accountSubscription(tx, ownerId);
    if (!active(found, now) || !found.providerSubscriptionId) {
      throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    }
    return found;
  });
  const subscriptionId = subscription.providerSubscriptionId!;
  const client = dodoClient(activeMode);
  try {
    const remote = await client.subscriptions.retrieve(subscriptionId);
    if (remote.scheduled_change) {
      await client.subscriptions.cancelChangePlan(subscriptionId);
    }
    const confirmed = await client.subscriptions.retrieve(subscriptionId);
    if (confirmed.scheduled_change) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
  } catch (error) {
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }
  await db.update(mockSubscriptions).set({
    scheduledPlanId: null,
    scheduledBillingInterval: null,
    updatedAt: new Date(),
  }).where(and(
    eq(mockSubscriptions.ownerUserId, ownerId),
    eq(mockSubscriptions.paymentMode, activeMode),
    eq(mockSubscriptions.providerSubscriptionId, subscriptionId),
  ));
  return { periodEnd: subscription.periodEnd, scheduledPlan: null, scheduledBillingInterval: null };
}

export async function reactivateSubscription(
  db: Database, ownerId: string, now = new Date(),
) {
  if (!paymentAvailable()) throw new ApiError(503, "CHECKOUT_UNAVAILABLE", "errors.unavailable");
  const mode = getPaymentProviderMode();
  if (mode === "mock") {
    return db.transaction(async (tx) => {
      await lockVerifiedOwner(tx, ownerId);
      await assertBillable(tx, ownerId);
      const subscription = await accountSubscription(tx, ownerId);
      if (!active(subscription, now)) throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
      await tx.update(mockSubscriptions).set({
        cancelAtPeriodEnd: false,
        updatedAt: now,
      }).where(and(eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.paymentMode, "mock")));
      return { periodEnd: subscription.periodEnd, cancelAtPeriodEnd: false };
    });
  }
  const activeMode = dodoMode();
  const subscription = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    await assertBillable(tx, ownerId);
    const found = await accountSubscription(tx, ownerId);
    if (!active(found, now) || !found.providerSubscriptionId) {
      throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    }
    return found;
  });
  const subscriptionId = subscription.providerSubscriptionId!;
  const client = dodoClient(activeMode);
  let confirmed: DodoPayments.Subscriptions.Subscription;
  try {
    const remote = await client.subscriptions.retrieve(subscriptionId);
    const nextBill = new Date(remote.next_billing_date);
    if (remote.status !== "active" || !Number.isFinite(nextBill.getTime()) || nextBill <= now) {
      throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    }
    if (remote.cancel_at_next_billing_date) {
      await client.subscriptions.update(subscriptionId, { cancel_at_next_billing_date: false });
    }
    confirmed = await client.subscriptions.retrieve(subscriptionId);
  } catch (error) {
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }
  if (confirmed.cancel_at_next_billing_date) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  await db.update(mockSubscriptions).set({
    cancelAtPeriodEnd: false,
    providerStatus: normalizeProviderStatus(confirmed.status) ?? "active",
    updatedAt: new Date(),
  }).where(and(
    eq(mockSubscriptions.ownerUserId, ownerId),
    eq(mockSubscriptions.paymentMode, activeMode),
    eq(mockSubscriptions.providerSubscriptionId, subscriptionId),
  ));
  return { periodEnd: new Date(confirmed.next_billing_date), cancelAtPeriodEnd: false };
}

export async function createBillingPortal(db: Database, ownerId: string, locale: "en" | "id") {
  const mode = dodoMode();
  const subscription = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    return accountSubscription(tx, ownerId);
  });
  if (!subscription?.providerSubscriptionId && !subscription?.providerCustomerId) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  const client = dodoClient(mode);
  try {
    let customerId = subscription.providerCustomerId;
    if (!customerId && subscription.providerSubscriptionId) {
      const remote = await client.subscriptions.retrieve(subscription.providerSubscriptionId);
      customerId = remote.customer.customer_id;
      if (customerId) {
        await db.update(mockSubscriptions).set({
          providerCustomerId: customerId,
          updatedAt: new Date(),
        }).where(and(
          eq(mockSubscriptions.ownerUserId, ownerId),
          eq(mockSubscriptions.paymentMode, mode),
        )).catch(() => undefined);
      }
    }
    if (!customerId) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const { url } = getAuthConfig();
    const session = await client.customers.customerPortal.create(customerId, {
      return_url: `${url}/${locale}/studio/billing`,
    });
    return { checkoutUrl: dodoHostedUrl(session.link) };
  } catch (error) {
    throw mapDodoUpstreamError(error, "CHECKOUT_UNAVAILABLE");
  }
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
    const interval = subscription.scheduledPlanId
      ? (subscription.scheduledBillingInterval ?? subscription.billingInterval ?? "month")
      : (subscription.billingInterval ?? "month");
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

export type DodoPaymentPayload = Pick<
  DodoPayments.Payments.Payment,
  "payment_id" | "metadata" | "currency" | "total_amount"
> & {
  product_cart?: DodoPayments.Payments.Payment["product_cart"];
  checkout_session_id?: string | null;
  subscription_id?: string | null;
  subscription_ids?: string[] | null;
  service_periods?: DodoPayments.Payments.Payment["service_periods"] | null;
  tax?: number | null;
  settlement_currency?: string | null;
  settlement_amount?: number | null;
  settlement_tax?: number | null;
  charge_type?: DodoPayments.Payments.Payment["charge_type"];
  includes_usage?: boolean;
  is_multi_subscription?: boolean;
  is_update_payment_method?: boolean;
  customer?: { customer_id?: string | null } | null;
};

export type ResolvedDodoPayment =
  | { kind: "ignore"; reason: "payment_method_update" | "usage_only_renewal" }
  | {
      kind: "fulfill";
      productId: string;
      subscriptionId: string | null;
      providerCustomerId: string | null;
      remoteSubscription: DodoPayments.Subscriptions.Subscription | null;
    };

function extractSubscriptionIds(payment: DodoPaymentPayload): string[] {
  if (Array.isArray(payment.subscription_ids) && payment.subscription_ids.length > 0) {
    return payment.subscription_ids;
  }
  if (payment.subscription_id) return [payment.subscription_id];
  return [];
}

/**
 * Resolves the authoritative product & subscription details for a Dodo payment OUTSIDE any DB transaction.
 * Supports both one-time payments (`product_cart` populated) and real Dodo subscription payments
 * (where `product_cart` is null/empty per Dodo FAQ Q61 and must be verified via `subscriptions.retrieve`).
 */
export async function resolveDodoPaymentProduct(
  payment: DodoPaymentPayload,
  mode: DodoMode,
  prefetchedSubscription?: DodoPayments.Subscriptions.Subscription | null,
): Promise<ResolvedDodoPayment> {
  if (payment.is_update_payment_method === true) {
    return { kind: "ignore", reason: "payment_method_update" };
  }
  if (payment.is_multi_subscription === true) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  const subscriptionIds = extractSubscriptionIds(payment);
  if (subscriptionIds.length > 1) {
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
  const subscriptionId = subscriptionIds[0] ?? null;

  if (payment.charge_type === "renewal" && payment.includes_usage === true && subscriptionId) {
    const hasServicePeriod = payment.service_periods?.some((entry) => entry.subscription_id === subscriptionId);
    if (!hasServicePeriod) {
      return { kind: "ignore", reason: "usage_only_renewal" };
    }
  }

  const cart = payment.product_cart;
  if (Array.isArray(cart) && cart.length > 0) {
    if (cart.length !== 1 || cart[0]!.quantity !== 1 || !cart[0]!.product_id) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    return {
      kind: "fulfill",
      productId: cart[0]!.product_id,
      subscriptionId,
      providerCustomerId: prefetchedSubscription?.customer?.customer_id ?? payment.customer?.customer_id ?? null,
      remoteSubscription: prefetchedSubscription ?? null,
    };
  }

  if (subscriptionId) {
    const remoteSub = prefetchedSubscription ?? await dodoClient(mode).subscriptions.retrieve(subscriptionId);
    if (!remoteSub?.product_id || remoteSub.quantity !== 1) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    return {
      kind: "fulfill",
      productId: remoteSub.product_id,
      subscriptionId,
      providerCustomerId: remoteSub.customer?.customer_id ?? payment.customer?.customer_id ?? null,
      remoteSubscription: remoteSub,
    };
  }

  throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
}

function providerPeriod(
  payment: DodoPaymentPayload,
  subscriptionId: string,
  remoteSubscription?: DodoPayments.Subscriptions.Subscription | null,
) {
  const period = payment.service_periods?.find((entry) => entry.subscription_id === subscriptionId);
  if (period) {
    const start = new Date(period.starts_at);
    const end = new Date(period.ends_at);
    if (Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start) {
      return { start, end };
    }
  }
  if (!payment.includes_usage && remoteSubscription && remoteSubscription.status === "active") {
    const start = new Date(remoteSubscription.previous_billing_date);
    const end = new Date(remoteSubscription.next_billing_date);
    if (Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start) {
      return { start, end };
    }
  }
  throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
}

function resolveUsdPaymentAmount(payment: DodoPaymentPayload) {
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
  mode: DodoMode,
  planCode: string,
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
  if (
    original.voucher.allowedPlanCodes
    && original.voucher.allowedPlanCodes.length > 0
    && !original.voucher.allowedPlanCodes.includes(planCode)
  ) {
    return null;
  }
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

export class ReconciliationMismatchError extends ApiError {
  constructor(
    public readonly review: {
      ownerUserId: string;
      intentId: string | null;
      providerPaymentId: string;
      reasonCode: BillingReviewReasonCode;
    },
  ) {
    super(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }
}

function parseDodoSubscriptionSourceEvent(
  sourceEvent: string,
  mode: DodoMode,
): { subscriptionId: string; periodStartIso: string } | null {
  const prefix = `dodo:${mode}:period:`;
  if (!sourceEvent.startsWith(prefix)) return null;
  const rest = sourceEvent.slice(prefix.length);
  const splitIndex = rest.indexOf(":");
  if (splitIndex <= 0) return null;
  return {
    subscriptionId: rest.slice(0, splitIndex),
    periodStartIso: rest.slice(splitIndex + 1),
  };
}

export async function holdRefundedCredits(
  tx: Transaction,
  paymentId: string,
  mode: DodoMode,
  now: Date,
  options?: { reasonCode?: BillingReviewReasonCode; isPartial?: boolean },
) {
  const [grant] = await tx.select().from(creditGrants).where(and(
    eq(creditGrants.providerPaymentId, paymentId), eq(creditGrants.mode, mode),
  ));
  if (!grant) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  await lockAccountOwner(tx, grant.ownerUserId);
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
    await settleVoucherRedemption(tx, intent.id, "REFUNDED", { providerPaymentId: paymentId, now });
  }
  if (grant.source === "SUBSCRIPTION") {
    const parsedSource = parseDodoSubscriptionSourceEvent(grant.sourceEvent, mode);
    const [sub] = await tx.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, grant.ownerUserId),
      eq(mockSubscriptions.paymentMode, mode),
    )).for("update");
    const periodStartFromSource = parsedSource ? optionalDate(parsedSource.periodStartIso) : null;
    const matchesBySubIdAndStart = Boolean(
      sub
      && parsedSource
      && sub.providerSubscriptionId === parsedSource.subscriptionId
      && periodStartFromSource
      && sub.periodStart.getTime() === periodStartFromSource.getTime(),
    );
    const matchesByPeriodEnd = Boolean(
      sub && grant.expiresAt && sub.periodEnd.getTime() === grant.expiresAt.getTime(),
    );
    if (sub && (matchesBySubIdAndStart || matchesByPeriodEnd)) {
      if (sub.billingInterval === "year") {
        await revokeAnnualDrippedGrants(
          tx, grant.ownerUserId, mode, sub.periodStart.toISOString(), `provider-refund:${paymentId}`, now,
        );
      }
      await tx.update(mockSubscriptions).set({
        endedAt: now,
        cancelAtPeriodEnd: false,
        scheduledPlanId: null,
        scheduledBillingInterval: null,
        nextCreditDripAt: null,
        providerStatus: "cancelled",
        updatedAt: now,
      }).where(and(
        eq(mockSubscriptions.ownerUserId, grant.ownerUserId),
        eq(mockSubscriptions.paymentMode, mode),
      ));
    } else if (periodStartFromSource) {
      await revokeAnnualDrippedGrants(
        tx, grant.ownerUserId, mode, periodStartFromSource.toISOString(), `provider-refund:${paymentId}`, now,
      );
    }
  }
  const reasonCode: BillingReviewReasonCode =
    options?.reasonCode ?? (options?.isPartial ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS");
  await tx.insert(billingReviews).values({
    ownerUserId: grant.ownerUserId,
    intentId: intent?.id ?? null,
    providerPaymentId: paymentId,
    paymentMode: mode,
    reasonCode,
  }).onConflictDoNothing();
  await clawbackReferralOnRefund(tx, {
    checkoutIntentId: intent?.id ?? null,
    providerPaymentId: paymentId,
    paymentMode: mode,
    now,
  });
}

/**
 * Authoritative, idempotent payment fulfillment shared by both Dodo webhooks and reconciliation.
 * Assumes `resolved` has already been fetched outside this transaction.
 */
export async function fulfillVerifiedDodoPaymentTx(
  tx: Transaction,
  mode: DodoMode,
  payment: DodoPaymentPayload,
  resolved: Extract<ResolvedDodoPayment, { kind: "fulfill" }>,
  eventTimestamp: Date | null,
  now = new Date(),
): Promise<{ duplicate: boolean; grantId: string | null; intentId: string | null }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:pay:${payment.payment_id}`}), 5840302)`);

  const [credited] = await tx.select({ id: creditGrants.id }).from(creditGrants).where(and(
    eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, payment.payment_id),
  ));
  if (credited) {
    return { duplicate: true, grantId: credited.id, intentId: null };
  }

  const paidNetCents = resolveUsdPaymentAmount(payment);
  const intentIdParsed = z.uuid().safeParse(payment.metadata?.kisalora_intent_id);

  // Strict lock ordering: always lock users (owner) BEFORE checkout_intents and mock_subscriptions.
  const intentPeek = intentIdParsed.success
    ? (await tx.select({ id: checkoutIntents.id, ownerUserId: checkoutIntents.ownerUserId })
        .from(checkoutIntents)
        .where(and(eq(checkoutIntents.id, intentIdParsed.data), eq(checkoutIntents.paymentMode, mode)))
        .limit(1))[0]
    : undefined;
  if (intentPeek) {
    await lockAccountOwner(tx, intentPeek.ownerUserId);
    const [creditedAfterLock] = await tx.select({ id: creditGrants.id }).from(creditGrants).where(and(
      eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, payment.payment_id),
    ));
    if (creditedAfterLock) {
      return { duplicate: true, grantId: creditedAfterLock.id, intentId: intentPeek.id };
    }
  }

  const intent = intentPeek
    ? (await tx.select().from(checkoutIntents).where(and(
        eq(checkoutIntents.id, intentPeek.id), eq(checkoutIntents.paymentMode, mode),
      )).for("update"))[0]
    : undefined;

  if (intent?.status === "PENDING") {
    let expectedProduct: string | null;
    if (intent.kind === "subscription" && intent.planId) {
      const [plan] = await tx.select().from(plans).where(eq(plans.id, intent.planId)).limit(1);
      expectedProduct = plan ? await planProductId(tx, plan, mode, intent.billingInterval) : null;
    } else {
      expectedProduct = (await topUpProductId(tx, intent.code, mode)) ?? null;
    }
    const sessionMatches = intent.providerSessionId
      ? payment.checkout_session_id === intent.providerSessionId
      : Boolean(payment.checkout_session_id);
    if (resolved.productId !== expectedProduct || !sessionMatches) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    if (paidNetCents !== intent.priceCents) {
      throw new ReconciliationMismatchError({
        ownerUserId: intent.ownerUserId,
        intentId: intent.id,
        providerPaymentId: payment.payment_id,
        reasonCode: "AMOUNT_MISMATCH",
      });
    }

    const [openReview] = await tx.select({ id: billingReviews.id }).from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, intent.ownerUserId), isNull(billingReviews.resolvedAt)))
      .limit(1);

    let grantId: string | null = null;
    if (intent.kind === "subscription" && intent.planId) {
      const subscriptionId = resolved.subscriptionId;
      if (!subscriptionId) {
        throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
      }
      const [existingSub] = await tx.select().from(mockSubscriptions).where(and(
        eq(mockSubscriptions.ownerUserId, intent.ownerUserId),
        eq(mockSubscriptions.paymentMode, mode),
      )).for("update");
      if (active(existingSub, now) && existingSub.providerSubscriptionId && existingSub.providerSubscriptionId !== subscriptionId) {
        throw new ReconciliationMismatchError({
          ownerUserId: intent.ownerUserId,
          intentId: intent.id,
          providerPaymentId: payment.payment_id,
          reasonCode: "SUBSCRIPTION_CONFLICT",
        });
      }
      const period = providerPeriod(payment, subscriptionId, resolved.remoteSubscription);
      const isAnnual = intent.billingInterval === "year";
      const firstGrantExpiry = isAnnual ? minDate(nextMonth(period.start), period.end) : period.end;
      grantId = await grantCredit(tx, intent.ownerUserId, "SUBSCRIPTION",
        `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`, intent.credits, firstGrantExpiry, mode, payment.payment_id);
      if (grantId) {
        const nextEventAt =
          eventTimestamp && (!existingSub?.lastProviderEventAt || eventTimestamp > existingSub.lastProviderEventAt)
            ? eventTimestamp
            : existingSub?.lastProviderEventAt ?? null;
        const subValues = {
          planId: intent.planId,
          billingInterval: intent.billingInterval,
          periodStart: period.start,
          periodEnd: period.end,
          creditCyclesGranted: 1,
          nextCreditDripAt: isAnnual && firstGrantExpiry < period.end ? firstGrantExpiry : null,
          endedAt: null,
          scheduledPlanId: null,
          scheduledBillingInterval: null,
          cancelAtPeriodEnd: false,
          providerSubscriptionId: subscriptionId,
          providerCustomerId: resolved.providerCustomerId ?? existingSub?.providerCustomerId ?? null,
          providerStatus: "active" as const,
          lastProviderEventAt: nextEventAt,
          updatedAt: now,
        };
        await tx.insert(mockSubscriptions).values({
          ownerUserId: intent.ownerUserId,
          paymentMode: mode,
          ...subValues,
        }).onConflictDoUpdate({
          target: [mockSubscriptions.ownerUserId, mockSubscriptions.paymentMode],
          set: subValues,
        });
      }
    } else if (intent.kind === "topup" && !resolved.subscriptionId) {
      grantId = await grantCredit(tx, intent.ownerUserId, "TOPUP",
        `dodo:${mode}:payment:${payment.payment_id}`, intent.credits, null, mode, payment.payment_id);
    }
    if (!grantId) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");

    await tx.update(checkoutIntents).set({
      status: "PAID",
      grantId,
      providerPaymentId: payment.payment_id,
      providerSessionId: intent.providerSessionId ?? payment.checkout_session_id ?? null,
      updatedAt: now,
    }).where(eq(checkoutIntents.id, intent.id));
    await settleVoucherRedemption(tx, intent.id, "REDEEMED", {
      providerPaymentId: payment.payment_id,
      providerSubscriptionId: resolved.subscriptionId,
      now,
    });

    if (openReview) {
      await tx.insert(billingReviews).values({
        ownerUserId: intent.ownerUserId,
        intentId: intent.id,
        providerPaymentId: payment.payment_id,
        paymentMode: mode,
        reasonCode: "UNDER_REVIEW_PAYMENT",
      }).onConflictDoNothing();
    }

    if (intent.kind === "subscription" && intent.priceCents > 0 && !openReview) {
      await qualifyReferralOnPaidCheckout(tx, {
        refereeUserId: intent.ownerUserId,
        planCode: intent.code as PlanCode,
        interval: intent.billingInterval,
        checkoutIntentId: intent.id,
        providerPaymentId: payment.payment_id,
        paymentMode: mode,
        paidPriceCents: intent.priceCents,
        now,
      });
    }
    return { duplicate: false, grantId, intentId: intent.id };
  }

  if (intent?.status === "CANCELLED" && (!intent.providerSessionId || payment.checkout_session_id === intent.providerSessionId)) {
    throw new ReconciliationMismatchError({
      ownerUserId: intent.ownerUserId,
      intentId: intent.id,
      providerPaymentId: payment.payment_id,
      reasonCode: "RECONCILIATION_DRIFT",
    });
  }

  if (resolved.subscriptionId && resolved.productId) {
    const subscriptionId = resolved.subscriptionId;
    const [subPeek] = await tx.select({ ownerUserId: mockSubscriptions.ownerUserId })
      .from(mockSubscriptions)
      .where(and(
        eq(mockSubscriptions.providerSubscriptionId, subscriptionId),
        eq(mockSubscriptions.paymentMode, mode),
      )).limit(1);
    if (!subPeek) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    if (!intentPeek || intentPeek.ownerUserId !== subPeek.ownerUserId) {
      await lockAccountOwner(tx, subPeek.ownerUserId);
      const [creditedAfterSubLock] = await tx.select({ id: creditGrants.id }).from(creditGrants).where(and(
        eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, payment.payment_id),
      ));
      if (creditedAfterSubLock) {
        return { duplicate: true, grantId: creditedAfterSubLock.id, intentId: intent?.id ?? null };
      }
    }
    const [subscription] = await tx.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, subPeek.ownerUserId),
      eq(mockSubscriptions.providerSubscriptionId, subscriptionId),
      eq(mockSubscriptions.paymentMode, mode),
    )).for("update");
    const mappedPlan = await planForProduct(tx, mode, resolved.productId);
    const plan = mappedPlan?.plan ?? null;
    const mappedInterval: BillingInterval = mappedPlan?.interval ?? subscription?.billingInterval ?? "month";
    if (!subscription || !plan || (intent && intent.status !== "PAID")) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    const expectedPlanPriceCents = resolvePlanPriceCents(plan, mappedInterval);
    if (paidNetCents !== expectedPlanPriceCents) {
      const expectedDiscounted = await resolveExpectedRenewalDiscountedCents(
        tx, subscription.ownerUserId, subscriptionId, mode, plan.code, expectedPlanPriceCents,
      );
      if (expectedDiscounted === null || paidNetCents !== expectedDiscounted) {
        throw new ReconciliationMismatchError({
          ownerUserId: subscription.ownerUserId,
          intentId: intent?.id ?? null,
          providerPaymentId: payment.payment_id,
          reasonCode: "AMOUNT_MISMATCH",
        });
      }
    }
    const period = providerPeriod(payment, subscriptionId, resolved.remoteSubscription);
    const isAnnual = mappedInterval === "year";
    const firstGrantExpiry = isAnnual ? minDate(nextMonth(period.start), period.end) : period.end;
    const renewalSourceEvent = `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`;
    const grantId = await grantCredit(tx, subscription.ownerUserId, "SUBSCRIPTION",
      renewalSourceEvent,
      planLimits.parse(plan.limits).credits, firstGrantExpiry, mode, payment.payment_id);
    if (!grantId) {
      const [existingGrant] = await tx
        .select({ id: creditGrants.id, providerPaymentId: creditGrants.providerPaymentId })
        .from(creditGrants)
        .where(and(
          eq(creditGrants.ownerUserId, subscription.ownerUserId),
          eq(creditGrants.sourceEvent, renewalSourceEvent),
        ))
        .limit(1);
      if (existingGrant && existingGrant.providerPaymentId === payment.payment_id) {
        return { duplicate: true, grantId: existingGrant.id, intentId: intent?.id ?? null };
      }
      throw new ReconciliationMismatchError({
        ownerUserId: subscription.ownerUserId,
        intentId: intent?.id ?? null,
        providerPaymentId: payment.payment_id,
        reasonCode: "SUBSCRIPTION_CONFLICT",
      });
    }
    if (period.start >= subscription.periodStart) {
      const nextEventAt =
        eventTimestamp && (!subscription.lastProviderEventAt || eventTimestamp > subscription.lastProviderEventAt)
          ? eventTimestamp
          : subscription.lastProviderEventAt;
      await tx.update(mockSubscriptions).set({
        planId: plan.id,
        billingInterval: mappedInterval,
        periodStart: period.start,
        periodEnd: period.end,
        creditCyclesGranted: 1,
        nextCreditDripAt: isAnnual && firstGrantExpiry < period.end ? firstGrantExpiry : null,
        endedAt: null,
        cancelAtPeriodEnd: false,
        scheduledPlanId: null,
        scheduledBillingInterval: null,
        providerCustomerId: resolved.providerCustomerId ?? subscription.providerCustomerId,
        providerStatus: "active",
        lastProviderEventAt: nextEventAt,
        updatedAt: now,
      }).where(and(
        eq(mockSubscriptions.ownerUserId, subscription.ownerUserId),
        eq(mockSubscriptions.paymentMode, mode),
      ));
    }
    return { duplicate: false, grantId, intentId: intent?.id ?? null };
  }

  throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
}

export type DodoSubscriptionEventData = {
  subscription_id: string;
  product_id?: string | null;
  status?: string | null;
  cancel_at_next_billing_date?: boolean | null;
  previous_billing_date?: string | null;
  next_billing_date?: string | null;
  cancelled_at?: string | null;
  expires_at?: string | null;
  paused_at?: string | null;
  scheduled_change?: { product_id?: string | null } | null;
  customer?: { customer_id?: string | null } | null;
};

const dodoSubscriptionPayloadSchema = z.object({
  subscription_id: z.string().min(1),
  product_id: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  cancel_at_next_billing_date: z.boolean().nullable().optional(),
  previous_billing_date: z.string().nullable().optional(),
  next_billing_date: z.string().nullable().optional(),
  cancelled_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  paused_at: z.string().nullable().optional(),
  scheduled_change: z.object({ product_id: z.string().nullable().optional() }).nullable().optional(),
  customer: z.object({ customer_id: z.string().nullable().optional() }).nullable().optional(),
});

export async function applyDodoSubscriptionEventTx(
  tx: Transaction,
  mode: DodoMode,
  eventType:
    | "subscription.active"
    | "subscription.updated"
    | "subscription.plan_changed"
    | "subscription.cancelled"
    | "subscription.expired"
    | "subscription.on_hold"
    | "subscription.past_due"
    | "subscription.paused"
    | "subscription.unpaused"
    | "subscription.reactivated"
    | "subscription.failed"
    | "subscription.renewed"
    | "subscription.payment_method_inactive",
  subData: DodoSubscriptionEventData,
  eventTimestamp: Date | null,
  now = new Date(),
  options?: { allowMissing?: boolean },
) {
  const [subPeek] = await tx.select({ ownerUserId: mockSubscriptions.ownerUserId })
    .from(mockSubscriptions)
    .where(and(
      eq(mockSubscriptions.providerSubscriptionId, subData.subscription_id),
      eq(mockSubscriptions.paymentMode, mode),
    )).limit(1);
  if (!subPeek) {
    if (eventType === "subscription.failed" || eventType === "subscription.payment_method_inactive" || options?.allowMissing) {
      return { applied: false, stale: false };
    }
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }

  await lockAccountOwner(tx, subPeek.ownerUserId);
  const [subscription] = await tx.select().from(mockSubscriptions).where(and(
    eq(mockSubscriptions.ownerUserId, subPeek.ownerUserId),
    eq(mockSubscriptions.paymentMode, mode),
    eq(mockSubscriptions.providerSubscriptionId, subData.subscription_id),
  )).for("update");
  if (!subscription) {
    if (eventType === "subscription.failed" || options?.allowMissing) {
      return { applied: false, stale: false };
    }
    throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  }

  if (
    eventTimestamp
    && subscription.lastProviderEventAt
    && eventTimestamp.getTime() < subscription.lastProviderEventAt.getTime()
  ) {
    return { applied: false, stale: true };
  }

  const currentPeriodSourceEvent = `dodo:${mode}:period:${subData.subscription_id}:${subscription.periodStart.toISOString()}`;
  const [[currentPeriodGrant], [openReview]] = await Promise.all([
    tx.select({ revokedAt: creditGrants.revokedAt })
      .from(creditGrants)
      .where(and(
        eq(creditGrants.ownerUserId, subscription.ownerUserId),
        eq(creditGrants.sourceEvent, currentPeriodSourceEvent),
      ))
      .limit(1),
    tx.select({ id: billingReviews.id })
      .from(billingReviews)
      .where(and(
        eq(billingReviews.ownerUserId, subscription.ownerUserId),
        isNull(billingReviews.resolvedAt),
      ))
      .limit(1),
  ]);
  const canRestoreCurrentPeriod =
    subscription.periodEnd > now
    && !currentPeriodGrant?.revokedAt
    && !openReview;

  const whereClause = and(
    eq(mockSubscriptions.ownerUserId, subscription.ownerUserId),
    eq(mockSubscriptions.paymentMode, mode),
    eq(mockSubscriptions.providerSubscriptionId, subData.subscription_id),
  );
  const basePatch = {
    providerCustomerId: subData.customer?.customer_id ?? subscription.providerCustomerId,
    ...(eventTimestamp ? { lastProviderEventAt: eventTimestamp } : {}),
    updatedAt: now,
  };

  if (eventType === "subscription.cancelled") {
    const ended = safeDate(subData.cancelled_at, now);
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      endedAt: ended,
      cancelAtPeriodEnd: false,
      scheduledPlanId: null,
      scheduledBillingInterval: null,
      nextCreditDripAt: null,
      providerStatus: "cancelled",
    }).where(whereClause);
  } else if (eventType === "subscription.expired") {
    const ended = safeDate(subData.expires_at, now);
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      endedAt: ended,
      cancelAtPeriodEnd: false,
      scheduledPlanId: null,
      scheduledBillingInterval: null,
      nextCreditDripAt: null,
      providerStatus: "expired",
    }).where(whereClause);
  } else if (eventType === "subscription.on_hold") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      endedAt: now,
      providerStatus: "on_hold",
    }).where(whereClause);
  } else if (eventType === "subscription.failed") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      endedAt: now,
      providerStatus: "failed",
    }).where(whereClause);
  } else if (eventType === "subscription.past_due") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      providerStatus: "past_due",
    }).where(whereClause);
  } else if (eventType === "subscription.paused") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      endedAt: safeDate(subData.paused_at, now),
      providerStatus: "paused",
    }).where(whereClause);
  } else if (eventType === "subscription.unpaused" || eventType === "subscription.active") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      providerStatus: "active",
      ...(canRestoreCurrentPeriod ? { endedAt: null } : {}),
    }).where(whereClause);
  } else if (eventType === "subscription.reactivated") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      cancelAtPeriodEnd: false,
      providerStatus: normalizeProviderStatus(subData.status) ?? "active",
      ...(canRestoreCurrentPeriod ? { endedAt: null } : {}),
    }).where(whereClause);
  } else if (eventType === "subscription.renewed") {
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      providerStatus: normalizeProviderStatus(subData.status) ?? "active",
    }).where(whereClause);
  } else if (eventType === "subscription.payment_method_inactive") {
    await tx.update(mockSubscriptions).set(basePatch).where(whereClause);
    await tx.insert(auditLogs).values({
      actorUserId: subscription.ownerUserId,
      action: "billing.payment_method_inactive",
      entityType: "subscription",
      entityId: subscription.ownerUserId,
      details: { subscriptionId: subData.subscription_id, paymentMode: mode },
    });
  } else if (eventType === "subscription.plan_changed") {
    const mappedNext = subData.product_id ? await planForProduct(tx, mode, subData.product_id) : null;
    if (!mappedNext) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    // Never extend periodEnd or schedule new annual credit drips without a verified payment.succeeded event.
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      planId: mappedNext.plan.id,
      billingInterval: mappedNext.interval,
      scheduledPlanId: null,
      scheduledBillingInterval: null,
      cancelAtPeriodEnd: Boolean(subData.cancel_at_next_billing_date),
      providerStatus: normalizeProviderStatus(subData.status) ?? "active",
      ...(mappedNext.interval === "month" ? { nextCreditDripAt: null } : {}),
    }).where(whereClause);
  } else if (eventType === "subscription.updated") {
    const scheduledProductId = subData.scheduled_change?.product_id ?? null;
    const mappedScheduled = scheduledProductId ? await planForProduct(tx, mode, scheduledProductId) : null;
    if (scheduledProductId && !mappedScheduled) {
      throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
    }
    const normalizedStatus = normalizeProviderStatus(subData.status);
    const isTerminal = normalizedStatus === "cancelled" || normalizedStatus === "expired";
    const isStopped = isTerminal || normalizedStatus === "on_hold" || normalizedStatus === "failed" || normalizedStatus === "paused";
    await tx.update(mockSubscriptions).set({
      ...basePatch,
      cancelAtPeriodEnd: Boolean(subData.cancel_at_next_billing_date),
      scheduledPlanId: mappedScheduled?.plan.id ?? null,
      scheduledBillingInterval: mappedScheduled?.interval ?? null,
      providerStatus: normalizedStatus ?? subscription.providerStatus,
      ...(isStopped ? { endedAt: subscription.endedAt ?? now } : {}),
      ...(isTerminal ? { nextCreditDripAt: null } : {}),
      ...(normalizedStatus === "active" && canRestoreCurrentPeriod ? { endedAt: null } : {}),
    }).where(whereClause);
  }

  return { applied: true, stale: false };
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

  const eventTimestamp = optionalDate("timestamp" in event && typeof event.timestamp === "string" ? event.timestamp : null);

  try {
    // Perform any external Dodo API lookup (for real subscription payments with product_cart: null)
    // strictly OUTSIDE the database transaction.
    let resolvedPayment: ResolvedDodoPayment | null = null;
    if (event.type === "payment.succeeded") {
      resolvedPayment = await resolveDodoPaymentProduct(event.data, mode);
    }

    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:${eventId}`}), 5840301)`);
      const [prior] = await tx.select({ eventId: paymentWebhookEvents.eventId }).from(paymentWebhookEvents)
        .where(eq(paymentWebhookEvents.eventId, eventId));
      if (prior) {
        await tx.delete(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, eventId));
        return { received: true, duplicate: true };
      }

      if (event.type === "payment.succeeded") {
        if (resolvedPayment?.kind === "fulfill") {
          const result = await fulfillVerifiedDodoPaymentTx(tx, mode, event.data, resolvedPayment, eventTimestamp);
          if (result.duplicate) {
            await tx.insert(paymentWebhookEvents).values({ eventId, paymentMode: mode, eventType: event.type });
            await tx.delete(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, eventId));
            return { received: true, duplicate: true };
          }
        }
      } else if (event.type === "payment.cancelled" || event.type === "payment.failed") {
        const intentIdParsed = z.uuid().safeParse(event.data.metadata?.kisalora_intent_id);
        if (intentIdParsed.success) {
          const [peek] = await tx.select({
            id: checkoutIntents.id,
            ownerUserId: checkoutIntents.ownerUserId,
            providerSessionId: checkoutIntents.providerSessionId,
          })
            .from(checkoutIntents)
            .where(and(eq(checkoutIntents.id, intentIdParsed.data), eq(checkoutIntents.paymentMode, mode)))
            .limit(1);
          const sessionMatches = !peek?.providerSessionId
            || !event.data.checkout_session_id
            || peek.providerSessionId === event.data.checkout_session_id;
          if (peek && sessionMatches) {
            await lockAccountOwner(tx, peek.ownerUserId);
            const [cancelled] = await tx.update(checkoutIntents).set({
              status: "CANCELLED",
              updatedAt: new Date(),
            }).where(and(
              eq(checkoutIntents.id, peek.id),
              eq(checkoutIntents.paymentMode, mode),
              eq(checkoutIntents.status, "PENDING"),
            )).returning({ id: checkoutIntents.id });
            if (cancelled) {
              await settleVoucherRedemption(tx, cancelled.id, "RELEASED");
            }
          }
        }
      } else if (
        (event as { type: string }).type === "checkout_session.expired"
        || (event as { type: string }).type === "checkout_session.blocked"
      ) {
        const sessionEventType = (event as { type: string }).type;
        const sessionData = (event as { data?: { checkout_session_id?: string | null; session_id?: string | null; domain?: string | null; message?: string | null } }).data;
        const sessionId = sessionData?.checkout_session_id || sessionData?.session_id;
        if (sessionId) {
          const [peek] = await tx.select({
            id: checkoutIntents.id,
            ownerUserId: checkoutIntents.ownerUserId,
          })
            .from(checkoutIntents)
            .where(and(eq(checkoutIntents.providerSessionId, sessionId), eq(checkoutIntents.paymentMode, mode)))
            .limit(1);
          if (peek) {
            await lockAccountOwner(tx, peek.ownerUserId);
            const [cancelled] = await tx.update(checkoutIntents).set({
              status: "CANCELLED",
              updatedAt: new Date(),
            }).where(and(
              eq(checkoutIntents.id, peek.id),
              eq(checkoutIntents.paymentMode, mode),
              eq(checkoutIntents.status, "PENDING"),
            )).returning({ id: checkoutIntents.id });
            if (cancelled) {
              await settleVoucherRedemption(tx, cancelled.id, "RELEASED");
            }
            if (sessionEventType === "checkout_session.blocked") {
              log.warn("Dodo live checkout session blocked", {
                intentId: peek.id,
                sessionId,
                domain: sessionData?.domain ?? null,
              });
            }
          }
        }
      } else if (event.type === "refund.succeeded") {
        const now = new Date();
        await holdRefundedCredits(tx, event.data.payment_id, mode, now, {
          isPartial: event.data.is_partial === true,
          reasonCode: event.data.is_partial === true ? "PARTIAL_REFUND" : "REFUND_SPENT_CREDITS",
        });
        await syncRefundRequestFromDodoWebhookTx(tx, mode, event.data as unknown as Parameters<typeof syncRefundRequestFromDodoWebhookTx>[2], "succeeded", now);
      } else if (event.type === "refund.failed") {
        await syncRefundRequestFromDodoWebhookTx(tx, mode, event.data as unknown as Parameters<typeof syncRefundRequestFromDodoWebhookTx>[2], "failed", new Date());
      } else if (event.type === "dispute.opened") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date(), { reasonCode: "DISPUTE_OPENED" });
      } else if (event.type === "dispute.lost") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date(), { reasonCode: "DISPUTE_LOST" });
      } else if (event.type === "dispute.accepted") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date(), { reasonCode: "DISPUTE_ACCEPTED" });
      } else if (event.type === "dispute.expired") {
        await holdRefundedCredits(tx, event.data.payment_id, mode, new Date(), { reasonCode: "DISPUTE_EXPIRED" });
      } else if (event.type === "dispute.won" || event.type === "dispute.cancelled") {
        const paymentId = event.data.payment_id;
        const [grantRow] = await tx
          .select({ ownerUserId: creditGrants.ownerUserId })
          .from(creditGrants)
          .where(and(eq(creditGrants.providerPaymentId, paymentId), eq(creditGrants.mode, mode)))
          .limit(1);
        if (grantRow) {
          await tx.insert(auditLogs).values({
            actorUserId: grantRow.ownerUserId,
            action: "billing.dispute_resolved",
            entityType: "payment",
            entityId: grantRow.ownerUserId,
            details: { eventType: event.type, paymentId, paymentMode: mode },
          });
        }
      } else if (
        event.type === "subscription.active"
        || event.type === "subscription.updated"
        || event.type === "subscription.plan_changed"
        || event.type === "subscription.cancelled"
        || event.type === "subscription.expired"
        || event.type === "subscription.on_hold"
        || event.type === "subscription.past_due"
        || event.type === "subscription.paused"
        || event.type === "subscription.unpaused"
        || event.type === "subscription.failed"
        || event.type === "subscription.renewed"
        || event.type === "subscription.payment_method_inactive"
        || (event as { type: string }).type === "subscription.reactivated"
      ) {
        const subEventType = (event as { type: string }).type as Parameters<typeof applyDodoSubscriptionEventTx>[2];
        const subPayload = dodoSubscriptionPayloadSchema.parse((event as { data: unknown }).data);
        await applyDodoSubscriptionEventTx(tx, mode, subEventType, subPayload, eventTimestamp);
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
          reasonCode: error.review.reasonCode,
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
    .innerJoin(user, eq(user.id, mockSubscriptions.ownerUserId))
    .where(and(
      eq(mockSubscriptions.billingInterval, "year"),
      isNull(mockSubscriptions.endedAt),
      lte(mockSubscriptions.nextCreditDripAt, now),
      gt(mockSubscriptions.periodEnd, now),
      sql`${mockSubscriptions.creditCyclesGranted} < 12`,
      isNull(user.deletedAt),
      notActivelyBanned(mockSubscriptions.ownerUserId, now),
    ))
    .limit(50);

  let dripped = 0;
  for (const candidate of candidates) {
    try {
      const granted = await db.transaction(async (tx) => {
        await lockAccountOwner(tx, candidate.ownerUserId);
        const [ownerRow] = await tx
          .select({ deletedAt: user.deletedAt })
          .from(user)
          .where(eq(user.id, candidate.ownerUserId))
          .limit(1);
        if (!ownerRow || ownerRow.deletedAt) return false;
        if (await findActiveAccountBan(tx, candidate.ownerUserId, now)) return false;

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
    } catch (err) {
      log.error("Annual credit drip failed for subscriber", {
        ownerUserId: candidate.ownerUserId,
        error: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
      });
    }
  }
  return dripped;
}
