import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { accountBans, checkoutIntents, creditGrants, creditLedger, mockPaymentEvents, mockSubscriptions, plans, universes, user } from "@/db/schema";
import {
  changeSubscription, createCheckout, processAnnualCreditDrips, readCheckout, scheduleSubscription, simulateCheckout, simulateRenewal,
} from "@/modules/billing/service";
import { readUsage } from "@/modules/credit/usage";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, requestCancellation, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

describe("simulated billing with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });

  const starter = { kind: "subscription", code: "starter" } as const;
  const small = { kind: "topup", code: "small" } as const;

  async function buy(ownerId: string, input: Parameters<typeof createCheckout>[2], now?: Date) {
    const { db } = setup;
    const order = await createCheckout(db, ownerId, input, randomUUID(), now);
    return simulateCheckout(db, ownerId, order.id, "confirm", now);
  }

  async function draft(ownerId: string, universeId: string, now?: Date) {
    const { db } = setup;
    const { quoteId } = await createQuote(db, ownerId, quoteInput.parse({
      universeId, modelCode: "image-draft", kind: "image", parameters: { prompt: "A billing integration image" },
    }), now);
    return submitJob(db, ownerId, { quoteId, acknowledgedWarningIds: [] }, randomUUID(), now);
  }

  it("uses server pricing, grants on a verified result once, and spends subscription credits before top-ups", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const other = await fixture(db);
    const key = randomUUID();
    const order = await createCheckout(db, account.id, starter, key);
    expect(order).toMatchObject({ status: "PENDING", priceCents: 1299, credits: 800, currency: "USD" });
    expect(await createCheckout(db, account.id, starter, key)).toMatchObject({ id: order.id });
    await expect(createCheckout(db, account.id, { kind: "subscription", code: "studio" }, key))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(readCheckout(db, other.account.id, order.id)).rejects.toMatchObject({ status: 404 });
    await expect(simulateCheckout(db, other.account.id, order.id, "confirm")).rejects.toMatchObject({ status: 404 });
    expect(await readCheckout(db, account.id, order.id)).toMatchObject({ status: "PENDING" });
    expect(await readUsage(db, account.id)).toMatchObject({ plan: "explorer", available: 45 });
    const payment = await Promise.all([
      simulateCheckout(db, account.id, order.id, "confirm"),
      simulateCheckout(db, account.id, order.id, "confirm"),
    ]);
    expect(payment.map((entry) => entry.status)).toEqual(["PAID", "PAID"]);
    expect(await readUsage(db, account.id)).toMatchObject({ plan: "starter", available: 845, projectLimit: 5 });
    const [events] = await db.select({ total: count() }).from(mockPaymentEvents).where(eq(mockPaymentEvents.intentId, order.id));
    expect(events.total).toBe(1);
    const topUp = await buy(account.id, small);
    expect(topUp).toMatchObject({ status: "PAID", priceCents: 999, credits: 500 });
    const job = await draft(account.id, project.id);
    await processGeneration(db, job.jobId);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 1341, reserved: 0 });
    const commits = await db.select({ source: creditGrants.source, delta: creditLedger.reservedDelta })
      .from(creditLedger).innerJoin(creditGrants, eq(creditLedger.grantId, creditGrants.id))
      .where(and(eq(creditLedger.jobId, job.jobId), eq(creditLedger.type, "COMMIT")));
    expect(commits).toEqual([{ source: "SUBSCRIPTION", delta: -4 }]);
  });

  it("changes plans at renewal once and keeps purchased credits after cancellation", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const start = new Date("2026-03-31T12:00:00Z");
    await buy(account.id, starter, start);
    await buy(account.id, small, start);
    expect(await scheduleSubscription(db, account.id, "creator", start))
      .toMatchObject({ scheduledPlan: "creator", periodEnd: new Date("2026-04-30T12:00:00Z") });
    await db.insert(universes).values([
      { ownerUserId: account.id, name: "Another universe 1", projectLanguage: "en", archivedAt: start },
      { ownerUserId: account.id, name: "Another universe 2", projectLanguage: "en", archivedAt: start },
      { ownerUserId: account.id, name: "Another universe 3", projectLanguage: "en", archivedAt: start },
    ]);
    const periodEnd = new Date("2026-04-30T12:00:00Z");
    await expect(simulateRenewal(db, account.id, periodEnd, start)).rejects.toMatchObject({ code: "RENEWAL_UNAVAILABLE" });
    const [renewed, duplicate] = await Promise.all([
      simulateRenewal(db, account.id, periodEnd, periodEnd),
      simulateRenewal(db, account.id, periodEnd, periodEnd),
    ]);
    expect(duplicate.id).toBe(renewed.id);
    const usage = await readUsage(db, account.id, periodEnd);
    expect(usage).toMatchObject({ plan: "creator", available: 2745, projectLimit: 10 });
    const cutover = new Date("2026-05-30T12:00:00Z");
    await scheduleSubscription(db, account.id, null, periodEnd);
    expect(await readUsage(db, account.id, periodEnd)).toMatchObject({ cancelAtPeriodEnd: true, plan: "creator" });
    await expect(simulateRenewal(db, account.id, cutover, cutover)).rejects.toMatchObject({ code: "RENEWAL_UNAVAILABLE" });
    expect(await readUsage(db, account.id, cutover)).toMatchObject({ plan: "explorer", available: 545 });
    await expect(draft(account.id, project.id, cutover)).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
    expect(await db.select().from(universes).where(eq(universes.ownerUserId, account.id))).toHaveLength(4);
  });

  it("refunds unused credits and does not return a refunded reservation to the balance", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const subscription = await buy(account.id, starter);
    const unused = await buy(account.id, small);
    expect(await simulateCheckout(db, account.id, unused.id, "refund")).toMatchObject({ status: "REFUNDED" });
    expect(await readUsage(db, account.id)).toMatchObject({ available: 845, underReview: false });
    const job = await draft(account.id, project.id);
    expect(await simulateCheckout(db, account.id, subscription.id, "refund")).toMatchObject({ status: "REFUNDED" });
    expect(await simulateCheckout(db, account.id, subscription.id, "refund")).toMatchObject({ status: "REFUNDED" });
    expect(await readUsage(db, account.id)).toMatchObject({ plan: "explorer", available: 45, reserved: 4, underReview: true });
    await expect(draft(account.id, project.id)).rejects.toMatchObject({ code: "BILLING_REVIEW" });
    await requestCancellation(db, account.id, job.jobId);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 45, reserved: 0 });
    const [intent] = await db.select().from(checkoutIntents).where(eq(checkoutIntents.id, subscription.id));
    if (!intent.grantId) throw new Error("Missing subscription grant.");
    const adjustments = await db.select().from(creditLedger)
      .where(and(eq(creditLedger.grantId, intent.grantId), eq(creditLedger.type, "ADJUSTMENT")));
    expect(adjustments).toMatchObject([{ availableDelta: -796 }]);
  });

  it("keeps cancelled or expired checkouts unpaid and disables simulation in production", async () => {
    const { db } = setup;
    const { account } = await fixture(db);
    const pending = await createCheckout(db, account.id, starter, randomUUID());
    await simulateCheckout(db, account.id, pending.id, "cancel");
    await expect(simulateCheckout(db, account.id, pending.id, "confirm")).rejects.toMatchObject({ code: "CHECKOUT_UNAVAILABLE" });
    const expired = await createCheckout(db, account.id, starter, randomUUID(), new Date(Date.now() - 3_600_000));
    await expect(simulateCheckout(db, account.id, expired.id, "confirm")).rejects.toMatchObject({ code: "CHECKOUT_UNAVAILABLE" });
    expect(await readUsage(db, account.id)).toMatchObject({ available: 45, plan: "explorer" });
    vi.stubEnv("KISALORA_ENV", "production");
    try {
      await expect(createCheckout(db, account.id, starter, randomUUID())).rejects.toMatchObject({ status: 404 });
      expect(await readUsage(db, account.id)).toMatchObject({ available: 0, mock: false });
    } finally {
      vi.stubEnv("KISALORA_ENV", "test");
    }
  });

  it("B-20: rejects changeSubscription with 503 CHECKOUT_UNAVAILABLE when payment mode is off", async () => {
    const { account } = await fixture(setup.db);
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "off");
    try {
      await expect(changeSubscription(setup.db, account.id, "starter")).rejects.toMatchObject({
        status: 503,
        code: "CHECKOUT_UNAVAILABLE",
      });
      await expect(changeSubscription(setup.db, account.id, null)).rejects.toMatchObject({
        status: 503,
        code: "CHECKOUT_UNAVAILABLE",
      });
    } finally {
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    }
  });

  it("IT1-06: processAnnualCreditDrips grants cycle-2 credits only to active, non-banned, non-deleted accounts", async () => {
    const { db } = setup;
    const activeSub = await fixture(db);
    const bannedSub = await fixture(db);
    const deletedSub = await fixture(db);
    const [starter] = await db.select().from(plans).where(and(eq(plans.code, "starter"), eq(plans.active, true)));
    const now = new Date("2026-06-01T00:00:00.000Z");
    const periodStart = new Date("2026-05-01T00:00:00.000Z");
    const periodEnd = new Date("2027-05-01T00:00:00.000Z");
    const nextCreditDripAt = new Date("2026-05-31T00:00:00.000Z");

    for (const entry of [activeSub, bannedSub, deletedSub]) {
      await db.insert(mockSubscriptions).values({
        ownerUserId: entry.account.id,
        planId: starter!.id,
        billingInterval: "year",
        paymentMode: "mock",
        periodStart,
        periodEnd,
        creditCyclesGranted: 1,
        nextCreditDripAt,
        providerStatus: "active",
      });
    }
    await db.insert(accountBans).values({
      userId: bannedSub.account.id,
      reason: "Banned during annual cycle",
      createdAt: periodStart,
      expiresAt: null,
    });
    await db.update(user).set({ deletedAt: periodStart }).where(eq(user.id, deletedSub.account.id));

    const dripped = await processAnnualCreditDrips(db, now);
    expect(dripped).toBe(1);

    const activeGrants = await db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, activeSub.account.id));
    const bannedGrants = await db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, bannedSub.account.id));
    const deletedGrants = await db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, deletedSub.account.id));
    expect(activeGrants).toHaveLength(1);
    expect(bannedGrants).toHaveLength(0);
    expect(deletedGrants).toHaveLength(0);
  });
});
