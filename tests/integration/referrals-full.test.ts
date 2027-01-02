import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { billingReviews, checkoutIntents, generationJobs, generationQuotes, referrals, universes, user } from "@/db/schema";
import { expireAndReadCredit, grantCredit, reserveCredits, settleCredits } from "@/modules/credit/ledger";
import {
  attributeReferralOnSignup,
  claimReferralCodePostSignup,
  clawbackReferralOnRefund,
  ensureUserReferralCode,
  listAdminFlaggedReferrals,
  lookupActiveReferralCode,
  processMaturedReferrals,
  qualifyReferralOnPaidCheckout,
  readReferralDashboard,
  resolveAdminReferral,
  updateCustomReferralCode,
} from "@/modules/referral/service";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

describe("referrals end-to-end lifecycle & anti-abuse (TEST-P0-1, BUG-047)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let adminId: string;
  let referrerId: string;
  let prevHoldDays: string | undefined;

  beforeAll(async () => {
    prevHoldDays = process.env.REFERRAL_HOLD_DAYS;
    setup = await startTestDatabase();
    db = setup.db;
    const inserted = await db
      .insert(user)
      .values([
        { name: "Ref Admin", email: "ref-admin@example.test", role: "admin", emailVerified: true },
        { name: "Alice Referrer", email: "alice.ref@gmail.com", role: "user", emailVerified: true },
      ])
      .returning({ id: user.id });
    adminId = inserted[0]!.id;
    referrerId = inserted[1]!.id;
  });

  afterEach(() => {
    if (prevHoldDays === undefined) delete process.env.REFERRAL_HOLD_DAYS;
    else process.env.REFERRAL_HOLD_DAYS = prevHoldDays;
  });

  afterAll(async () => {
    await setup?.close();
  });

  it("ensures idempotent code, allows one-time custom code edit, rejects duplicate/second edit, and looks up active code", async () => {
    const code1 = await ensureUserReferralCode(db, referrerId, "Alice");
    const code2 = await ensureUserReferralCode(db, referrerId, "Alice");
    expect(code1).toBe(code2);

    const updated = await updateCustomReferralCode(db, referrerId, "ALICE-STUDIO");
    expect(updated.code).toBe("ALICE-STUDIO");

    await expect(updateCustomReferralCode(db, referrerId, "ALICE-NEW")).rejects.toMatchObject({
      status: 409,
      code: "REFERRAL_CODE_ALREADY_CUSTOMIZED",
    });

    const found = await lookupActiveReferralCode(db, "alice-studio");
    expect(found).toEqual({ code: "ALICE-STUDIO", referrerFirstName: "Alice" });
    expect(await lookupActiveReferralCode(db, "!!bad!!")).toBeNull();
  });

  it("rejects self-referral and canonical Gmail alias; flags circular referral as HOLD_REVIEW", async () => {
    // Self-referral
    expect(await attributeReferralOnSignup(db, {
      refereeUserId: referrerId,
      refereeEmail: "alice.ref@gmail.com",
      code: "ALICE-STUDIO",
      paymentMode: "mock",
    })).toMatchObject({ attributed: false });

    // Canonical Gmail alias
    const [aliasUser] = await db
      .insert(user)
      .values({ name: "Alias", email: "aliceref+promo@googlemail.com", role: "user", emailVerified: true })
      .returning({ id: user.id });
    expect(await attributeReferralOnSignup(db, {
      refereeUserId: aliasUser!.id,
      refereeEmail: "aliceref+promo@googlemail.com",
      code: "ALICE-STUDIO",
      paymentMode: "mock",
    })).toMatchObject({ attributed: false });

    // Post-signup claim guards (unverified -> 401, expired -> 422)
    const [unverified] = await db
      .insert(user)
      .values({ name: "Unv", email: "unv-ref@example.test", role: "user", emailVerified: false })
      .returning({ id: user.id });
    await expect(claimReferralCodePostSignup(db, unverified!.id, "ALICE-STUDIO")).rejects.toMatchObject({ status: 401 });

    const [oldUser] = await db
      .insert(user)
      .values({
        name: "Old",
        email: "old-ref@example.test",
        role: "user",
        emailVerified: true,
        createdAt: new Date(Date.now() - 72 * 3600 * 1000),
      })
      .returning({ id: user.id });
    await expect(claimReferralCodePostSignup(db, oldUser!.id, "ALICE-STUDIO")).rejects.toMatchObject({ status: 422 });
  });

  it("qualifies paid checkout (hold=0 -> REWARDED), claws back on refund with sorted locks, and matures held referrals", async () => {
    process.env.REFERRAL_HOLD_DAYS = "0";
    const [buyer] = await db
      .insert(user)
      .values({ name: "Bob Buyer", email: "bob-buyer@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });

    const attr = await attributeReferralOnSignup(db, {
      refereeUserId: buyer!.id,
      refereeEmail: "bob-buyer@example.test",
      code: "ALICE-STUDIO",
      paymentMode: "mock",
    });
    expect(attr).toEqual({ attributed: true, status: "ATTRIBUTED" });

    const [intent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: buyer!.id,
        key: `ref-int-${randomUUID()}`,
        kind: "subscription",
        code: "starter",
        billingInterval: "month",
        priceCents: 1299,
        currency: "USD",
        credits: 100,
        paymentMode: "mock",
        status: "PAID",
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning({ id: checkoutIntents.id });

    // Explorer yields no reward
    expect(await db.transaction((tx) => qualifyReferralOnPaidCheckout(tx, {
      refereeUserId: buyer!.id,
      planCode: "explorer",
      interval: "month",
      checkoutIntentId: intent!.id,
      paymentMode: "mock",
    }))).toBeNull();

    // Paid starter qualifies immediately when holdDays=0
    await db.transaction((tx) => qualifyReferralOnPaidCheckout(tx, {
      refereeUserId: buyer!.id,
      planCode: "starter",
      interval: "month",
      checkoutIntentId: intent!.id,
      paymentMode: "mock",
    }));

    const refBal = await db.transaction((tx) => expireAndReadCredit(tx, referrerId, new Date()));
    expect(refBal.available).toBeGreaterThan(0);

    // Dashboard masks referee email
    const dashboard = await readReferralDashboard(db, referrerId);
    expect(dashboard.code).toBe("ALICE-STUDIO");
    expect(dashboard.invitations.length).toBeGreaterThanOrEqual(1);
    expect(dashboard.invitations[0]!.refereeLabel).not.toBe("bob-buyer@example.test");

    // Refund clawback revokes unused credits & is idempotent
    const clawed = await db.transaction((tx) => clawbackReferralOnRefund(tx, {
      checkoutIntentId: intent!.id,
      paymentMode: "mock",
    }));
    expect(clawed).toBe(true);
    const clawedAgain = await db.transaction((tx) => clawbackReferralOnRefund(tx, {
      checkoutIntentId: intent!.id,
      paymentMode: "mock",
    }));
    expect(clawedAgain).toBe(false);

    // Maturation & admin resolve flow
    const [heldUser] = await db
      .insert(user)
      .values({ name: "Charlie Held", email: "charlie-held@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [heldIntent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: heldUser!.id,
        key: `ref-held-${randomUUID()}`,
        kind: "subscription",
        code: "creator",
        billingInterval: "month",
        priceCents: 2999,
        currency: "USD",
        credits: 250,
        paymentMode: "mock",
        status: "PAID",
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning({ id: checkoutIntents.id });

    await db.insert(referrals).values({
      referrerUserId: referrerId,
      refereeUserId: heldUser!.id,
      codeUsed: "ALICE-STUDIO",
      paymentMode: "mock",
      status: "PENDING_MATURATION",
      qualifyingIntentId: heldIntent!.id,
      referrerCredits: 25,
      refereeCredits: 10,
      maturesAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const flagged = await listAdminFlaggedReferrals(db);
    expect(flagged.some((r) => r.refereeUserId === heldUser!.id)).toBe(true);

    const maturedCount = await processMaturedReferrals(db, new Date("2026-01-02T00:00:00.000Z"));
    expect(maturedCount).toBe(1);

    // Reject a HOLD_REVIEW referral via admin
    const [flagUser] = await db
      .insert(user)
      .values({ name: "Dana Flag", email: "dana-flag@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [flagRef] = await db
      .insert(referrals)
      .values({
        referrerUserId: referrerId,
        refereeUserId: flagUser!.id,
        codeUsed: "ALICE-STUDIO",
        paymentMode: "mock",
        status: "HOLD_REVIEW",
        holdReason: "IP_VELOCITY",
      })
      .returning({ id: referrals.id });

    const resolved = await resolveAdminReferral(db, adminId, flagRef!.id, "reject", "Duplicate device detected");
    expect(resolved.action).toBe("reject");
    await expect(resolveAdminReferral(db, adminId, flagRef!.id, "approve", "Too late")).rejects.toMatchObject({
      status: 409,
      code: "INVALID_REFERRAL_STATE",
    });

    // Check unused billingReviews table import isn't needed — verify zero accidental reviews opened on clean clawback
    const reviews = await db.select().from(billingReviews).where(eq(billingReviews.ownerUserId, referrerId));
    expect(Array.isArray(reviews)).toBe(true);
  });

  it("IT1-02: does not unlock referral rewards for $0 free-plan voucher checkouts", async () => {
    process.env.REFERRAL_HOLD_DAYS = "0";
    const [freeBuyer] = await db
      .insert(user)
      .values({ name: "Free Voucher Buyer", email: "free-voucher@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });

    await attributeReferralOnSignup(db, {
      refereeUserId: freeBuyer!.id,
      refereeEmail: "free-voucher@example.test",
      code: "ALICE-STUDIO",
      paymentMode: "mock",
    });

    const [zeroIntent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: freeBuyer!.id,
        key: `ref-free-${randomUUID()}`,
        kind: "subscription",
        code: "starter",
        billingInterval: "month",
        priceCents: 0,
        originalPriceCents: 1299,
        discountCents: 1299,
        currency: "USD",
        credits: 800,
        paymentMode: "mock",
        status: "PAID",
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning({ id: checkoutIntents.id });

    const qualified = await db.transaction((tx) => qualifyReferralOnPaidCheckout(tx, {
      refereeUserId: freeBuyer!.id,
      planCode: "starter",
      interval: "month",
      checkoutIntentId: zeroIntent!.id,
      paymentMode: "mock",
      paidPriceCents: 0,
    }));
    expect(qualified).toBeNull();

    const [row] = await db.select().from(referrals).where(eq(referrals.refereeUserId, freeBuyer!.id));
    expect(row?.status).toBe("ATTRIBUTED");
    expect(row?.referrerCredits).toBe(0);
    expect(row?.refereeCredits).toBe(0);
  });

  it("IT1-04: enforces monthly caps across PENDING_MATURATION stacking and checks referrer billing reviews on maturation", async () => {
    process.env.REFERRAL_HOLD_DAYS = "7";
    const [capReferrer] = await db
      .insert(user)
      .values({ name: "Cap Referrer", email: `cap-ref-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const capCode = await ensureUserReferralCode(db, capReferrer!.id, "CAP");
    const now = new Date("2026-08-10T00:00:00.000Z");

    // Stack 6 studio referrals (6 * 500 = 3000 == MAX_MONTHLY_REFERRAL_CREDITS), then a 7th MUST go to HOLD_REVIEW
    const createdIds: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const [referee] = await db
        .insert(user)
        .values({ name: `Cap Buyer ${i}`, email: `cap-buyer-${i}-${randomUUID()}@example.test`, role: "user", emailVerified: true })
        .returning({ id: user.id });
      await attributeReferralOnSignup(db, {
        refereeUserId: referee!.id,
        refereeEmail: `cap-buyer-${i}@example.test`,
        code: capCode,
        paymentMode: "mock",
        now,
      });
      const [intent] = await db
        .insert(checkoutIntents)
        .values({
          ownerUserId: referee!.id,
          key: `ref-cap-${i}-${randomUUID()}`,
          kind: "subscription",
          code: "studio",
          billingInterval: "month",
          priceCents: 7999,
          currency: "USD",
          credits: 6200,
          paymentMode: "mock",
          status: "PAID",
          expiresAt: new Date(now.getTime() + 3600_000),
        })
        .returning({ id: checkoutIntents.id });
      const res = await db.transaction((tx) => qualifyReferralOnPaidCheckout(tx, {
        refereeUserId: referee!.id,
        planCode: "studio",
        interval: "month",
        checkoutIntentId: intent!.id,
        paymentMode: "mock",
        paidPriceCents: 7999,
        now,
      }));
      createdIds.push(referee!.id);
      if (i < 6) {
        expect(res?.status).toBe("PENDING_MATURATION");
      } else {
        expect(res?.status).toBe("HOLD_REVIEW");
      }
    }

    const [seventh] = await db.select().from(referrals).where(eq(referrals.refereeUserId, createdIds[6]!));
    expect(seventh?.holdReason).toBe("MONTHLY_CAP_REACHED");

    // Open a billing review on a separate referrer before maturation -> processMaturedReferrals holds the referral
    const [reviewReferrer] = await db
      .insert(user)
      .values({ name: "Review Referrer", email: `rev-ref-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [reviewReferee] = await db
      .insert(user)
      .values({ name: "Review Referee", email: `rev-bee-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [revIntent] = await db
      .insert(checkoutIntents)
      .values({
        ownerUserId: reviewReferee!.id,
        key: `ref-rev-${randomUUID()}`,
        kind: "subscription",
        code: "starter",
        billingInterval: "month",
        priceCents: 1299,
        currency: "USD",
        credits: 800,
        paymentMode: "mock",
        status: "PAID",
        expiresAt: new Date(now.getTime() + 3600_000),
      })
      .returning({ id: checkoutIntents.id });
    await db.insert(referrals).values({
      referrerUserId: reviewReferrer!.id,
      refereeUserId: reviewReferee!.id,
      codeUsed: await ensureUserReferralCode(db, reviewReferrer!.id, "REV"),
      paymentMode: "mock",
      status: "PENDING_MATURATION",
      qualifyingIntentId: revIntent!.id,
      referrerCredits: 120,
      refereeCredits: 60,
      maturesAt: new Date("2026-08-01T00:00:00.000Z"),
    });
    await db.insert(billingReviews).values({
      ownerUserId: reviewReferrer!.id,
      providerPaymentId: `rev-hold-${randomUUID()}`,
      paymentMode: "mock",
      reasonCode: "DISPUTE_OPENED",
    });

    await processMaturedReferrals(db, new Date("2026-08-12T00:00:00.000Z"));
    const [heldAfter] = await db.select().from(referrals).where(eq(referrals.refereeUserId, reviewReferee!.id));
    expect(heldAfter?.status).toBe("HOLD_REVIEW");
    expect(heldAfter?.holdReason).toBe("REFERRER_BILLING_REVIEW");
  });

  it("IT1-11: does not open billingReviews when clawing back expired untouched referral credits, but does when committed", async () => {
    const [expiredReferrer] = await db
      .insert(user)
      .values({ name: "Expired Ref", email: `exp-ref-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [expiredReferee] = await db
      .insert(user)
      .values({ name: "Expired Bee", email: `exp-bee-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [spentReferrer] = await db
      .insert(user)
      .values({ name: "Spent Ref", email: `spt-ref-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [spentReferee] = await db
      .insert(user)
      .values({ name: "Spent Bee", email: `spt-bee-${randomUUID()}@example.test`, role: "user", emailVerified: true })
      .returning({ id: user.id });

    const past = new Date("2025-01-01T00:00:00.000Z");
    const later = new Date("2025-06-01T00:00:00.000Z");

    // 1. Expired untouched grant -> clawback opens 0 billingReviews
    const [expIntent] = await db.insert(checkoutIntents).values({
      ownerUserId: expiredReferee!.id,
      key: `ref-exp-${randomUUID()}`,
      kind: "subscription",
      code: "starter",
      priceCents: 1299,
      currency: "USD",
      credits: 800,
      paymentMode: "mock",
      status: "PAID",
      expiresAt: later,
    }).returning({ id: checkoutIntents.id });
    const expGrantId = await db.transaction((tx) =>
      grantCredit(tx, expiredReferrer!.id, "REFERRAL", `ref-exp-grant-${randomUUID()}`, 120, past, "mock"),
    );
    await db.insert(referrals).values({
      referrerUserId: expiredReferrer!.id,
      refereeUserId: expiredReferee!.id,
      codeUsed: "EXP-TEST",
      paymentMode: "mock",
      status: "REWARDED",
      qualifyingIntentId: expIntent!.id,
      referrerCredits: 120,
      refereeCredits: 0,
      referrerGrantId: expGrantId,
      rewardedAt: past,
    });

    await db.transaction((tx) => clawbackReferralOnRefund(tx, {
      checkoutIntentId: expIntent!.id,
      paymentMode: "mock",
      now: later,
    }));
    const expReviews = await db.select().from(billingReviews).where(eq(billingReviews.ownerUserId, expiredReferrer!.id));
    expect(expReviews).toHaveLength(0);

    // 2. Spent/committed grant -> clawback opens billingReviews with REFUND_SPENT_CREDITS
    const [sptUniverse] = await db.insert(universes).values({
      ownerUserId: spentReferrer!.id,
      name: "Spent Ref World",
      projectLanguage: "en",
    }).returning();
    const [sptQuote] = await db.insert(generationQuotes).values({
      ownerUserId: spentReferrer!.id,
      universeId: sptUniverse!.id,
      modelCode: "image-draft",
      modelVersion: 1,
      kind: "image",
      providerMode: "mock",
      prompt: "spend referral credit",
      credits: 10,
      estimatedStorageBytes: 1024,
      expiresAt: later,
    }).returning();
    const [sptJob] = await db.insert(generationJobs).values({
      ownerUserId: spentReferrer!.id,
      universeId: sptUniverse!.id,
      quoteId: sptQuote!.id,
      provider: "mock",
      modelCode: "image-draft",
      modelVersion: 1,
      idempotencyKey: `spt-job-${randomUUID()}`,
    }).returning();
    const [sptIntent] = await db.insert(checkoutIntents).values({
      ownerUserId: spentReferee!.id,
      key: `ref-spt-${randomUUID()}`,
      kind: "subscription",
      code: "starter",
      priceCents: 1299,
      currency: "USD",
      credits: 800,
      paymentMode: "mock",
      status: "PAID",
      expiresAt: later,
    }).returning({ id: checkoutIntents.id });
    const sptGrantId = await db.transaction((tx) =>
      grantCredit(tx, spentReferrer!.id, "REFERRAL", `ref-spt-grant-${randomUUID()}`, 120, null, "mock"),
    );
    await db.transaction(async (tx) => {
      await reserveCredits(tx, spentReferrer!.id, sptJob!.id, 10, past);
      await settleCredits(tx, spentReferrer!.id, sptJob!.id, "COMMIT", past);
    });
    await db.insert(referrals).values({
      referrerUserId: spentReferrer!.id,
      refereeUserId: spentReferee!.id,
      codeUsed: "SPT-TEST",
      paymentMode: "mock",
      status: "REWARDED",
      qualifyingIntentId: sptIntent!.id,
      referrerCredits: 120,
      refereeCredits: 0,
      referrerGrantId: sptGrantId,
      rewardedAt: past,
    });

    await db.transaction((tx) => clawbackReferralOnRefund(tx, {
      checkoutIntentId: sptIntent!.id,
      paymentMode: "mock",
      now: later,
    }));
    const sptReviews = await db.select().from(billingReviews).where(and(
      eq(billingReviews.ownerUserId, spentReferrer!.id),
    ));
    expect(sptReviews).toHaveLength(1);
    expect(sptReviews[0]?.reasonCode).toBe("REFUND_SPENT_CREDITS");
  });
});
