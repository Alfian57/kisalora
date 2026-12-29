import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { mockSubscriptions, plans } from "@/db/schema";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { reserveVerificationMail } from "@/lib/auth/verification-limits";
import { createCheckout, scheduleSubscription, simulateCheckout, simulateRenewal } from "@/modules/billing/service";
import { expireAndReadCredit, grantCredit } from "@/modules/credit/ledger";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, submitJob } from "@/modules/generation/service";
import { acceptInvitation, createInvitation } from "@/modules/universe/collaboration";
import { fixture, grantPlan, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("time-based business logic and calendar boundaries", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-time-boundaries-secret-long-enough");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3107");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("expires credit grants at the exact expiry millisecond", async () => {
    const { account } = await fixture(setup.db);
    const expiresAt = new Date("2026-02-28T23:59:59.000Z");

    await setup.db.transaction((tx) =>
      grantCredit(tx, account.id, "SUBSCRIPTION", "boundary-grant", 250, expiresAt, "mock"),
    );

    // 1ms before expiry: still available
    const justBefore = await setup.db.transaction((tx) =>
      expireAndReadCredit(tx, account.id, new Date(expiresAt.getTime() - 1)),
    );
    expect(justBefore.available).toBe(250);

    // Exact expiry instant: expired to 0
    const atExpiry = await setup.db.transaction((tx) =>
      expireAndReadCredit(tx, account.id, new Date(expiresAt.getTime())),
    );
    expect(atExpiry.available).toBe(0);
  });

  it("handles subscription renewal and cancel-at-period-end across February non-leap and leap month rollovers", async () => {
    // Non-leap February: Jan 31 -> Feb 28 boundary
    vi.useFakeTimers();
    const jan31 = new Date("2026-01-31T23:59:59.000Z");
    vi.setSystemTime(jan31);

    const { account } = await fixture(setup.db);
    const checkout = await createCheckout(
      setup.db,
      account.id,
      { kind: "subscription", code: "starter" },
      `feb-sub-${randomUUID()}`,
      jan31,
    );
    await simulateCheckout(setup.db, account.id, checkout.id, "confirm", jan31);
    const [sub] = await setup.db.select().from(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    expect(sub).toBeDefined();

    const periodEnd = sub!.periodEnd;
    // 1ms before period end: renewal must NOT run yet
    await expect(simulateRenewal(setup.db, account.id, periodEnd, new Date(periodEnd.getTime() - 1)))
      .rejects.toMatchObject({ code: "RENEWAL_UNAVAILABLE" });

    // Schedule cancel at period end just before boundary
    const scheduled = await scheduleSubscription(setup.db, account.id, null, new Date(periodEnd.getTime() - 1));
    expect(scheduled.cancelAtPeriodEnd).toBe(true);

    // Once canceled at period end, renewal at exact periodEnd is blocked
    await expect(simulateRenewal(setup.db, account.id, periodEnd, periodEnd))
      .rejects.toMatchObject({ code: "RENEWAL_UNAVAILABLE" });

    // Leap year February 2028 rollover (Feb 28 -> Feb 29 -> Mar 1)
    const leapUser = await fixture(setup.db);
    const feb28Leap = new Date("2028-02-28T12:00:00.000Z");
    vi.setSystemTime(feb28Leap);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    const feb29LeapEnd = new Date("2028-02-29T23:59:59.000Z");
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: leapUser.account.id,
      planId: starter!.id,
      periodStart: new Date("2028-01-29T23:59:59.000Z"),
      periodEnd: feb29LeapEnd,
    });
    await expect(simulateRenewal(setup.db, leapUser.account.id, feb29LeapEnd, new Date("2028-02-29T23:59:58.999Z")))
      .rejects.toMatchObject({ code: "RENEWAL_UNAVAILABLE" });
    const renewed = await simulateRenewal(setup.db, leapUser.account.id, feb29LeapEnd, feb29LeapEnd);
    expect(renewed.status).toBe("PAID");
  });

  it("expires generation quotes at the exact expiry millisecond", async () => {
    const baseNow = new Date("2026-03-31T23:58:00.000Z");
    const { account, project } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter!.id,
      periodStart: new Date("2026-03-01T00:00:00.000Z"),
      periodEnd: new Date("2026-04-01T00:00:00.000Z"),
    });
    await setup.db.transaction((tx) =>
      grantCredit(tx, account.id, "WELCOME", `quote-time-${randomUUID()}`, 100, null, "mock"),
    );

    const quote = await createQuote(
      setup.db,
      account.id,
      quoteInput.parse({
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Day to month rollover" },
      }),
      baseNow,
    );

    // Exact expiry instant (crosses midnight from Mar 31 -> Apr 1): rejected as QUOTE_EXPIRED
    await expect(
      submitJob(setup.db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID(), new Date(quote.expiresAt.getTime())),
    ).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });

    // 1ms before expiry: succeeds
    await expect(
      submitJob(setup.db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID(), new Date(quote.expiresAt.getTime() - 1)),
    ).resolves.toMatchObject({ status: "QUEUED" });
  });

  it("resets PostgreSQL rate limit windows at the exact window boundary", async () => {
    const prevCacheBackend = process.env.CACHE_BACKEND;
    process.env.CACHE_BACKEND = "memory";
    vi.useFakeTimers();
    const start = new Date("2026-02-28T23:59:30.000Z");
    vi.setSystemTime(start);
    const key = `time-rl:${randomUUID()}`;

    try {
      await enforceDbRateLimit({ key, max: 2, windowSeconds: 60 });
      await enforceDbRateLimit({ key, max: 2, windowSeconds: 60 });

      // 1ms before reset (Mar 1 00:00:29.999Z): still blocked
      vi.setSystemTime(new Date(start.getTime() + 59_999));
      await expect(enforceDbRateLimit({ key, max: 2, windowSeconds: 60 }))
        .rejects.toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfter: 1 });

      // Exact window reset (Mar 1 00:00:30.000Z): allowed again
      vi.setSystemTime(new Date(start.getTime() + 60_000));
      await expect(enforceDbRateLimit({ key, max: 2, windowSeconds: 60 })).resolves.toBeUndefined();
    } finally {
      if (prevCacheBackend === undefined) delete process.env.CACHE_BACKEND;
      else process.env.CACHE_BACKEND = prevCacheBackend;
    }
  });

  it("expires collaboration invitations at the exact 7-day mark using fake timers", async () => {
    vi.useFakeTimers();
    const createdAt = new Date("2026-02-24T10:00:00.000Z");
    vi.setSystemTime(createdAt);

    const owner = await fixture(setup.db);
    await grantPlan(setup.db, owner.account.id, "creator", createdAt);
    const invitee = await fixture(setup.db);
    const invite = await createInvitation(owner.account.id, owner.project.id, {
      email: invitee.account.email,
      role: "reviewer",
    }, "en");
    const token = invite.invitePath.split("/").at(-1)!;
    const expiresMs = new Date(invite.expiresAt).getTime();

    // Exact expiry instant (crosses Feb 28 -> Mar 3): rejected
    vi.setSystemTime(new Date(expiresMs));
    await expect(acceptInvitation(invitee.account.id, token)).rejects.toMatchObject({ status: 404 });

    // 1ms before expiry: accepted
    vi.setSystemTime(new Date(expiresMs - 1));
    await expect(acceptInvitation(invitee.account.id, token))
      .resolves.toMatchObject({ universeId: owner.project.id, role: "reviewer" });
  });

  it("enforces email verification resend cooldown boundaries across day rollover", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-02-28T23:59:00.000Z");
    vi.setSystemTime(t0);
    const accountId = randomUUID();
    const ip = "192.0.2.55";

    expect(await reserveVerificationMail(accountId, ip, false)).toMatchObject({ send: true });

    // 1ms before 2-minute cooldown ends (Mar 1 00:00:59.999Z)
    vi.setSystemTime(new Date(t0.getTime() + 119_999));
    expect(await reserveVerificationMail(accountId, ip, false)).toMatchObject({ send: false });

    // Exact boundary (Mar 1 00:01:00.000Z)
    vi.setSystemTime(new Date(t0.getTime() + 120_000));
    expect(await reserveVerificationMail(accountId, ip, false)).toMatchObject({ send: true });
  });
});
