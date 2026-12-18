import { createHash } from "node:crypto";
import { and, count, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  billingReviews, checkoutIntents, creditGrants, creditLedger, mockPaymentEvents, mockSubscriptions, paymentWebhookEvents, plans, user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig, getPaymentProviderMode, simulationEnabled } from "@/lib/config";
import { expireAndReadCredit, grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import { planLimits, type PlanCode } from "@/modules/plans/catalog";
import { type checkoutInput, type paymentAction, topUps } from "./contracts";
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

function publicIntent(intent: Intent) {
  return {
    id: intent.id, kind: intent.kind, code: intent.code, priceCents: intent.priceCents,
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
    .where(eq(billingReviews.ownerUserId, ownerId));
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
    const [previous] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, intentKey),
    ));
    if (previous) {
      if (previous.code !== input.code || previous.kind !== input.kind) {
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
      priceCents: plan?.priceCents ?? 0, credits: planLimits.parse(plan?.limits).credits,
    };
    const [intent] = await tx.insert(checkoutIntents).values({
      ...purchase, ownerUserId: ownerId, key: intentKey, kind: input.kind, code: input.code,
      planId: plan?.id, currency: plan?.currency ?? "USD", expiresAt: new Date(now.getTime() + 900_000),
      createdAt: now, updatedAt: now,
    }).returning();
    return publicIntent(intent);
  });
}

export async function createProviderCheckout(
  db: Database, ownerId: string, input: z.infer<typeof checkoutInput>, key: string,
  locale: "en" | "id", now = new Date(),
) {
  const mode = dodoMode();
  const intentKey = `${mode}:create:${createHash("sha256").update(key).digest("hex")}`;
  const prepared = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [previous] = await tx.select().from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), eq(checkoutIntents.key, intentKey),
    ));
    if (previous) {
      if (previous.code !== input.code || previous.kind !== input.kind || previous.paymentMode !== mode) {
        throw stateError("IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
        .where(eq(user.id, ownerId));
      if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      return { intent: previous, account };
    }
    await assertBillable(tx, ownerId);
    checkPurchase(input.kind, await accountSubscription(tx, ownerId), now);
    const [{ recent }] = await tx.select({ recent: count() }).from(checkoutIntents).where(and(
      eq(checkoutIntents.ownerUserId, ownerId), gt(checkoutIntents.createdAt, new Date(now.getTime() - 60_000)),
    ));
    if (recent >= 10) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    const plan = input.kind === "subscription" ? await planByCode(tx, input.code) : null;
    const purchase = input.kind === "topup" ? topUps[input.code] : {
      priceCents: plan?.priceCents ?? 0, credits: planLimits.parse(plan?.limits).credits,
    };
    const [intent] = await tx.insert(checkoutIntents).values({
      ...purchase, ownerUserId: ownerId, key: intentKey, kind: input.kind, code: input.code,
      planId: plan?.id, currency: plan?.currency ?? "USD", paymentMode: mode,
      expiresAt: new Date(now.getTime() + 900_000), createdAt: now, updatedAt: now,
    }).returning();
    const [account] = await tx.select({ email: user.email, name: user.name, locale: user.locale }).from(user)
      .where(eq(user.id, ownerId));
    if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    return { intent, account };
  });
  if (prepared.intent.checkoutUrl) return publicIntent(prepared.intent);

  const session = await createDodoSession({
    mode, kind: input.kind, code: input.code, intentId: prepared.intent.id,
    email: prepared.account.email, name: prepared.account.name,
    locale: prepared.account.locale === "id" ? "id" : locale,
    expectedPriceCents: prepared.intent.priceCents,
  });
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
) {
  const periodEnd = nextMonth(now);
  const grantId = await grantCredit(tx, ownerId, "SUBSCRIPTION", `${mode}:subscription:${intentId}`, credits, periodEnd, mode);
  if (!grantId) throw new Error("Activation credit already exists.");
  const values = {
    planId, periodStart: now, periodEnd, endedAt: null, updatedAt: now,
    scheduledPlanId: null, cancelAtPeriodEnd: false, paymentMode: mode,
    providerSubscriptionId: providerSubscriptionId ?? null,
  };
  await tx.insert(mockSubscriptions).values({ ownerUserId: ownerId, ...values })
    .onConflictDoUpdate({ target: mockSubscriptions.ownerUserId, set: values });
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
    ? await activate(tx, ownerId, intent.planId, intent.credits, intent.id, now, "mock")
    : await grantCredit(tx, ownerId, "TOPUP", `mock:topup:${intent.id}`, intent.credits, null, "mock");
  if (!grantId) throw new Error("Payment credit already exists.");
  const [paid] = await tx.update(checkoutIntents).set({ status: "PAID", grantId, updatedAt: now })
    .where(eq(checkoutIntents.id, intent.id)).returning();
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
  if (grant.available > 0) {
    await tx.insert(creditLedger).values({
      ownerUserId: ownerId, grantId, eventKey: `refund:${intent.id}`,
      type: "ADJUSTMENT", availableDelta: -grant.available, reservedDelta: 0,
    });
  }
  if (grant.reserved > 0 || committed > 0) {
    await tx.insert(billingReviews).values({ ownerUserId: ownerId, intentId: intent.id }).onConflictDoNothing();
  }
  if (intent.kind === "subscription" && grant.expiresAt && intent.planId) {
    await tx.update(mockSubscriptions).set({ endedAt: now, updatedAt: now }).where(and(
      eq(mockSubscriptions.ownerUserId, ownerId), eq(mockSubscriptions.planId, intent.planId),
      eq(mockSubscriptions.periodEnd, grant.expiresAt),
    ));
  }
  const [refunded] = await tx.update(checkoutIntents).set({ status: "REFUNDED", updatedAt: now })
    .where(eq(checkoutIntents.id, intent.id)).returning();
  return refunded;
}

