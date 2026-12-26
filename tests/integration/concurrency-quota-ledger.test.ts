import { randomUUID } from "node:crypto";
import { and, count, eq, gt, isNull, or, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  billingReviews,
  checkoutIntents,
  creditAllocations,
  creditGrants,
  creditLedger,
  creditReservations,
  mcpTokens,
  mockSubscriptions,
  plans,
  storedImages,
  vouchers,
} from "@/db/schema";
import {
  createCheckout,
  processDodoWebhook,
  simulateCheckout,
} from "@/modules/billing/service";
import { permanentVoucherSeed } from "@/modules/billing/vouchers";
import { expireAndReadCredit, grantCredit, settleCredits } from "@/modules/credit/ledger";
import { readUsage } from "@/modules/credit/usage";
import { quoteInput } from "@/modules/generation/contracts";
import {
  createQuote,
  getGenerationWorkspaceStatus,
  requestCancellation,
  submitJob,
} from "@/modules/generation/service";
import { createMcpToken } from "@/modules/mcp/tokens";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const shared = vi.hoisted(() => ({
  db: null as Database | null,
  event: null as unknown,
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!shared.db) throw new Error("Test database not started.");
    return shared.db;
  },
}));

vi.mock("@/modules/billing/dodo-provider", () => ({
  dodoMode: () => "test",
  dodoClient: () => ({}),
  dodoHostedUrl: (url: string) => url,
  createDodoSession: async () => {
    throw new Error("Checkout session creation is outside this test.");
  },
  productCode: (kind: string, code: string, mode: string) => `${kind}-${code}-${mode}`,
  validateDodoProduct: async () => ({ currency: "USD", price: 0 }),
  unwrapDodoWebhook: () => shared.event,
}));

async function receiveWebhook(db: Database, eventId: string) {
  return processDodoWebhook(db, "verified-by-mock-provider", new Headers({ "webhook-id": eventId }));
}

async function seedApprovedImage(db: Database, ownerUserId: string, universeId: string) {
  const [row] = await db
    .insert(storedImages)
    .values({
      ownerUserId,
      universeId,
      originalName: "reference.png",
      mime: "image/png",
      bytes: 1300,
      sha256: "b".repeat(64),
      width: 32,
      height: 32,
      readyAt: new Date(),
      approvedAt: new Date(),
    })
    .returning({ id: storedImages.id });
  return row!.id;
}

