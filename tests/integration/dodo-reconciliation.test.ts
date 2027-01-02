import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  appSettings, billingReviews, checkoutIntents, creditGrants, mockSubscriptions, plans,
  user, voucherRedemptions, vouchers,
} from "@/db/schema";
import { DODO_RECONCILIATION_SETTING_KEY, reconcileCheckoutIntent, reconcileDodoBilling } from "@/modules/billing/reconciliation";
import {
  cancelProviderCheckout, cancelScheduledPlanChange, changeSubscription,
  createProviderCheckout, fulfillVerifiedDodoPaymentTx, processDodoWebhook, reactivateSubscription,
} from "@/modules/billing/service";
import { fixture, startTestDatabase } from "./database";
import { jsonRequest, sessionFromAccount, stubTestOrigin, type MockSessionAccount } from "./http-harness";

const state = vi.hoisted(() => ({
  db: null as Database | null,
  account: null as MockSessionAccount,
  sessions: new Map<string, Record<string, unknown>>(),
  payments: new Map<string, Record<string, unknown>>(),
  subscriptions: new Map<string, Record<string, unknown>>(),
  paymentsListBySub: new Map<string, Array<Record<string, unknown>>>(),
  webhookEvent: null as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => sessionFromAccount(state.account),
    },
  }),
}));
vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoMode: () => "test",
  dodoHostedUrl: (url: string) => url,
  mapDodoUpstreamError: (err: unknown) => err,
  productCode: (kind: string, code: string, mode: string, interval = "month") =>
    `${kind}-${code}${kind === "subscription" && interval === "year" ? "-annual" : ""}-${mode}`,
  validateDodoProduct: async () => ({ currency: "USD", price: 0 }),
  validateDodoDiscount: async (_client: unknown, code: string) => ({ discountId: `dsc_${code}`, code }),
  createDodoSession: async () => { throw new Error("unused"); },
  unwrapDodoWebhook: () => state.webhookEvent,
  dodoClient: () => ({
    checkoutSessions: {
      retrieve: async (id: string) => {
        const found = state.sessions.get(id);
        if (!found) throw new Error(`Missing session ${id}`);
        return found;
      },
    },
    payments: {
      retrieve: async (id: string) => {
        const found = state.payments.get(id);
        if (!found) throw new Error(`Missing payment ${id}`);
        return found;
      },
      list: async ({ subscription_id }: { subscription_id?: string }) => ({
        items: subscription_id ? (state.paymentsListBySub.get(subscription_id) ?? []) : [],
      }),
    },
    subscriptions: {
      retrieve: async (id: string) => {
        const found = state.subscriptions.get(id);
        if (!found) throw new Error(`Missing sub ${id}`);
        return found;
      },
      changePlan: async (id: string, body: { product_id: string }) => {
        const found = state.subscriptions.get(id);
        if (found) found.scheduled_change = { product_id: body.product_id };
        return {};
      },
      cancelChangePlan: async (id: string) => {
        const found = state.subscriptions.get(id);
        if (found) found.scheduled_change = null;
      },
      update: async (id: string, body: { cancel_at_next_billing_date?: boolean }) => {
        const found = state.subscriptions.get(id);
        if (found && body.cancel_at_next_billing_date !== undefined) {
          found.cancel_at_next_billing_date = body.cancel_at_next_billing_date;
        }
        return found ?? {};
      },
    },
  }),
}));

import * as syncRoute from "@/app/api/v1/billing/checkout/[id]/sync/route";
import * as cancelIntentRoute from "@/app/api/v1/billing/checkout/[id]/cancel/route";
import * as cancelChangeRoute from "@/app/api/v1/billing/cancel-change/route";
import * as reactivateRoute from "@/app/api/v1/billing/reactivate/route";
import * as adminReconcileRoute from "@/app/api/v1/admin/billing-reviews/reconcile/route";

