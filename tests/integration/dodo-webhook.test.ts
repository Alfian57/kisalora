import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  billingReviews,
  checkoutIntents,
  creditGrants,
  creditLedger,
  mockSubscriptions,
  paymentWebhookEvents,
  paymentWebhookFailures,
  planProductMappings,
  plans,
  vouchers,
} from "@/db/schema";
import { processDodoWebhook } from "@/modules/billing/service";
import { fixture, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  event: null as unknown,
  throwError: null as Error | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoMode: () => "test",
  dodoClient: () => ({}),
  dodoHostedUrl: (url: string) => url,
  createDodoSession: async () => { throw new Error("Checkout is outside this test."); },
  productCode: (kind: string, code: string, mode: string) => `${kind}-${code}-${mode}`,
  validateDodoProduct: async () => ({ currency: "USD", price: 0 }),
  unwrapDodoWebhook: () => {
    if (state.throwError) throw state.throwError;
    return state.event;
  },
}));

describe("Dodo subscription webhook handling and resilience", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });
  beforeEach(() => {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    state.event = null;
    state.throwError = null;
  });

  function paymentEvent(paymentId: string, productId: string, priceCents: number, periodStart: string, periodEnd: string, subscriptionId = "provider-subscription-v1") {
    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: paymentId,
        metadata: { kisalora_intent_id: "not-a-checkout-intent" },
        product_cart: [{ product_id: productId, quantity: 1 }],
        currency: "USD",
        total_amount: priceCents,
        checkout_session_id: "renewal-checkout-session",
        subscription_ids: [subscriptionId],
        service_periods: [{
          subscription_id: subscriptionId, starts_at: periodStart, ends_at: periodEnd,
        }],
      },
    };
  }

  async function receive(eventId: string, rawBody = "verified-by-mock-provider") {
    return processDodoWebhook(setup.db, rawBody, new Headers({ "webhook-id": eventId }));
  }

  it("rejects empty or missing webhook-id headers with 401 without mutating the ledger", async () => {
    const [{ total: beforeLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    await expect(processDodoWebhook(setup.db, "{}", new Headers())).rejects.toMatchObject({ status: 401, code: "INVALID_WEBHOOK" });
    await expect(processDodoWebhook(setup.db, "{}", new Headers({ "webhook-id": "   " }))).rejects.toMatchObject({ status: 401, code: "INVALID_WEBHOOK" });
    const [{ total: afterLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    expect(afterLedger).toBe(beforeLedger);
  });

  it("rejects invalid webhook signatures with 401 without mutating the ledger", async () => {
    const [{ total: beforeLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    state.throwError = new Error("Invalid signature");
    await expect(receive("evt-bad-sig")).rejects.toMatchObject({ status: 401, code: "WEBHOOK_INVALID" });
    const [{ total: afterLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    expect(afterLedger).toBe(beforeLedger);
  });

  it("rejects malformed JSON payloads with 400 without mutating the ledger", async () => {
    const [{ total: beforeLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    state.throwError = new SyntaxError("Unexpected end of JSON input");
    await expect(receive("evt-malformed", "{bad")).rejects.toMatchObject({ status: 400, code: "WEBHOOK_INVALID" });
    const [{ total: afterLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    expect(afterLedger).toBe(beforeLedger);
  });

  it("ignores unknown event types idempotently without touching the credit ledger", async () => {
    const [{ total: beforeLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    state.event = { type: "subscription.note_added", data: { id: "note_1" } };

    await expect(receive("evt-unknown-1")).resolves.toMatchObject({ received: true, duplicate: false });
    await expect(receive("evt-unknown-1")).resolves.toMatchObject({ received: true, duplicate: true });

    const [{ total: afterLedger }] = await setup.db.select({ total: count() }).from(creditLedger);
    expect(afterLedger).toBe(beforeLedger);
  });

  it("handles out-of-order renewal before subscription exists and succeeds once recorded", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = "provider-sub-ooo";

    paymentEvent("payment-ooo-1", "subscription-starter-test", 1200, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("evt-ooo-1")).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [failed] = await setup.db.select().from(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, "evt-ooo-1"));
    expect(failed).toMatchObject({ attempts: 1, failureCode: "PAYMENT_RECONCILIATION_REQUIRED" });

    // Once the subscription row arrives, replaying the exact same renewal succeeds cleanly
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });
    await expect(receive("evt-ooo-1")).resolves.toMatchObject({ received: true, duplicate: false });
    const grants = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-ooo-1"));
    expect(grants).toHaveLength(1);
    expect(await setup.db.select().from(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, "evt-ooo-1"))).toHaveLength(0);
  });

  it("processes duplicate event IDs and duplicate payment IDs idempotently without double-granting credits", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = "provider-sub-dup";
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    paymentEvent("payment-dup-1", "subscription-starter-test", 1200, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("evt-dup-1")).resolves.toMatchObject({ received: true, duplicate: false });
    // Same eventId replayed
    await expect(receive("evt-dup-1")).resolves.toMatchObject({ received: true, duplicate: true });
    // Different eventId carrying the exact same payment_id
    await expect(receive("evt-dup-2")).resolves.toMatchObject({ received: true, duplicate: true });

    const grants = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-dup-1"));
    expect(grants).toHaveLength(1);
    const ledgerRows = await setup.db.select().from(creditLedger).where(eq(creditLedger.grantId, grants[0]!.id));
    expect(ledgerRows).toHaveLength(1);
  });

  it("keeps old subscriptions on their product version when unmapped and adopts a mapped version on renewal", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    if (!starter) throw new Error("Missing Starter v1.");
    const subId = "provider-sub-version-map";
    const [starterV2] = await setup.db.insert(plans).values({
      code: "starter", version: 2, active: false, priceCents: 1_500, annualPriceCents: 14_400, currency: "USD",
      limits: { ...starter.limits, credits: 700 },
    }).returning();
    await setup.db.insert(planProductMappings).values({
      planId: starterV2!.id, paymentMode: "test", billingInterval: "month", productId: "starter-monthly-v2",
      verifiedPriceCents: 1_500, currency: "USD", validatedAt: new Date(),
    });
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id, paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"), periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    paymentEvent("payment-v1", "unknown-product", 1_200, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v1")).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [failed] = await setup.db.select().from(paymentWebhookFailures)
      .where(eq(paymentWebhookFailures.eventId, "event-renewal-v1"));
    expect(failed).toMatchObject({ paymentMode: "test", attempts: 1, failureCode: "PAYMENT_RECONCILIATION_REQUIRED" });

    paymentEvent("payment-v1", "subscription-starter-test", 1_200, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v1")).resolves.toMatchObject({ received: true, duplicate: false });
    const [oldContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [oldGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v1"));
    expect(oldContract?.planId).toBe(starter.id);
    expect(oldGrant).toMatchObject({ mode: "test", totalCredits: 450 });
    expect(await setup.db.select().from(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, "event-renewal-v1")))
      .toHaveLength(0);

    paymentEvent("payment-v2", "starter-monthly-v2", 1_500, "2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v2")).resolves.toMatchObject({ received: true, duplicate: false });
    const [updatedContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [newGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v2"));
    const [{ total: versionEvents }] = await setup.db.select({ total: count() }).from(paymentWebhookEvents)
      .where(and(eq(paymentWebhookEvents.eventType, "payment.succeeded"), eq(paymentWebhookEvents.paymentMode, "test")));
    expect(updatedContract?.planId).toBe(starterV2!.id);
    expect(newGrant).toMatchObject({ mode: "test", totalCredits: 700 });
    expect(versionEvents).toBeGreaterThanOrEqual(2);
  });

  it("B-1: records a billing review and rejects overcharged pending checkout webhooks", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const intentId = randomUUID();
    const paymentId = `pay-overcharge-${randomUUID()}`;
    await setup.db.insert(checkoutIntents).values({
      id: intentId,
      ownerUserId: account.id,
      key: `test:overcharge:${intentId}`,
      kind: "subscription",
      code: "starter",
      planId: starter!.id,
      priceCents: 810,
      originalPriceCents: 900,
      discountCents: 90,
      currency: "USD",
      credits: 400,
      paymentMode: "test",
      providerSessionId: "cks_overcharge_1",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 900_000),
    });

    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: paymentId,
        metadata: { kisalora_intent_id: intentId },
        product_cart: [{ product_id: "subscription-starter-test", quantity: 1 }],
        currency: "USD",
        total_amount: 900,
        tax: 0,
        checkout_session_id: "cks_overcharge_1",
        subscription_ids: [`sub-overcharge-${intentId}`],
        service_periods: [{
          subscription_id: `sub-overcharge-${intentId}`,
          starts_at: "2026-02-01T00:00:00Z",
          ends_at: "2026-03-01T00:00:00Z",
        }],
      },
    };

    await expect(receive(`evt-overcharge-${intentId}`)).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [review] = await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, paymentId));
    expect(review).toBeDefined();
    expect(review?.ownerUserId).toBe(account.id);
    const [intentAfter] = await setup.db.select().from(checkoutIntents).where(eq(checkoutIntents.id, intentId));
    expect(intentAfter?.status).toBe("PENDING");
  });

  it("B-5: accepts discounted renewal while within recurringCycles and rejects after cycles exhaust", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = `sub-recur-${randomUUID()}`;
    const [voucher] = await setup.db.insert(vouchers).values({
      code: `REC${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "Recurring 10%",
      discountType: "percentage",
      percentBps: 1000,
      recurringCycles: 2,
      dodoDiscountCode: "DODO_REC10",
      active: true,
    }).returning();
    const [grant1] = await setup.db.insert(creditGrants).values({
      ownerUserId: account.id,
      source: "SUBSCRIPTION",
      sourceEvent: `dodo:test:period:${subId}:2026-01-01T00:00:00.000Z`,
      mode: "test",
      providerPaymentId: `pay-recur-1-${randomUUID()}`,
      totalCredits: 450,
      expiresAt: new Date("2026-02-01T00:00:00Z"),
    }).returning();
    await setup.db.insert(checkoutIntents).values({
      ownerUserId: account.id,
      key: `test:recur:${randomUUID()}`,
      kind: "subscription",
      code: "starter",
      planId: starter!.id,
      priceCents: 1080,
      originalPriceCents: 1200,
      discountCents: 120,
      voucherId: voucher!.id,
      voucherCode: voucher!.code,
      currency: "USD",
      credits: 450,
      paymentMode: "test",
      status: "PAID",
      grantId: grant1!.id,
      expiresAt: new Date("2026-02-01T00:00:00Z"),
    });
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    // Cycle 2 at discounted price (1080) succeeds
    paymentEvent(`pay-recur-2-${randomUUID()}`, "subscription-starter-test", 1080, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive(`evt-recur-2-${randomUUID()}`)).resolves.toMatchObject({ received: true, duplicate: false });

    // Cycle 3 at discounted price (1080) is rejected because recurringCycles = 2 is exhausted
    paymentEvent(`pay-recur-3-${randomUUID()}`, "subscription-starter-test", 1080, "2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z", subId);
    await expect(receive(`evt-recur-3-${randomUUID()}`)).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
  });

  it("B-6: verifies non-USD payments using USD settlement amount and rejects non-USD settlements", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = `sub-fx-${randomUUID()}`;
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: `pay-fx-bad-${randomUUID()}`,
        metadata: { kisalora_intent_id: "none" },
        product_cart: [{ product_id: "subscription-starter-test", quantity: 1 }],
        currency: "EUR",
        total_amount: 850,
        settlement_currency: "EUR",
        settlement_amount: 850,
        checkout_session_id: "fx-bad",
        subscription_ids: [subId],
        service_periods: [{ subscription_id: subId, starts_at: "2026-02-01T00:00:00Z", ends_at: "2026-03-01T00:00:00Z" }],
      },
    };
    await expect(receive(`evt-fx-bad-${randomUUID()}`)).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });

    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: `pay-fx-ok-${randomUUID()}`,
        metadata: { kisalora_intent_id: "none" },
        product_cart: [{ product_id: "subscription-starter-test", quantity: 1 }],
        currency: "IDR",
        total_amount: 195000,
        settlement_currency: "USD",
        settlement_amount: 1299,
        settlement_tax: 99,
        checkout_session_id: "fx-ok",
        subscription_ids: [subId],
        service_periods: [{ subscription_id: subId, starts_at: "2026-02-01T00:00:00Z", ends_at: "2026-03-01T00:00:00Z" }],
      },
    };
    await expect(receive(`evt-fx-ok-${randomUUID()}`)).resolves.toMatchObject({ received: true, duplicate: false });
  });

  it("B-7: refuses to overwrite an active subscription with a different providerSubscriptionId", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const existingSubId = `sub-keep-${randomUUID()}`;
    const conflictSubId = `sub-conflict-${randomUUID()}`;
    const intentId = randomUUID();
    const paymentId = `pay-conflict-${randomUUID()}`;
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 86_400_000),
      providerSubscriptionId: existingSubId,
    });
    await setup.db.insert(checkoutIntents).values({
      id: intentId,
      ownerUserId: account.id,
      key: `test:conflict:${intentId}`,
      kind: "subscription",
      code: "starter",
      planId: starter!.id,
      priceCents: 900,
      currency: "USD",
      credits: 400,
      paymentMode: "test",
      providerSessionId: "cks_conflict",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 900_000),
    });

    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: paymentId,
        metadata: { kisalora_intent_id: intentId },
        product_cart: [{ product_id: "subscription-starter-test", quantity: 1 }],
        currency: "USD",
        total_amount: 900,
        checkout_session_id: "cks_conflict",
        subscription_ids: [conflictSubId],
        service_periods: [{ subscription_id: conflictSubId, starts_at: "2026-02-01T00:00:00Z", ends_at: "2026-03-01T00:00:00Z" }],
      },
    };
    await expect(receive(`evt-conflict-${intentId}`)).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [subAfter] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id),
      eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subAfter?.providerSubscriptionId).toBe(existingSubId);
    const [review] = await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, paymentId));
    expect(review).toBeDefined();
  });

  it("B-22: handles subscription portal lifecycle events idempotently", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const [creator] = await setup.db.select().from(plans).where(and(eq(plans.code, "creator"), eq(plans.version, 1)));
    const subId = `sub-lifecycle-${randomUUID()}`;
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    state.event = {
      type: "subscription.updated",
      data: {
        subscription_id: subId,
        status: "active",
        cancel_at_next_billing_date: true,
        next_billing_date: "2026-02-05T00:00:00Z",
        scheduled_change: { product_id: "subscription-creator-test" },
      },
    };
    await expect(receive(`evt-sub-upd-${subId}`)).resolves.toMatchObject({ received: true });
    let [row] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(row?.cancelAtPeriodEnd).toBe(true);
    expect(row?.scheduledPlanId).toBe(creator!.id);

    state.event = {
      type: "subscription.plan_changed",
      data: {
        subscription_id: subId,
        product_id: "subscription-creator-test",
        cancel_at_next_billing_date: false,
        previous_billing_date: "2026-02-05T00:00:00Z",
        next_billing_date: "2026-03-05T00:00:00Z",
      },
    };
    await expect(receive(`evt-sub-chg-${subId}`)).resolves.toMatchObject({ received: true });
    [row] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(row?.planId).toBe(creator!.id);
    expect(row?.scheduledPlanId).toBeNull();
    expect(row?.cancelAtPeriodEnd).toBe(false);

    state.event = { type: "subscription.on_hold", data: { subscription_id: subId } };
    await expect(receive(`evt-sub-hold-${subId}`)).resolves.toMatchObject({ received: true });
    [row] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(row?.endedAt).not.toBeNull();

    state.event = { type: "subscription.cancelled", data: { subscription_id: subId, cancelled_at: "2026-02-10T00:00:00Z" } };
    await expect(receive(`evt-sub-cancel-${subId}`)).resolves.toMatchObject({ received: true });
    [row] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(row?.endedAt?.toISOString()).toBe("2026-02-10T00:00:00.000Z");

    state.event = { type: "subscription.expired", data: { subscription_id: subId, expires_at: "2026-03-05T00:00:00Z" } };
    await expect(receive(`evt-sub-exp-${subId}`)).resolves.toMatchObject({ received: true });
    [row] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(row?.endedAt?.toISOString()).toBe("2026-03-05T00:00:00.000Z");

    // Unmapped product_id on subscription.plan_changed must throw 503 PAYMENT_RECONCILIATION_REQUIRED (never silently 200 OK)
    state.event = {
      type: "subscription.plan_changed",
      data: {
        subscription_id: subId,
        product_id: "unmapped-product-id-xyz",
        cancel_at_next_billing_date: false,
        previous_billing_date: "2026-02-05T00:00:00Z",
        next_billing_date: "2026-03-05T00:00:00Z",
      },
    };
    await expect(receive(`evt-sub-unmapped-${subId}`)).rejects.toMatchObject({
      status: 503,
      code: "PAYMENT_RECONCILIATION_REQUIRED",
    });
  });
});