describe("concurrency, quota, credit ledger, and billing webhook invariants", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let starterPlan: typeof plans.$inferSelect;
  let studioPlan: typeof plans.$inferSelect;

  beforeAll(async () => {
    setup = await startTestDatabase();
    shared.db = setup.db;
    await setup.db.insert(vouchers).values(permanentVoucherSeed).onConflictDoNothing();
    const allPlans = await setup.db.select().from(plans);
    const starter = allPlans.find((plan) => plan.code === "starter" && plan.version === 1);
    const studio = allPlans.find((plan) => plan.code === "studio" && plan.version === 1);
    if (!starter || !studio) throw new Error("Missing starter or studio plan seed.");
    starterPlan = starter;
    studioPlan = studio;
  });

  afterAll(async () => {
    shared.db = null;
    await setup?.close();
  });

  beforeEach(() => {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    shared.event = null;
  });

  it("A-02: concurrent createMcpToken calls cannot exceed the 10-token cap", async () => {
    const { db } = setup;
    const { account } = await fixture(db);
    const now = new Date();

    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        createMcpToken(account.id, {
          name: `Concurrent Token ${index}`,
          scopes: ["read"],
          expiresInDays: 30,
        }),
      ),
    );

    const [{ activeCount }] = await db
      .select({ activeCount: count() })
      .from(mcpTokens)
      .where(
        and(
          eq(mcpTokens.userId, account.id),
          isNull(mcpTokens.revokedAt),
          or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now)),
        ),
      );
    const fulfilled = results.filter((entry) => entry.status === "fulfilled");
    const rejected = results.filter((entry) => entry.status === "rejected");

    expect(activeCount).toBeLessThanOrEqual(10);
    expect(fulfilled).toHaveLength(10);
    expect(rejected).toHaveLength(2);
    for (const entry of rejected) {
      expect(entry.reason).toMatchObject({ code: "TOKEN_LIMIT_REACHED" });
    }
  });

  it("C-02: concurrent expiry reads via getGenerationWorkspaceStatus do not throw 23505", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const expiry = new Date("2026-06-01T12:00:00Z");
    const afterExpiry = new Date("2026-06-01T12:00:01Z");

    await db.transaction(async (tx) => {
      // Zero out the welcome slot so balances come solely from the expiring grant.
      const welcomeId = await grantCredit(
        tx,
        account.id,
        "WELCOME",
        `kisalora:mock:welcome:${account.id}`,
        1,
        null,
        "mock",
      );
      if (welcomeId) {
        await tx.insert(creditLedger).values({
          ownerUserId: account.id,
          grantId: welcomeId,
          eventKey: `zero-welcome:${welcomeId}`,
          type: "ADJUSTMENT",
          availableDelta: -1,
          reservedDelta: 0,
        });
      }
      await grantCredit(tx, account.id, "SUBSCRIPTION", `c02-race:${account.id}`, 10, expiry, "mock");
    });

    const results = await Promise.all([
      ...Array.from({ length: 4 }, () =>
        getGenerationWorkspaceStatus(db, account.id, project.id, afterExpiry),
      ),
      ...Array.from({ length: 4 }, () =>
        db.transaction((tx) => expireAndReadCredit(tx, account.id, afterExpiry)),
      ),
    ]);

    for (const result of results) {
      if ("availableCredits" in result) {
        expect(result.availableCredits).toBe(0);
      } else {
        expect(result.available).toBe(0);
      }
    }
  });

  it("C-02: releasing a job with stale clock after grant expiry does not brick the account with 23505", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const tMinus10 = new Date("2026-06-01T11:59:50Z");
    const tMinus1 = new Date("2026-06-01T11:59:59Z");
    const tExpiry = new Date("2026-06-01T12:00:00Z");
    const tPlus1 = new Date("2026-06-01T12:00:01Z");
    const tPlus2 = new Date("2026-06-01T12:00:02Z");

    const { quoteId } = await createQuote(
      db,
      account.id,
      quoteInput.parse({
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "C-02 expiry release test" },
      }),
      tMinus10,
    );

    // Seed an expiring grant BEFORE submitJob so reserveCredits allocates from it (earliest expiresAt first).
    const expiringGrantId = await db.transaction(async (tx) =>
      grantCredit(tx, account.id, "SUBSCRIPTION", `c02-brick-real:${account.id}`, 10, tExpiry, "mock"),
    );
    if (!expiringGrantId) throw new Error("Missing expiring grant.");

    const submitted = await submitJob(
      db,
      account.id,
      { quoteId, acknowledgedWarningIds: [] },
      randomUUID(),
      tMinus10,
    );

    const [alloc] = await db
      .select()
      .from(creditAllocations)
      .where(and(eq(creditAllocations.jobId, submitted.jobId), eq(creditAllocations.grantId, expiringGrantId)));
    expect(alloc?.amount).toBeGreaterThan(0);

    // 1. Grant expires at T+1 while job credits are still reserved.
    const atPlus1 = await db.transaction((tx) => expireAndReadCredit(tx, account.id, tPlus1));
    const grantAtPlus1 = atPlus1.grants.find((g) => g.id === expiringGrantId);
    expect(grantAtPlus1).toMatchObject({ available: 0, reserved: alloc!.amount });

    // 2. Worker with a stale timestamp (T-1) releases the reservation.
    const released = await db.transaction((tx) =>
      settleCredits(tx, account.id, submitted.jobId, "RELEASE", tMinus1),
    );
    expect(released).toBe(true);

    // 3. Subsequent balance reads at T+2 must NOT throw 23505 or leave expired credits spendable.
    const atPlus2 = await db.transaction((tx) => expireAndReadCredit(tx, account.id, tPlus2));
    const grantAtPlus2 = atPlus2.grants.find((g) => g.id === expiringGrantId);
    expect(grantAtPlus2).toMatchObject({ available: 0, reserved: 0 });
  });

  it("C-07: reusing Idempotency-Key with added voucherCode rejects with 409 IDEMPOTENCY_CONFLICT", async () => {
    const { db } = setup;
    const { account } = await fixture(db);
    const idempotencyKey = randomUUID();

    const original = await createCheckout(
      db,
      account.id,
      { kind: "subscription", code: "starter" },
      idempotencyKey,
    );
    expect(original).toMatchObject({
      status: "PENDING",
      priceCents: 1200,
      voucherCode: null,
    });

    await expect(
      createCheckout(
        db,
        account.id,
        { kind: "subscription", code: "starter", voucherCode: "KISALORA10" },
        idempotencyKey,
      ),
    ).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
  });

  it("C-09: simulateCheckout in mock mode rejects a PENDING intent created with paymentMode 'test'", async () => {
    const { db } = setup;
    const { account } = await fixture(db);

    const [testIntent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: account.id,
        key: `test:create:${randomUUID()}`,
        kind: "subscription",
        code: "starter",
        planId: starterPlan.id,
        priceCents: 900,
        currency: "USD",
        credits: 400,
        paymentMode: "test",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 900_000),
      })
      .returning();

    await expect(
      simulateCheckout(db, account.id, testIntent!.id, "confirm"),
    ).rejects.toMatchObject({ status: 409, code: "INVALID_PAYMENT_MODE" });

    const [afterIntent] = await db
      .select()
      .from(checkoutIntents)
      .where(eq(checkoutIntents.id, testIntent!.id));
    expect(afterIntent?.status).toBe("PENDING");
    expect(afterIntent?.grantId).toBeNull();
  });

  it("C-03: releasing a reservation after refund.succeeded does not restore refunded credits and ends the subscription", async () => {
    const { db } = setup;
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      const { account, project } = await fixture(db);
      const now = new Date();
      const periodStart = new Date(now.getTime() - 60_000);
      const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60_000);
      const paymentId = `pay-c03-${randomUUID()}`;
      const subId = `sub-c03-${randomUUID()}`;

      const grantId = await db.transaction(async (tx) => {
        const welcomeId = await grantCredit(
          tx,
          account.id,
          "WELCOME",
          `kisalora:test:welcome:${account.id}`,
          1,
          null,
          "test",
        );
        if (welcomeId) {
          await tx.insert(creditLedger).values({
            ownerUserId: account.id,
            grantId: welcomeId,
            eventKey: `zero-welcome-c03:${welcomeId}`,
            type: "ADJUSTMENT",
            availableDelta: -1,
            reservedDelta: 0,
          });
        }
        return grantCredit(
          tx,
          account.id,
          "SUBSCRIPTION",
          `dodo:test:period:${subId}:${periodStart.toISOString()}`,
          400,
          periodEnd,
          "test",
          paymentId,
        );
      });
      if (!grantId) throw new Error("Missing test subscription grant.");

      await db.insert(mockSubscriptions).values({
        ownerUserId: account.id,
        planId: starterPlan.id,
        paymentMode: "test",
        periodStart,
        periodEnd,
        providerSubscriptionId: subId,
      });

      await db.insert(checkoutIntents).values({
        ownerUserId: account.id,
        key: `test:create:${randomUUID()}`,
        kind: "subscription",
        code: "starter",
        planId: starterPlan.id,
        priceCents: 900,
        currency: "USD",
        credits: 400,
        paymentMode: "test",
        status: "PAID",
        grantId,
        providerPaymentId: paymentId,
        expiresAt: periodEnd,
      });

      const { quoteId } = await createQuote(
        db,
        account.id,
        quoteInput.parse({
          universeId: project.id,
          modelCode: "image-draft",
          kind: "image",
          parameters: { prompt: "C-03 refund hold test" },
        }),
        now,
      );
      const job = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID(), now);

      shared.event = {
        type: "refund.succeeded",
        data: { payment_id: paymentId },
      };
      await receiveWebhook(db, `evt-c03-${randomUUID()}`);

      const [review] = await db
        .select()
        .from(billingReviews)
        .where(eq(billingReviews.providerPaymentId, paymentId));
      expect(review).toBeDefined();

      // Release the job reserved from the refunded payment grant.
      await requestCancellation(db, account.id, job.jobId, now);

      const balances = await db.transaction((tx) => expireAndReadCredit(tx, account.id, now));
      const [subscription] = await db
        .select()
        .from(mockSubscriptions)
        .where(eq(mockSubscriptions.ownerUserId, account.id));

      expect({
        available: balances.available,
        reserved: balances.reserved,
        subscriptionEnded: subscription?.endedAt !== null,
      }).toEqual({
        available: 0,
        reserved: 0,
        subscriptionEnded: true,
      });
    } finally {
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    }
  });

  it("B-4: keeps renewal grant balance at 0 when in-flight job releases after refund or dispute.lost", async () => {
    const { db } = setup;
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      const { account, project } = await fixture(db);
      const now = new Date();
      const subId = `provider-sub-b4-${randomUUID()}`;
      const paymentId = `pay-b4-${randomUUID()}`;
      const periodStart = new Date(now.getTime() - 60_000);
      const periodEnd = new Date(now.getTime() + 86_400_000);

      // Simulate a renewal grant with NO checkout_intents row
      const grantId = await db.transaction(async (tx) => {
        const welcomeId = await grantCredit(tx, account.id, "WELCOME", `kisalora:test:welcome:${account.id}`, 1, null, "test");
        if (welcomeId) {
          await tx.insert(creditLedger).values({
            ownerUserId: account.id, grantId: welcomeId, eventKey: `zero-b4:${welcomeId}`,
            type: "ADJUSTMENT", availableDelta: -1, reservedDelta: 0,
          });
        }
        return grantCredit(
          tx, account.id, "SUBSCRIPTION",
          `dodo:test:period:${subId}:${periodStart.toISOString()}`,
          400, periodEnd, "test", paymentId,
        );
      });
      await db.insert(mockSubscriptions).values({
        ownerUserId: account.id, planId: starterPlan.id, paymentMode: "test",
        periodStart, periodEnd, providerSubscriptionId: subId,
      });

      const { quoteId } = await createQuote(
        db, account.id,
        quoteInput.parse({ universeId: project.id, modelCode: "image-draft", kind: "image", parameters: { prompt: "B-4 renewal refund" } }),
        now,
      );
      const job = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID(), now);

      shared.event = { type: "dispute.opened", data: { payment_id: paymentId } };
      await receiveWebhook(db, `evt-b4-open-${randomUUID()}`);

      shared.event = { type: "dispute.lost", data: { payment_id: paymentId } };
      await receiveWebhook(db, `evt-b4-lost-${randomUUID()}`);

      await requestCancellation(db, account.id, job.jobId, now);

      const balances = await db.transaction((tx) => expireAndReadCredit(tx, account.id, now));
      const [grantRow] = await db.select().from(creditGrants).where(eq(creditGrants.id, grantId!));
      expect(grantRow?.revokedAt).not.toBeNull();
      expect(balances.available).toBe(0);
      expect(balances.reserved).toBe(0);
    } finally {
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    }
  });

  it("C-11: subscription renewal webhook clears stale endedAt and cancelAtPeriodEnd flags", async () => {
    const { db } = setup;
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    try {
      const { account } = await fixture(db);
      const subId = `provider-sub-c11-${randomUUID()}`;
      const paymentId = `pay-c11-${randomUUID()}`;

      await db.insert(mockSubscriptions).values({
        ownerUserId: account.id,
        planId: starterPlan.id,
        paymentMode: "test",
        periodStart: new Date("2026-01-01T00:00:00Z"),
        periodEnd: new Date("2026-02-01T00:00:00Z"),
        providerSubscriptionId: subId,
        endedAt: new Date("2026-01-20T00:00:00Z"),
        cancelAtPeriodEnd: true,
      });

      shared.event = {
        type: "payment.succeeded",
        data: {
          payment_id: paymentId,
          metadata: { kisalora_intent_id: "not-a-checkout-intent" },
          product_cart: [{ product_id: "subscription-starter-test", quantity: 1 }],
          currency: "USD",
          total_amount: 1200,
          checkout_session_id: "renewal-session-c11",
          subscription_ids: [subId],
          service_periods: [
            {
              subscription_id: subId,
              starts_at: "2026-02-01T00:00:00Z",
              ends_at: "2026-03-01T00:00:00Z",
            },
          ],
        },
      };

      await receiveWebhook(db, `evt-c11-${randomUUID()}`);

      const [updated] = await db
        .select()
        .from(mockSubscriptions)
        .where(eq(mockSubscriptions.ownerUserId, account.id));

      expect(updated).toMatchObject({
        periodStart: new Date("2026-02-01T00:00:00Z"),
        periodEnd: new Date("2026-03-01T00:00:00Z"),
        scheduledPlanId: null,
        endedAt: null,
        cancelAtPeriodEnd: false,
      });
    } finally {
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    }
  });

  it("prevents parallel submitJob overspend and negative per-grant balances across split and expired grants", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const now = new Date();

    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: studioPlan.id,
      paymentMode: "mock",
      periodStart: new Date(now.getTime() - 60_000),
      periodEnd: new Date(now.getTime() + 60_000),
    });

    const ids = await db.transaction(async (tx) => {
      // Zero out the default welcome slot so spendable balance is strictly 15 + 10 = 25.
      const welcomeId = await grantCredit(
        tx,
        account.id,
        "WELCOME",
        `kisalora:mock:welcome:${account.id}`,
        1,
        null,
        "mock",
      );
      if (welcomeId) {
        await tx.insert(creditLedger).values({
          ownerUserId: account.id,
          grantId: welcomeId,
          eventKey: `zero-welcome-split:${welcomeId}`,
          type: "ADJUSTMENT",
          availableDelta: -1,
          reservedDelta: 0,
        });
      }
      const expiredId = await grantCredit(
        tx,
        account.id,
        "SUBSCRIPTION",
        `split-expired:${account.id}`,
        20,
        new Date(now.getTime() - 5_000),
        "mock",
      );
      const expiringSubId = await grantCredit(
        tx,
        account.id,
        "SUBSCRIPTION",
        `split-sub:${account.id}`,
        15,
        new Date(now.getTime() + 3_600_000),
        "mock",
      );
      const topUpId = await grantCredit(
        tx,
        account.id,
        "TOPUP",
        `split-topup:${account.id}`,
        10,
        null,
        "mock",
      );
      return { expiredId: expiredId!, expiringSubId: expiringSubId!, topUpId: topUpId! };
    });

    const refImage = await seedApprovedImage(db, account.id, project.id);
    const quotes = await Promise.all(
      Array.from({ length: 5 }, () =>
        createQuote(
          db,
          account.id,
          quoteInput.parse({
            universeId: project.id,
            modelCode: "image-reference",
            kind: "image",
            referenceVersionIds: [refImage],
            parameters: { prompt: "Tight multi-grant parallel overspend test" },
          }),
          now,
        ),
      ),
    );
    expect(quotes.every((q) => q.creditAmount === 10)).toBe(true);

    const outcomes = await Promise.allSettled(
      quotes.map(({ quoteId }) =>
        submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID(), now),
      ),
    );

    const accepted = outcomes.filter((entry) => entry.status === "fulfilled");
    const rejected = outcomes.filter((entry) => entry.status === "rejected");
    expect(accepted).toHaveLength(2);
    expect(rejected).toHaveLength(3);
    for (const entry of rejected) {
      expect(entry.reason).toMatchObject({ code: "INSUFFICIENT_CREDITS" });
    }

    const perGrant = await db
      .select({
        grantId: creditGrants.id,
        available: sql<number>`COALESCE(SUM(${creditLedger.availableDelta}), 0)`.mapWith(Number),
        reserved: sql<number>`COALESCE(SUM(${creditLedger.reservedDelta}), 0)`.mapWith(Number),
      })
      .from(creditGrants)
      .leftJoin(creditLedger, eq(creditLedger.grantId, creditGrants.id))
      .where(eq(creditGrants.ownerUserId, account.id))
      .groupBy(creditGrants.id);

    for (const row of perGrant) {
      expect(row.available).toBeGreaterThanOrEqual(0);
    }
    const byId = new Map(perGrant.map((row) => [row.grantId, row]));
    expect(byId.get(ids.expiredId)).toMatchObject({ available: 0, reserved: 0 });
    expect(byId.get(ids.expiringSubId)).toMatchObject({ available: 0, reserved: 15 });
    expect(byId.get(ids.topUpId)).toMatchObject({ available: 5, reserved: 5 });

    const [{ totalAllocated }] = await db
      .select({ totalAllocated: sql<number>`COALESCE(SUM(${creditAllocations.amount}), 0)`.mapWith(Number) })
      .from(creditAllocations)
      .innerJoin(creditReservations, eq(creditReservations.jobId, creditAllocations.jobId))
      .where(eq(creditReservations.ownerUserId, account.id));
    expect(totalAllocated).toBe(20);
    expect(await readUsage(db, account.id, now)).toMatchObject({ available: 5, reserved: 20 });

    // Clean up reserved jobs so the account finishes settled.
    for (const entry of accepted) {
      await requestCancellation(db, account.id, entry.value.jobId, now);
    }
    expect(await readUsage(db, account.id, now)).toMatchObject({ available: 25, reserved: 0 });
  });
});
