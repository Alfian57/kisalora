import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  creditGrants,
  creditLedger,
  mockSubscriptions,
  paymentWebhookEvents,
  paymentWebhookFailures,
  planProductMappings,
  plans,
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

    paymentEvent("payment-ooo-1", "subscription-starter-test", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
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

    paymentEvent("payment-dup-1", "subscription-starter-test", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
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
      code: "starter", version: 2, active: false, priceCents: 1_200, currency: "USD",
      limits: { ...starter.limits, credits: 700 },
    }).returning();
    await setup.db.insert(planProductMappings).values({
      planId: starterV2!.id, paymentMode: "test", productId: "starter-monthly-v2",
      verifiedPriceCents: 1_200, currency: "USD", validatedAt: new Date(),
    });
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id, paymentMode: "test",
      periodStart: new Date("2026-01-01T00:00:00Z"), periodEnd: new Date("2026-02-01T00:00:00Z"),
      providerSubscriptionId: subId,
    });

    paymentEvent("payment-v1", "unknown-product", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v1")).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [failed] = await setup.db.select().from(paymentWebhookFailures)
      .where(eq(paymentWebhookFailures.eventId, "event-renewal-v1"));
    expect(failed).toMatchObject({ paymentMode: "test", attempts: 1, failureCode: "PAYMENT_RECONCILIATION_REQUIRED" });

    paymentEvent("payment-v1", "subscription-starter-test", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v1")).resolves.toMatchObject({ received: true, duplicate: false });
    const [oldContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [oldGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v1"));
    expect(oldContract?.planId).toBe(starter.id);
    expect(oldGrant).toMatchObject({ mode: "test", totalCredits: 400 });
    expect(await setup.db.select().from(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, "event-renewal-v1")))
      .toHaveLength(0);

    paymentEvent("payment-v2", "starter-monthly-v2", 1_200, "2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z", subId);
    await expect(receive("event-renewal-v2")).resolves.toMatchObject({ received: true, duplicate: false });
    const [updatedContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [newGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v2"));
    const [{ total: versionEvents }] = await setup.db.select({ total: count() }).from(paymentWebhookEvents)
      .where(and(eq(paymentWebhookEvents.eventType, "payment.succeeded"), eq(paymentWebhookEvents.paymentMode, "test")));
    expect(updatedContract?.planId).toBe(starterV2!.id);
    expect(newGrant).toMatchObject({ mode: "test", totalCredits: 700 });
    expect(versionEvents).toBeGreaterThanOrEqual(2);
  });
});