export async function simulateCheckout(
  db: Database, ownerId: string, id: string, action: z.infer<typeof paymentAction>["action"], now = new Date(),
) {
  requireSimulation();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const intent = await ownedIntent(tx, ownerId, id);
    if (action === "confirm") return publicIntent(await confirm(tx, intent, now));
    if (action === "refund") return publicIntent(await refund(tx, intent, now));
    if (intent.status === "CANCELLED") return publicIntent(intent);
    if (intent.status !== "PENDING") throw stateError("CHECKOUT_UNAVAILABLE", "errors.checkoutUnavailable");
    await event(tx, ownerId, `mock:cancelled:${intent.id}`, intent.id, "CANCELLED", now);
    const [cancelled] = await tx.update(checkoutIntents).set({ status: "CANCELLED", updatedAt: now })
      .where(eq(checkoutIntents.id, id)).returning();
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
    }).where(eq(mockSubscriptions.ownerUserId, ownerId));
    return { periodEnd: subscription.periodEnd, scheduledPlan: plan?.code ?? null, cancelAtPeriodEnd: !plan };
  });
}

export async function changeSubscription(db: Database, ownerId: string, code: PlanCode | null, now = new Date()) {
  if (getPaymentProviderMode() === "mock") return scheduleSubscription(db, ownerId, code, now);
  const mode = dodoMode();
  const { subscription, plan } = await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const subscription = await accountSubscription(tx, ownerId);
    if (!active(subscription, now) || !subscription.providerSubscriptionId) {
      throw stateError("SUBSCRIPTION_INACTIVE", "errors.subscriptionInactive");
    }
    if (code) await assertBillable(tx, ownerId);
    return { subscription, plan: code ? await planByCode(tx, code) : null };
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
    const productId = productCode("subscription", plan.code, mode);
    if (remote.cancel_at_next_billing_date || remote.product_id === productId ||
      (remote.scheduled_change && remote.scheduled_change.product_id !== productId)) {
      throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    }
    if (!remote.scheduled_change) {
      await validateDodoProduct(client, productId, "subscription", plan.priceCents);
      await client.subscriptions.changePlan(subscriptionId, {
        product_id: productId, quantity: 1, effective_at: "next_billing_date",
        proration_billing_mode: "full_immediately", on_payment_failure: "prevent_change",
      }, { idempotencyKey: `kisalora:${subscriptionId}:${nextBill.toISOString()}:${plan.code}` });
    }
  } else {
    if (remote.scheduled_change) throw stateError("SUBSCRIPTION_CHANGE_PENDING", "errors.validation");
    if (!remote.cancel_at_next_billing_date) await client.subscriptions.update(subscriptionId, { cancel_at_next_billing_date: true });
  }
  const confirmed = await client.subscriptions.retrieve(subscriptionId);
  const confirmedProduct = confirmed.scheduled_change?.product_id;
  if ((plan && confirmedProduct !== productCode("subscription", plan.code, mode))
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
    const [intent] = await tx.insert(checkoutIntents).values({
      ownerUserId: ownerId, key, kind: "subscription", code: plan.code, planId: plan.id,
      priceCents: plan.priceCents, currency: plan.currency, credits, status: "PAID",
      expiresAt: now, createdAt: now, updatedAt: now,
    }).returning();
    await event(tx, ownerId, `mock:renewed:${intent.id}`, intent.id, "RENEWED", now);
    const grantId = await activate(tx, ownerId, plan.id, credits, intent.id, now);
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

function paidPlanForProduct(mode: "test" | "live", productId: string) {
  for (const code of ["starter", "creator", "studio"] as const) {
    try {
      if (productCode("subscription", code, mode) === productId) return code;
    } catch {
      continue;
    }
  }
  return null;
}

async function holdRefundedCredits(
  tx: Transaction, paymentId: string, mode: "test" | "live", now: Date,
) {
  const [grant] = await tx.select().from(creditGrants).where(and(
    eq(creditGrants.providerPaymentId, paymentId), eq(creditGrants.mode, mode),
  ));
  if (!grant) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  const { grants } = await expireAndReadCredit(tx, grant.ownerUserId, now);
  const balance = grants.find((item) => item.id === grant.id);
  if (!balance) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  if (balance.available > 0) {
    await tx.insert(creditLedger).values({
      ownerUserId: grant.ownerUserId, grantId: grant.id,
      eventKey: `provider-refund:${paymentId}`, type: "ADJUSTMENT",
      availableDelta: -balance.available, reservedDelta: 0,
    }).onConflictDoNothing();
  }
  const [intent] = await tx.select({ id: checkoutIntents.id }).from(checkoutIntents).where(and(
    eq(checkoutIntents.grantId, grant.id), eq(checkoutIntents.ownerUserId, grant.ownerUserId),
  ));
  const reviewIntent = intent?.id ?? (await tx.select({ id: checkoutIntents.id }).from(checkoutIntents).where(and(
    eq(checkoutIntents.ownerUserId, grant.ownerUserId), eq(checkoutIntents.paymentMode, mode),
  )).limit(1))[0]?.id;
  if (!reviewIntent) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
  await tx.insert(billingReviews).values({ ownerUserId: grant.ownerUserId, intentId: reviewIntent })
    .onConflictDoNothing();
}

export async function processDodoWebhook(db: Database, rawBody: string, headers: Headers) {
  const mode = dodoMode();
  const eventId = headers.get("webhook-id")?.trim();
  if (!eventId || eventId.length > 128) throw new ApiError(401, "INVALID_WEBHOOK", "errors.unauthenticated");
  const event = unwrapDodoWebhook(rawBody, headers, mode);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`dodo:${mode}:${eventId}`}), 5840301)`);
    const [prior] = await tx.select({ eventId: paymentWebhookEvents.eventId }).from(paymentWebhookEvents)
      .where(eq(paymentWebhookEvents.eventId, eventId));
    if (prior) return { received: true, duplicate: true };

    if (event.type === "payment.succeeded") {
      const payment = event.data;
      const [credited] = await tx.select({ id: creditGrants.id }).from(creditGrants).where(and(
        eq(creditGrants.mode, mode), eq(creditGrants.providerPaymentId, payment.payment_id),
      ));
      if (credited) return { received: true, duplicate: true };
      const intentId = z.uuid().safeParse(payment.metadata.kisalora_intent_id);
      const product = payment.product_cart?.length === 1 ? payment.product_cart[0] : null;
      if (!product || product.quantity !== 1 || payment.currency !== "USD") {
        throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
      }
      const intent = intentId.success ? (await tx.select().from(checkoutIntents).where(and(
        eq(checkoutIntents.id, intentId.data), eq(checkoutIntents.paymentMode, mode),
      )).for("update"))[0] : undefined;
      if (intent?.status === "PENDING") {
        const expectedProduct = productCode(intent.kind as "subscription" | "topup", intent.code, mode);
        if (product.product_id !== expectedProduct || payment.checkout_session_id !== intent.providerSessionId || payment.total_amount < intent.priceCents) {
          throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
        }
        let grantId: string | null = null;
        let subscriptionId: string | null = null;
        if (intent.kind === "subscription" && intent.planId) {
          subscriptionId = payment.subscription_ids[0] ?? null;
          if (!subscriptionId || payment.subscription_ids.length !== 1) {
            throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
          }
          const period = providerPeriod(event, subscriptionId);
          grantId = await grantCredit(tx, intent.ownerUserId, "SUBSCRIPTION",
            `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`, intent.credits, period.end, mode, payment.payment_id);
          if (grantId) {
            await tx.insert(mockSubscriptions).values({
              ownerUserId: intent.ownerUserId, planId: intent.planId, periodStart: period.start,
              periodEnd: period.end, endedAt: null, scheduledPlanId: null, cancelAtPeriodEnd: false,
              paymentMode: mode, providerSubscriptionId: subscriptionId,
            }).onConflictDoUpdate({ target: mockSubscriptions.ownerUserId, set: {
              planId: intent.planId, periodStart: period.start, periodEnd: period.end,
              endedAt: null, scheduledPlanId: null, cancelAtPeriodEnd: false,
              paymentMode: mode, providerSubscriptionId: subscriptionId, updatedAt: new Date(),
            } });
          }
        } else if (intent.kind === "topup" && payment.subscription_ids.length === 0) {
          grantId = await grantCredit(tx, intent.ownerUserId, "TOPUP",
            `dodo:${mode}:payment:${payment.payment_id}`, intent.credits, null, mode, payment.payment_id);
        }
        if (!grantId) throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
        await tx.update(checkoutIntents).set({
          status: "PAID", grantId, providerPaymentId: payment.payment_id, updatedAt: new Date(),
        }).where(eq(checkoutIntents.id, intent.id));
      } else if (payment.subscription_ids.length === 1 && product.product_id) {
        const subscriptionId = payment.subscription_ids[0];
        const [subscription] = await tx.select().from(mockSubscriptions).where(and(
          eq(mockSubscriptions.providerSubscriptionId, subscriptionId), eq(mockSubscriptions.paymentMode, mode),
        )).for("update");
        const planCode = paidPlanForProduct(mode, product.product_id);
        if (!subscription || !planCode || (intent && intent.status !== "PAID")) {
          throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
        }
        const plan = await planByCode(tx, planCode);
        const period = providerPeriod(event, subscriptionId);
        const grantId = await grantCredit(tx, subscription.ownerUserId, "SUBSCRIPTION",
          `dodo:${mode}:period:${subscriptionId}:${period.start.toISOString()}`,
          planLimits.parse(plan.limits).credits, period.end, mode, payment.payment_id);
        if (grantId && period.start >= subscription.periodStart) await tx.update(mockSubscriptions).set({
          planId: plan.id, periodStart: period.start, periodEnd: period.end,
          scheduledPlanId: null, updatedAt: new Date(),
        }).where(eq(mockSubscriptions.ownerUserId, subscription.ownerUserId));
      } else {
        throw new ApiError(503, "PAYMENT_RECONCILIATION_REQUIRED", "errors.unavailable");
      }
    } else if (event.type === "refund.succeeded") {
      await holdRefundedCredits(tx, event.data.payment_id, mode, new Date());
    } else if (event.type === "dispute.opened" || event.type === "dispute.lost") {
      await holdRefundedCredits(tx, event.data.payment_id, mode, new Date());
    }

    await tx.insert(paymentWebhookEvents).values({ eventId, paymentMode: mode, eventType: event.type });
    return { received: true, duplicate: false };
  });
}
