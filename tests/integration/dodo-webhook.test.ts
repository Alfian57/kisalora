import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  creditGrants, paymentWebhookEvents, paymentWebhookFailures, planProductMappings, plans, mockSubscriptions,
} from "@/db/schema";
import { processDodoWebhook } from "@/modules/billing/service";
import { fixture, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({ event: null as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoMode: () => "test",
  dodoClient: () => ({}),
  dodoHostedUrl: (url: string) => url,
  createDodoSession: async () => { throw new Error("Checkout is outside this test."); },
  productCode: (kind: string, code: string, mode: string) => `${kind}-${code}-${mode}`,
  validateDodoProduct: async () => ({ currency: "USD", price: 0 }),
  unwrapDodoWebhook: () => state.event,
}));

describe("Dodo subscription webhook version mapping", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });
  beforeEach(() => {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    state.event = null;
  });

  function paymentEvent(paymentId: string, productId: string, priceCents: number, periodStart: string, periodEnd: string) {
    state.event = {
      type: "payment.succeeded",
      data: {
        payment_id: paymentId,
        metadata: { kisalora_intent_id: "not-a-checkout-intent" },
        product_cart: [{ product_id: productId, quantity: 1 }],
        currency: "USD",
        total_amount: priceCents,
        checkout_session_id: "renewal-checkout-session",
        subscription_ids: ["provider-subscription-v1"],
        service_periods: [{
          subscription_id: "provider-subscription-v1", starts_at: periodStart, ends_at: periodEnd,
        }],
      },
    };
  }

  async function receive(eventId: string) {
    return processDodoWebhook(setup.db, "verified-by-mock-provider", new Headers({ "webhook-id": eventId }));
  }

  it("retries verified failures, keeps old subscriptions on their product version, and adopts a mapped version when Dodo changes it", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(and(
      eq(plans.code, "starter"), eq(plans.version, 1),
    ));
    if (!starter) throw new Error("Missing Starter v1.");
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
      providerSubscriptionId: "provider-subscription-v1",
    });

    paymentEvent("payment-v1", "unknown-product", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z");
    await expect(receive("event-renewal-v1")).rejects.toMatchObject({ code: "PAYMENT_RECONCILIATION_REQUIRED" });
    const [failed] = await setup.db.select().from(paymentWebhookFailures)
      .where(eq(paymentWebhookFailures.eventId, "event-renewal-v1"));
    expect(failed).toMatchObject({ paymentMode: "test", attempts: 1, failureCode: "PAYMENT_RECONCILIATION_REQUIRED" });

    paymentEvent("payment-v1", "subscription-starter-test", 900, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z");
    await expect(receive("event-renewal-v1")).resolves.toMatchObject({ received: true, duplicate: false });
    const [oldContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [oldGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v1"));
    expect(oldContract?.planId).toBe(starter.id);
    expect(oldGrant).toMatchObject({ mode: "test", totalCredits: 400 });
    expect(await setup.db.select().from(paymentWebhookFailures).where(eq(paymentWebhookFailures.eventId, "event-renewal-v1")))
      .toHaveLength(0);

    paymentEvent("payment-v2", "starter-monthly-v2", 1_200, "2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z");
    await expect(receive("event-renewal-v2")).resolves.toMatchObject({ received: true, duplicate: false });
    const [updatedContract] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    const [newGrant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.providerPaymentId, "payment-v2"));
    const [eventCount] = await setup.db.select({ total: count() }).from(paymentWebhookEvents);
    expect(updatedContract?.planId).toBe(starterV2!.id);
    expect(newGrant).toMatchObject({ mode: "test", totalCredits: 700 });
    expect(eventCount.total).toBe(2);
  });
});
