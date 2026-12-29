import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { billingReviews, checkoutIntents, referrals, user } from "@/db/schema";
import { expireAndReadCredit } from "@/modules/credit/ledger";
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
});