describe("Dodo reconciliation, lifecycle actions, and new route security guards", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  beforeEach(() => {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    state.account = null;
    state.sessions.clear();
    state.payments.clear();
    state.subscriptions.clear();
    state.paymentsListBySub.clear();
    state.webhookEvent = null;
  });

  it("reconciles pending checkout concurrently with webhook and grants credits strictly once", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const intentId = randomUUID();
    const sessionId = `cks_race_${intentId}`;
    const paymentId = `pay_race_${intentId}`;
    const subId = `sub_race_${intentId}`;

    await setup.db.insert(checkoutIntents).values({
      id: intentId,
      ownerUserId: account.id,
      key: `test:race:${intentId}`,
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
      planId: starter!.id,
      priceCents: 1299,
      originalPriceCents: 1299,
      discountCents: 0,
      currency: "USD",
      credits: 450,
      paymentMode: "test",
      providerSessionId: sessionId,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const paymentObj = {
      payment_id: paymentId,
      checkout_session_id: sessionId,
      currency: "USD",
      total_amount: 1299,
      tax: 0,
      metadata: { kisalora_intent_id: intentId },
      product_cart: null,
      subscription_ids: [subId],
      service_periods: [{
        subscription_id: subId,
        starts_at: "2026-06-01T00:00:00.000Z",
        ends_at: "2026-07-01T00:00:00.000Z",
      }],
      updated_at: "2026-06-01T00:00:02.000Z",
    };

    state.sessions.set(sessionId, { id: sessionId, payment_status: "succeeded", payment_id: paymentId });
    state.payments.set(paymentId, paymentObj);
    state.subscriptions.set(subId, {
      subscription_id: subId,
      product_id: "subscription-starter-test",
      quantity: 1,
      status: "active",
      customer: { customer_id: "cus_race_01" },
      previous_billing_date: "2026-06-01T00:00:00.000Z",
      next_billing_date: "2026-07-01T00:00:00.000Z",
    });
    state.webhookEvent = { type: "payment.succeeded", timestamp: "2026-06-01T00:00:02.000Z", data: paymentObj };

    // Race sync vs webhook concurrently
    await Promise.all([
      reconcileCheckoutIntent(setup.db, account.id, intentId),
      processDodoWebhook(setup.db, "body", new Headers({ "webhook-id": `evt_race_${intentId}` })),
    ]);

    const grants = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, paymentId));
    expect(grants).toHaveLength(1);
    const [intentAfter] = await setup.db.select().from(checkoutIntents).where(eq(checkoutIntents.id, intentId));
    expect(intentAfter?.status).toBe("PAID");
  });

  it("safely cancels unpaid pending Dodo checkout and refuses cancelling paid or processing sessions", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const [voucher] = await setup.db.insert(vouchers).values({
      code: `CXL${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "Cancel Release Test",
      discountType: "percentage",
      percentBps: 1000,
      dodoDiscountCode: "DODO_CXL",
      active: true,
    }).returning();

    const makeIntent = async (sessionId: string) => {
      const id = randomUUID();
      await setup.db.insert(checkoutIntents).values({
        id,
        ownerUserId: account.id,
        key: `test:cxl:${id}`,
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
        providerSessionId: sessionId,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      await setup.db.insert(voucherRedemptions).values({
        voucherId: voucher!.id,
        ownerUserId: account.id,
        checkoutIntentId: id,
        paymentMode: "test",
        originalPriceCents: 1200,
        discountCents: 120,
        finalPriceCents: 1080,
        status: "RESERVED",
      });
      return id;
    };

    const paidId = await makeIntent("cks_already_paid");
    state.sessions.set("cks_already_paid", { id: "cks_already_paid", payment_status: "succeeded", payment_id: "pay_1" });
    await expect(cancelProviderCheckout(setup.db, account.id, paidId)).rejects.toMatchObject({
      status: 409,
      code: "CHECKOUT_ALREADY_PAID",
    });

    const procId = await makeIntent("cks_processing");
    state.sessions.set("cks_processing", { id: "cks_processing", payment_status: "processing" });
    await expect(cancelProviderCheckout(setup.db, account.id, procId)).rejects.toMatchObject({
      status: 409,
      code: "CHECKOUT_PROCESSING",
    });

    const openId = await makeIntent("cks_open_unpaid");
    state.sessions.set("cks_open_unpaid", { id: "cks_open_unpaid", payment_status: null });
    const cancelled = await cancelProviderCheckout(setup.db, account.id, openId);
    expect(cancelled.status).toBe("CANCELLED");
    const [redemption] = await setup.db.select().from(voucherRedemptions)
      .where(eq(voucherRedemptions.checkoutIntentId, openId));
    expect(redemption?.status).toBe("RELEASED");
  });

  it("supports same-tier monthly->annual schedule, cancelScheduledPlanChange, cancel, and reactivate", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = `sub_lifecycle_ops_${randomUUID()}`;
    const now = new Date("2026-06-10T00:00:00.000Z");

    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      billingInterval: "month",
      paymentMode: "test",
      periodStart: new Date("2026-06-01T00:00:00.000Z"),
      periodEnd: new Date("2026-07-01T00:00:00.000Z"),
      providerSubscriptionId: subId,
      providerStatus: "active",
    });

    state.subscriptions.set(subId, {
      subscription_id: subId,
      product_id: "subscription-starter-test",
      status: "active",
      cancel_at_next_billing_date: false,
      scheduled_change: null,
      next_billing_date: "2026-07-01T00:00:00.000Z",
      customer: { customer_id: "cus_ops_1" },
    });

    // Switch same tier starter month -> starter year
    const changed = await changeSubscription(setup.db, account.id, "starter", now, "year");
    expect(changed).toMatchObject({ scheduledPlan: "starter", scheduledBillingInterval: "year", cancelAtPeriodEnd: false });

    // Cancel scheduled change
    await cancelScheduledPlanChange(setup.db, account.id, now);
    let [subRow] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id), eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subRow?.scheduledPlanId).toBeNull();
    expect(subRow?.scheduledBillingInterval).toBeNull();

    // Schedule cancel at period end, then reactivate
    await changeSubscription(setup.db, account.id, null, now);
    [subRow] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id), eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subRow?.cancelAtPeriodEnd).toBe(true);

    await reactivateSubscription(setup.db, account.id, now);
    [subRow] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id), eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subRow?.cancelAtPeriodEnd).toBe(false);
  });

  it("batch reconciles missed renewals, missed refunds, prevents refund resurrection, and records status in app_settings", async () => {
    // Isolate from rows inserted by earlier tests in this file
    await setup.db.delete(mockSubscriptions).where(eq(mockSubscriptions.paymentMode, "test"));
    await setup.db.update(checkoutIntents).set({ status: "CANCELLED" })
      .where(and(eq(checkoutIntents.paymentMode, "test"), eq(checkoutIntents.status, "PENDING")));

    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const subId = `sub_batch_rec_${randomUUID()}`;
    const renewalPayId = `pay_batch_ren_${randomUUID()}`;

    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      billingInterval: "month",
      paymentMode: "test",
      periodStart: new Date("2026-05-01T00:00:00.000Z"),
      periodEnd: new Date("2026-06-01T00:00:00.000Z"),
      providerSubscriptionId: subId,
      providerStatus: "active",
    });

    state.subscriptions.set(subId, {
      subscription_id: subId,
      product_id: "subscription-starter-test",
      quantity: 1,
      status: "active",
      cancel_at_next_billing_date: false,
      scheduled_change: null,
      previous_billing_date: "2026-06-01T00:00:00.000Z",
      next_billing_date: "2026-07-01T00:00:00.000Z",
      customer: { customer_id: "cus_batch_1" },
    });
    state.paymentsListBySub.set(subId, [{
      payment_id: renewalPayId,
      status: "succeeded",
      refund_status: "full",
      dispute_status: null,
    }]);
    state.payments.set(renewalPayId, {
      payment_id: renewalPayId,
      currency: "USD",
      total_amount: 1299,
      tax: 0,
      metadata: {},
      product_cart: null,
      subscription_ids: [subId],
      service_periods: [{
        subscription_id: subId,
        starts_at: "2026-06-01T00:00:00.000Z",
        ends_at: "2026-07-01T00:00:00.000Z",
      }],
    });

    const summary = await reconcileDodoBilling(setup.db, { now: new Date("2026-06-02T00:00:00.000Z") });
    expect(summary).toMatchObject({ mode: "test", syncedRenewals: 1, syncedRefunds: 1, errors: 0 });
    const [review] = await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, renewalPayId));
    expect(review?.reasonCode).toBe("REFUND_SPENT_CREDITS");
    // Security invariant: remote status === "active" must NOT resurrect a subscription whose paid period was just refunded
    const [subAfter] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id), eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subAfter?.endedAt).not.toBeNull();
    // R2-2 invariant: reconciliation (eventTimestamp=null) must NOT stamp lastProviderEventAt with `now`
    expect(subAfter?.lastProviderEventAt).toBeNull();
    const [setting] = await setup.db.select().from(appSettings).where(eq(appSettings.key, DODO_RECONCILIATION_SETTING_KEY));
    expect(setting?.value).toMatchObject({ mode: "test", syncedRenewals: 1, syncedRefunds: 1 });
  });

  it("R2-2 & R2-3 & R2-4: reconciles missed TOPUP refund/dispute, preserves webhook timestamps, and refuses re-opening cancelled intents", async () => {
    await setup.db.delete(mockSubscriptions).where(eq(mockSubscriptions.paymentMode, "test"));
    await setup.db.update(creditGrants).set({ revokedAt: new Date() })
      .where(and(eq(creditGrants.mode, "test"), eq(creditGrants.source, "TOPUP")));

    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const now = new Date();
    const topupPayId = `pay_topup_ref_${randomUUID()}`;
    await setup.db.insert(creditGrants).values({
      ownerUserId: account.id,
      source: "TOPUP",
      sourceEvent: `dodo:test:payment:${topupPayId}`,
      mode: "test",
      providerPaymentId: topupPayId,
      totalCredits: 300,
      createdAt: now,
    });
    state.payments.set(topupPayId, {
      payment_id: topupPayId,
      refund_status: null,
      refunds: [],
      disputes: [{ dispute_status: "dispute_opened" }],
    });

    // Also test R2-2: reconciliation at T=now does NOT block a real subscription.cancelled webhook emitted 5s earlier
    const subId = `sub_r2_ts_${randomUUID()}`;
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      billingInterval: "month",
      paymentMode: "test",
      periodStart: new Date(now.getTime() - 86_400_000),
      periodEnd: new Date(now.getTime() + 29 * 86_400_000),
      providerSubscriptionId: subId,
      providerStatus: "active",
    });
    state.subscriptions.set(subId, {
      subscription_id: subId,
      product_id: "subscription-starter-test",
      quantity: 1,
      status: "active",
      cancel_at_next_billing_date: false,
      scheduled_change: null,
      previous_billing_date: new Date(now.getTime() - 86_400_000).toISOString(),
      next_billing_date: new Date(now.getTime() + 29 * 86_400_000).toISOString(),
      customer: { customer_id: "cus_r2_ts" },
    });
    state.paymentsListBySub.set(subId, []);

    const summary = await reconcileDodoBilling(setup.db, { now });
    expect(summary).toMatchObject({ mode: "test", syncedRefunds: 1, errors: 0 });
    const [topupGrantAfter] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, topupPayId));
    expect(topupGrantAfter?.revokedAt).not.toBeNull();
    const [topupReview] = await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, topupPayId));
    expect(topupReview?.reasonCode).toBe("DISPUTE_OPENED");

    // Genuine webhook emitted 5 seconds BEFORE reconciliation ran MUST still apply (not dropped as stale!)
    state.webhookEvent = {
      type: "subscription.cancelled",
      timestamp: new Date(now.getTime() - 5_000).toISOString(),
      data: { subscription_id: subId, cancelled_at: new Date(now.getTime() - 5_000).toISOString() },
    };
    await processDodoWebhook(setup.db, "body", new Headers({ "webhook-id": `evt_r2_ts_${subId}` }));
    const [subAfter] = await setup.db.select().from(mockSubscriptions).where(and(
      eq(mockSubscriptions.ownerUserId, account.id), eq(mockSubscriptions.paymentMode, "test"),
    ));
    expect(subAfter?.endedAt).not.toBeNull();
    expect(subAfter?.providerStatus).toBe("cancelled");

    // R2-4: replaying an idempotency key whose prior attempt failed (status=CANCELLED) MUST reject, never create a Dodo session
    const other = await fixture(setup.db);
    const idempKey = `r2-fail-retry-${randomUUID()}`;
    await expect(createProviderCheckout(
      setup.db, other.account.id, { kind: "subscription", code: "starter", interval: "month" }, idempKey, "en",
    )).rejects.toThrow();
    await expect(createProviderCheckout(
      setup.db, other.account.id, { kind: "subscription", code: "starter", interval: "month" }, idempKey, "en",
    )).rejects.toMatchObject({ status: 409, code: "CHECKOUT_UNAVAILABLE" });
  });

  it("enforces auth, role separation, cross-tenant IDOR, CSRF origin, and maintenance gates on all 5 new routes", async () => {
    const owner = await fixture(setup.db);
    const stranger = await fixture(setup.db);
    const [adminRow] = await setup.db.insert(user).values({
      name: "Billing Admin",
      email: `admin-bill-${randomUUID()}@example.test`,
      role: "admin",
      emailVerified: true,
    }).returning();
    const [restrictedAdminRow] = await setup.db.insert(user).values({
      name: "Restricted Admin",
      email: `radmin-bill-${randomUUID()}@example.test`,
      role: "admin",
      emailVerified: true,
      mustChangePassword: true,
    }).returning();

    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const ownerIntentId = randomUUID();
    await setup.db.insert(checkoutIntents).values({
      id: ownerIntentId,
      ownerUserId: owner.account.id,
      key: `test:idor:${ownerIntentId}`,
      kind: "subscription",
      code: "starter",
      planId: starter!.id,
      priceCents: 1200,
      currency: "USD",
      credits: 450,
      paymentMode: "test",
      providerSessionId: `cks_idor_${ownerIntentId}`,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const ownerSession: NonNullable<MockSessionAccount> = {
      id: owner.account.id, name: "Owner", email: owner.account.email, role: "user", emailVerified: true, mustChangePassword: false, locale: "en",
    };
    const strangerSession: NonNullable<MockSessionAccount> = {
      id: stranger.account.id, name: "Stranger", email: stranger.account.email, role: "user", emailVerified: true, mustChangePassword: false, locale: "en",
    };
    const adminSession: NonNullable<MockSessionAccount> = { ...adminRow!, locale: "en" };
    const restrictedSession: NonNullable<MockSessionAccount> = { ...restrictedAdminRow!, locale: "en" };

    const calls = [
      {
        name: "POST sync",
        isAdmin: false,
        run: (origin?: string | null) => syncRoute.POST(
          jsonRequest(`/api/v1/billing/checkout/${ownerIntentId}/sync`, { origin }),
          { params: Promise.resolve({ id: ownerIntentId }) },
        ),
      },
      {
        name: "POST cancel intent",
        isAdmin: false,
        run: (origin?: string | null) => cancelIntentRoute.POST(
          jsonRequest(`/api/v1/billing/checkout/${ownerIntentId}/cancel`, { origin }),
          { params: Promise.resolve({ id: ownerIntentId }) },
        ),
      },
      {
        name: "POST cancel-change",
        isAdmin: false,
        run: (origin?: string | null) => cancelChangeRoute.POST(
          jsonRequest("/api/v1/billing/cancel-change", { origin }),
        ),
      },
      {
        name: "POST reactivate",
        isAdmin: false,
        run: (origin?: string | null) => reactivateRoute.POST(
          jsonRequest("/api/v1/billing/reactivate", { origin }),
        ),
      },
      {
        name: "POST admin reconcile",
        isAdmin: true,
        run: (origin?: string | null) => adminReconcileRoute.POST(
          jsonRequest("/api/v1/admin/billing-reviews/reconcile", { origin }),
        ),
      },
    ];

    for (const c of calls) {
      // Unauthenticated -> 401
      state.account = null;
      expect((await c.run()).status, `${c.name} unauth`).toBe(401);

      // mustChangePassword -> 403
      state.account = restrictedSession;
      expect((await c.run()).status, `${c.name} restricted`).toBe(403);

      // Role separation -> 403
      state.account = c.isAdmin ? ownerSession : adminSession;
      expect((await c.run()).status, `${c.name} wrong role`).toBe(403);

      // Cross-origin & missing origin -> 403 ORIGIN_FORBIDDEN
      state.account = c.isAdmin ? adminSession : ownerSession;
      for (const badOrigin of ["https://evil.example", null]) {
        const res = await c.run(badOrigin);
        expect(res.status, `${c.name} origin=${String(badOrigin)}`).toBe(403);
        expect(await res.json()).toMatchObject({ error: { code: "ORIGIN_FORBIDDEN" } });
      }
    }

    // Cross-tenant IDOR: stranger cannot sync or cancel owner's checkout intent
    state.account = strangerSession;
    expect((await calls[0]!.run()).status, "stranger sync IDOR").toBe(404);
    expect((await calls[1]!.run()).status, "stranger cancel IDOR").toBe(404);

    // Maintenance gate CLOSED -> 503 MAINTENANCE on all 5 routes
    const dir = await mkdtemp(join(tmpdir(), "kisalora-rec-maint-"));
    const gate = join(dir, "maintenance");
    await writeFile(gate, "CLOSED", "utf8");
    vi.stubEnv("MAINTENANCE_GATE_FILE", gate);
    try {
      for (const c of calls) {
        state.account = c.isAdmin ? adminSession : ownerSession;
        const res = await c.run();
        expect(res.status, `${c.name} maintenance`).toBe(503);
        expect(await res.json()).toMatchObject({ error: { code: "MAINTENANCE" } });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const [{ total }] = await setup.db.select({ total: count() }).from(checkoutIntents)
      .where(and(eq(checkoutIntents.id, ownerIntentId), eq(checkoutIntents.status, "PENDING")));
    expect(total).toBe(1);
  });

  it("IT1-03: serializes concurrent fulfillVerifiedDodoPaymentTx calls for top-up and 1-cycle-voucher subscription", async () => {
    const topupUser = await fixture(setup.db);
    const topupIntentId = randomUUID();
    const topupSessionId = `cks_it103_topup_${topupIntentId}`;
    const topupPaymentId = `pay_it103_topup_${topupIntentId}`;

    await setup.db.insert(checkoutIntents).values({
      id: topupIntentId,
      ownerUserId: topupUser.account.id,
      key: `test:it103-topup:${topupIntentId}`,
      kind: "topup",
      code: "small",
      priceCents: 999,
      originalPriceCents: 999,
      discountCents: 0,
      currency: "USD",
      credits: 500,
      paymentMode: "test",
      providerSessionId: topupSessionId,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const topupPayload = {
      payment_id: topupPaymentId,
      checkout_session_id: topupSessionId,
      currency: "USD" as const,
      total_amount: 999,
      tax: 0,
      metadata: { kisalora_intent_id: topupIntentId },
      product_cart: [{ product_id: "topup-small-test", quantity: 1 }],
    };
    const topupResolved = {
      kind: "fulfill" as const,
      productId: "topup-small-test",
      subscriptionId: null,
      providerCustomerId: "cus_it103_topup",
      remoteSubscription: null,
    };

    const topupResults = await Promise.all([
      setup.db.transaction((tx) => fulfillVerifiedDodoPaymentTx(tx, "test", topupPayload, topupResolved, null)),
      setup.db.transaction((tx) => fulfillVerifiedDodoPaymentTx(tx, "test", topupPayload, topupResolved, null)),
    ]);
    expect(topupResults.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(topupResults.filter((r) => r.duplicate)).toHaveLength(1);
    expect(await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, topupPaymentId))).toHaveLength(1);
    expect(await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, topupPaymentId))).toHaveLength(0);

    // 1-cycle-voucher-discounted subscription
    const subUser = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.version, 1)));
    const [oneCycleVoucher] = await setup.db.insert(vouchers).values({
      code: `ONE${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "One Cycle Promo",
      discountType: "percentage",
      percentBps: 2000,
      recurringCycles: 1,
      dodoDiscountCode: "DODO_ONE_CYC",
      active: true,
    }).returning();
    const subIntentId = randomUUID();
    const subSessionId = `cks_it103_sub_${subIntentId}`;
    const subPaymentId = `pay_it103_sub_${subIntentId}`;
    const subId = `sub_it103_${subIntentId}`;
    const discountedPrice = Math.round(1299 * 0.8);

    await setup.db.insert(checkoutIntents).values({
      id: subIntentId,
      ownerUserId: subUser.account.id,
      key: `test:it103-sub:${subIntentId}`,
      kind: "subscription",
      code: "starter",
      billingInterval: "month",
      planId: starter!.id,
      priceCents: discountedPrice,
      originalPriceCents: 1299,
      discountCents: 1299 - discountedPrice,
      voucherId: oneCycleVoucher!.id,
      voucherCode: oneCycleVoucher!.code,
      currency: "USD",
      credits: 450,
      paymentMode: "test",
      providerSessionId: subSessionId,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const subPayload = {
      payment_id: subPaymentId,
      checkout_session_id: subSessionId,
      currency: "USD" as const,
      total_amount: discountedPrice,
      tax: 0,
      metadata: { kisalora_intent_id: subIntentId },
      product_cart: null,
      subscription_ids: [subId],
      service_periods: [{
        subscription_id: subId,
        starts_at: "2026-07-01T00:00:00.000Z",
        ends_at: "2026-08-01T00:00:00.000Z",
        proration_factor: "1.0",
      }],
    };
    const subResolved = {
      kind: "fulfill" as const,
      productId: "subscription-starter-test",
      subscriptionId: subId,
      providerCustomerId: "cus_it103_sub",
      remoteSubscription: null,
    };

    const subResults = await Promise.all([
      setup.db.transaction((tx) => fulfillVerifiedDodoPaymentTx(tx, "test", subPayload, subResolved, null)),
      setup.db.transaction((tx) => fulfillVerifiedDodoPaymentTx(tx, "test", subPayload, subResolved, null)),
    ]);
    expect(subResults.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(subResults.filter((r) => r.duplicate)).toHaveLength(1);
    expect(await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, subPaymentId))).toHaveLength(1);
    expect(await setup.db.select().from(billingReviews).where(eq(billingReviews.providerPaymentId, subPaymentId))).toHaveLength(0);
  });
});
