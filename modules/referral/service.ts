import { randomBytes } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database, Transaction } from "@/db/connect";
import {
  auditLogs, billingReviews, checkoutIntents, creditGrants, creditLedger,
  referralCodes, referralMilestones, referrals, user,
  type BillingInterval, type ReferralStatus,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig, getPaymentProviderMode, getReferralHoldDays } from "@/lib/config";
import { findActiveAccountBan, notActivelyBanned } from "@/modules/account/ban-predicate";
import { expireAndReadCredit, grantCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import type { PlanCode } from "@/modules/plans/catalog";
import { evaluateReferralAbuse, hashIpForReferral, maskEmailForPrivacy } from "./anti-abuse";
import {
  computeReferralReward,
  IP_VELOCITY_MAX_ATTRIBUTIONS,
  IP_VELOCITY_WINDOW_MS,
  MAX_MONTHLY_REFERRAL_CREDITS,
  MAX_MONTHLY_REWARDED_REFERRALS,
  POST_SIGNUP_CLAIM_WINDOW_MS,
  REFERRAL_CREDIT_EXPIRY_DAYS,
  referralCodeSchema,
  referralMilestonesCatalog,
} from "./contracts";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function currentPaymentMode(): "mock" | "test" | "live" {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

function referralHashSecret(): string {
  const fromEnv = process.env.BETTER_AUTH_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  if (process.env.NODE_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET must be configured in production.");
  }
  return getAuthConfig().secret;
}

function generateRandomCode(nameHint?: string | null): string {
  const prefixRaw = (nameHint ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4);
  const prefix = prefixRaw.length >= 3 ? prefixRaw : "KISA";
  const bytes = randomBytes(5);
  let suffix = "";
  for (let i = 0; i < 5; i += 1) {
    suffix += ALPHABET[(bytes[i] ?? 0) % ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

export async function ensureUserReferralCode(
  db: Database | Transaction,
  userId: string,
  nameHint?: string | null,
): Promise<string> {
  const [existing] = await db
    .select({ code: referralCodes.code })
    .from(referralCodes)
    .where(eq(referralCodes.userId, userId))
    .limit(1);
  if (existing) return existing.code;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = generateRandomCode(attempt === 0 ? nameHint : null);
    const [inserted] = await db
      .insert(referralCodes)
      .values({ userId, code: candidate })
      .onConflictDoNothing()
      .returning({ code: referralCodes.code });
    if (inserted) return inserted.code;
    const [rechecked] = await db
      .select({ code: referralCodes.code })
      .from(referralCodes)
      .where(eq(referralCodes.userId, userId))
      .limit(1);
    if (rechecked) return rechecked.code;
  }
  throw new ApiError(500, "REFERRAL_CODE_GENERATION_FAILED", "errors.unavailable");
}

export async function lookupActiveReferralCode(db: Database, rawCode: string) {
  const parsed = referralCodeSchema.safeParse(rawCode);
  if (!parsed.success) return null;
  const [row] = await db
    .select({
      code: referralCodes.code,
      active: referralCodes.active,
      referrerName: user.name,
    })
    .from(referralCodes)
    .innerJoin(user, eq(user.id, referralCodes.userId))
    .where(and(
      eq(referralCodes.code, parsed.data),
      eq(referralCodes.active, true),
      isNull(user.deletedAt),
      notActivelyBanned(referralCodes.userId),
    ))
    .limit(1);
  if (!row) return null;
  const firstWord = row.referrerName.trim().split(/\s+/)[0] || "Creator";
  return { code: row.code, referrerFirstName: firstWord.slice(0, 28) };
}

export async function updateCustomReferralCode(db: Database, userId: string, rawCode: string) {
  const normalized = referralCodeSchema.parse(rawCode);
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, userId);
    const currentCode = await ensureUserReferralCode(tx, userId);
    const [row] = await tx
      .select()
      .from(referralCodes)
      .where(eq(referralCodes.userId, userId))
      .for("update");
    if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (row.customEditedAt) {
      throw new ApiError(409, "REFERRAL_CODE_ALREADY_CUSTOMIZED", "errors.conflict");
    }
    if (currentCode === normalized) return { code: normalized };
    const [taken] = await tx
      .select({ userId: referralCodes.userId })
      .from(referralCodes)
      .where(eq(referralCodes.code, normalized))
      .limit(1);
    if (taken) {
      throw new ApiError(409, "REFERRAL_CODE_TAKEN", "errors.conflict");
    }
    const now = new Date();
    const [updated] = await tx
      .update(referralCodes)
      .set({ code: normalized, customEditedAt: now })
      .where(eq(referralCodes.userId, userId))
      .returning({ code: referralCodes.code, customEditedAt: referralCodes.customEditedAt });
    return updated!;
  });
}

export async function attributeReferralOnSignup(
  db: Database,
  input: {
    refereeUserId: string;
    refereeEmail: string;
    code: string;
    signupIp?: string | null;
    paymentMode?: "mock" | "test" | "live";
    now?: Date;
  },
): Promise<{ attributed: boolean; status?: string; reason?: string }> {
  const parsed = referralCodeSchema.safeParse(input.code);
  if (!parsed.success) return { attributed: false, reason: "INVALID_CODE" };
  const now = input.now ?? new Date();
  const mode = input.paymentMode ?? currentPaymentMode();
  const ipHash = hashIpForReferral(input.signupIp, referralHashSecret());

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(eq(referrals.refereeUserId, input.refereeUserId))
      .limit(1);
    if (existing) return { attributed: false, reason: "ALREADY_ATTRIBUTED" };

    const [codeRow] = await tx
      .select({
        referrerUserId: referralCodes.userId,
        code: referralCodes.code,
        active: referralCodes.active,
        referrerEmail: user.email,
      })
      .from(referralCodes)
      .innerJoin(user, eq(user.id, referralCodes.userId))
      .where(and(eq(referralCodes.code, parsed.data), isNull(user.deletedAt), notActivelyBanned(referralCodes.userId, now)))
      .limit(1);
    if (!codeRow || !codeRow.active) return { attributed: false, reason: "CODE_NOT_FOUND" };

    const [reverse] = await tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(and(
        eq(referrals.referrerUserId, input.refereeUserId),
        eq(referrals.refereeUserId, codeRow.referrerUserId),
      ))
      .limit(1);

    let recentSameIpCount = 0;
    if (ipHash) {
      const windowStart = new Date(now.getTime() - IP_VELOCITY_WINDOW_MS);
      const [{ ipCount }] = await tx
        .select({ ipCount: count() })
        .from(referrals)
        .where(and(eq(referrals.signupIpHash, ipHash), gte(referrals.createdAt, windowStart)));
      recentSameIpCount = Number(ipCount);
    }

    const check = evaluateReferralAbuse({
      referrerUserId: codeRow.referrerUserId,
      refereeUserId: input.refereeUserId,
      referrerEmail: codeRow.referrerEmail,
      refereeEmail: input.refereeEmail,
      hasReverseReferral: Boolean(reverse),
      recentSameIpCount,
      ipVelocityLimit: IP_VELOCITY_MAX_ATTRIBUTIONS,
    });
    if (check.outcome === "reject") {
      return { attributed: false, reason: check.reason };
    }

    const status = check.outcome === "hold_review" ? "HOLD_REVIEW" : "ATTRIBUTED";
    const holdReason = check.outcome === "hold_review" ? check.reason : null;

    await tx
      .insert(referrals)
      .values({
        referrerUserId: codeRow.referrerUserId,
        refereeUserId: input.refereeUserId,
        codeUsed: codeRow.code,
        paymentMode: mode,
        status,
        signupIpHash: ipHash,
        holdReason,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: referrals.refereeUserId });

    return { attributed: true, status };
  });
}

export async function claimReferralCodePostSignup(
  db: Database,
  refereeUserId: string,
  rawCode: string,
  signupIp?: string | null,
  now = new Date(),
) {
  const code = referralCodeSchema.parse(rawCode);
  const [account] = await db
    .select({ id: user.id, email: user.email, emailVerified: user.emailVerified, createdAt: user.createdAt })
    .from(user)
    .where(eq(user.id, refereeUserId))
    .limit(1);
  if (!account || !account.emailVerified) {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }
  if (now.getTime() - account.createdAt.getTime() > POST_SIGNUP_CLAIM_WINDOW_MS) {
    throw new ApiError(422, "REFERRAL_CLAIM_WINDOW_EXPIRED", "errors.validation");
  }
  const mode = currentPaymentMode();
  const [{ paidCount }] = await db
    .select({ paidCount: count() })
    .from(checkoutIntents)
    .where(and(
      eq(checkoutIntents.ownerUserId, refereeUserId),
      eq(checkoutIntents.paymentMode, mode),
      inArray(checkoutIntents.status, ["PAID", "REFUNDED"]),
    ));
  if (Number(paidCount) > 0) {
    throw new ApiError(409, "REFERRAL_ALREADY_PURCHASED", "errors.conflict");
  }
  const result = await attributeReferralOnSignup(db, {
    refereeUserId,
    refereeEmail: account.email,
    code,
    signupIp,
    paymentMode: mode,
    now,
  });
  if (!result.attributed) {
    throw new ApiError(422, result.reason ?? "REFERRAL_REJECTED", "errors.validation");
  }
  return result;
}

async function grantReferralMilestones(
  tx: Transaction,
  referrerUserId: string,
  mode: "mock" | "test" | "live",
  now: Date,
) {
  const [{ rewardedTotal }] = await tx
    .select({ rewardedTotal: count() })
    .from(referrals)
    .where(and(
      eq(referrals.referrerUserId, referrerUserId),
      eq(referrals.paymentMode, mode),
      eq(referrals.status, "REWARDED"),
    ));
  const total = Number(rewardedTotal);
  const expiry = new Date(now.getTime() + REFERRAL_CREDIT_EXPIRY_DAYS * 86_400_000);

  for (const tier of referralMilestonesCatalog) {
    if (total < tier.threshold) continue;
    const [existing] = await tx
      .select({ id: referralMilestones.id })
      .from(referralMilestones)
      .where(and(
        eq(referralMilestones.referrerUserId, referrerUserId),
        eq(referralMilestones.paymentMode, mode),
        eq(referralMilestones.tierThreshold, tier.threshold),
      ))
      .limit(1);
    if (existing) continue;

    const grantId = await grantCredit(
      tx,
      referrerUserId,
      "REFERRAL",
      `referral:${mode}:milestone:${referrerUserId}:${tier.threshold}`,
      tier.bonusCredits,
      expiry,
      mode,
    );
    if (grantId) {
      await tx
        .insert(referralMilestones)
        .values({
          referrerUserId,
          paymentMode: mode,
          tierThreshold: tier.threshold,
          bonusCredits: tier.bonusCredits,
          grantId,
          createdAt: now,
        })
        .onConflictDoNothing();
    }
  }
}

async function releaseReferralRewardTx(
  tx: Transaction,
  referral: typeof referrals.$inferSelect,
  referrerCredits: number,
  refereeCredits: number,
  mode: "mock" | "test" | "live",
  now: Date,
) {
  // Deterministic sorted-UUID row lock order prevents deadlocks across concurrent bidirectional referrals
  for (const uid of [...new Set([referral.referrerUserId, referral.refereeUserId])].sort()) {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, uid)).for("update");
  }
  const expiry = new Date(now.getTime() + REFERRAL_CREDIT_EXPIRY_DAYS * 86_400_000);
  const referrerGrantId = referrerCredits > 0
    ? await grantCredit(
        tx,
        referral.referrerUserId,
        "REFERRAL",
        `referral:${mode}:referrer:${referral.id}`,
        referrerCredits,
        expiry,
        mode,
      )
    : null;
  const refereeGrantId = refereeCredits > 0
    ? await grantCredit(
        tx,
        referral.refereeUserId,
        "REFERRAL",
        `referral:${mode}:referee:${referral.id}`,
        refereeCredits,
        expiry,
        mode,
      )
    : null;

  await tx
    .update(referrals)
    .set({
      status: "REWARDED",
      referrerCredits,
      refereeCredits,
      referrerGrantId,
      refereeGrantId,
      rewardedAt: now,
      updatedAt: now,
    })
    .where(eq(referrals.id, referral.id));

  await grantReferralMilestones(tx, referral.referrerUserId, mode, now);
}

/**
 * Invoked atomically inside billing checkout confirmation / Dodo payment.succeeded
 * for subscription purchases. Rewards unlock ONLY on first verified paid subscription.
 */
export async function qualifyReferralOnPaidCheckout(
  tx: Transaction,
  input: {
    refereeUserId: string;
    planCode: PlanCode;
    interval: BillingInterval;
    checkoutIntentId: string;
    providerPaymentId?: string | null;
    paymentMode: "mock" | "test" | "live";
    paidPriceCents?: number;
    now?: Date;
  },
) {
  if (input.paidPriceCents !== undefined && input.paidPriceCents <= 0) {
    return null;
  }
  const now = input.now ?? new Date();
  const [referral] = await tx
    .select()
    .from(referrals)
    .where(and(
      eq(referrals.refereeUserId, input.refereeUserId),
      eq(referrals.paymentMode, input.paymentMode),
    ))
    .for("update");
  if (!referral) return null;
  if (referral.status !== "ATTRIBUTED" && referral.status !== "HOLD_REVIEW") {
    return null;
  }

  const reward = computeReferralReward(input.planCode, input.interval);
  if (reward.referrerCredits <= 0) return null;

  if (referral.status === "HOLD_REVIEW") {
    await tx
      .update(referrals)
      .set({
        qualifyingIntentId: input.checkoutIntentId,
        providerPaymentId: input.providerPaymentId ?? null,
        referrerCredits: reward.referrerCredits,
        refereeCredits: reward.refereeCredits,
        updatedAt: now,
      })
      .where(eq(referrals.id, referral.id));
    return { status: "HOLD_REVIEW" as const };
  }

  // Serialize monthly cap checks per referrer without inverting the caller's referee user row lock.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`referral-referrer:${referral.referrerUserId}`}))`);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const [[monthlyStats], [referrerReview], referrerBan, refereeBan] = await Promise.all([
    tx
      .select({
        rewardedCount: count(),
        creditsTotal: sql<number>`coalesce(sum(${referrals.referrerCredits}), 0)`.mapWith(Number),
      })
      .from(referrals)
      .where(and(
        eq(referrals.referrerUserId, referral.referrerUserId),
        eq(referrals.paymentMode, input.paymentMode),
        sql`(
          (${referrals.status} = 'REWARDED' AND ${referrals.rewardedAt} >= ${monthStart.toISOString()}::timestamptz)
          OR (${referrals.status} = 'PENDING_MATURATION' AND coalesce(${referrals.rewardedAt}, ${referrals.updatedAt}) >= ${monthStart.toISOString()}::timestamptz)
        )`,
      )),
    tx
      .select({ id: billingReviews.id })
      .from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, referral.referrerUserId), isNull(billingReviews.resolvedAt)))
      .limit(1),
    findActiveAccountBan(tx, referral.referrerUserId, now),
    findActiveAccountBan(tx, input.refereeUserId, now),
  ]);

  const overMonthlyCap =
    Number(monthlyStats?.rewardedCount ?? 0) >= MAX_MONTHLY_REWARDED_REFERRALS
    || Number(monthlyStats?.creditsTotal ?? 0) + reward.referrerCredits > MAX_MONTHLY_REFERRAL_CREDITS;

  if (overMonthlyCap || referrerReview || referrerBan || refereeBan) {
    await tx
      .update(referrals)
      .set({
        status: "HOLD_REVIEW",
        holdReason: referrerBan
          ? "REFERRER_BANNED"
          : refereeBan
            ? "REFEREE_BANNED"
            : referrerReview
              ? "REFERRER_BILLING_REVIEW"
              : "MONTHLY_CAP_REACHED",
        qualifyingIntentId: input.checkoutIntentId,
        providerPaymentId: input.providerPaymentId ?? null,
        referrerCredits: reward.referrerCredits,
        refereeCredits: reward.refereeCredits,
        updatedAt: now,
      })
      .where(eq(referrals.id, referral.id));
    return { status: "HOLD_REVIEW" as const };
  }

  const holdDays = getReferralHoldDays();
  if (holdDays > 0) {
    const maturesAt = new Date(now.getTime() + holdDays * 86_400_000);
    await tx
      .update(referrals)
      .set({
        status: "PENDING_MATURATION",
        qualifyingIntentId: input.checkoutIntentId,
        providerPaymentId: input.providerPaymentId ?? null,
        referrerCredits: reward.referrerCredits,
        refereeCredits: reward.refereeCredits,
        maturesAt,
        updatedAt: now,
      })
      .where(eq(referrals.id, referral.id));
    return { status: "PENDING_MATURATION" as const, maturesAt };
  }

  await tx
    .update(referrals)
    .set({
      qualifyingIntentId: input.checkoutIntentId,
      providerPaymentId: input.providerPaymentId ?? null,
      updatedAt: now,
    })
    .where(eq(referrals.id, referral.id));

  await releaseReferralRewardTx(
    tx,
    referral,
    reward.referrerCredits,
    reward.refereeCredits,
    input.paymentMode,
    now,
  );
  return { status: "REWARDED" as const, ...reward };
}

async function revokeSingleReferralGrant(
  tx: Transaction,
  ownerId: string,
  grantId: string | null,
  referralId: string,
  tag: "referrer" | "referee",
  paymentMode: "mock" | "test" | "live",
  providerPaymentId: string,
  now: Date,
) {
  if (!grantId) return;
  await tx
    .update(creditGrants)
    .set({ revokedAt: now })
    .where(and(eq(creditGrants.id, grantId), isNull(creditGrants.revokedAt)));
  const { grants } = await expireAndReadCredit(tx, ownerId, now);
  const balance = grants.find((item) => item.id === grantId);
  if (balance && balance.available > 0) {
    await tx
      .insert(creditLedger)
      .values({
        ownerUserId: ownerId,
        grantId,
        eventKey: `referral-clawback:${referralId}:${tag}`,
        type: "ADJUSTMENT",
        availableDelta: -balance.available,
        reservedDelta: 0,
      })
      .onConflictDoNothing();
  }
  const [{ committed }] = await tx
    .select({
      committed: sql<number>`coalesce(sum(-${creditLedger.reservedDelta}), 0)`.mapWith(Number),
    })
    .from(creditLedger)
    .where(and(eq(creditLedger.grantId, grantId), eq(creditLedger.type, "COMMIT")));
  const spentOrReserved = committed + (balance?.reserved ?? 0);
  if (spentOrReserved > 0) {
    await tx
      .insert(billingReviews)
      .values({
        ownerUserId: ownerId,
        intentId: null,
        providerPaymentId: `ref-clawback:${providerPaymentId}:${tag}`.slice(0, 80),
        paymentMode,
        reasonCode: "REFUND_SPENT_CREDITS",
      })
      .onConflictDoNothing();
  }
}

export async function clawbackReferralOnRefund(
  tx: Transaction,
  input: {
    checkoutIntentId?: string | null;
    providerPaymentId?: string | null;
    paymentMode: "mock" | "test" | "live";
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const [referral] = await tx
    .select()
    .from(referrals)
    .where(
      input.checkoutIntentId
        ? eq(referrals.qualifyingIntentId, input.checkoutIntentId)
        : and(
            eq(referrals.providerPaymentId, input.providerPaymentId ?? ""),
            eq(referrals.paymentMode, input.paymentMode),
          ),
    )
    .for("update");
  if (!referral) return false;
  if (referral.status === "CLAWED_BACK" || referral.status === "REJECTED") return false;

  const refKey = input.providerPaymentId ?? input.checkoutIntentId ?? referral.id;
  if (referral.status === "REWARDED") {
    const pair = [referral.referrerUserId, referral.refereeUserId].sort();
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`referral-pair:${pair[0]}:${pair[1]}`}))`);
    const revocations = [
      { userId: referral.referrerUserId, grantId: referral.referrerGrantId, role: "referrer" as const },
      { userId: referral.refereeUserId, grantId: referral.refereeGrantId, role: "referee" as const },
    ].sort((a, b) => a.userId.localeCompare(b.userId));
    for (const item of revocations) {
      await revokeSingleReferralGrant(
        tx, item.userId, item.grantId, referral.id, item.role, input.paymentMode, refKey, now,
      );
    }
  }
  await tx
    .update(referrals)
    .set({
      status: "CLAWED_BACK",
      clawedBackAt: now,
      updatedAt: now,
    })
    .where(eq(referrals.id, referral.id));
  return true;
}

export async function processMaturedReferrals(db: Database, now = new Date()): Promise<number> {
  const due = await db
    .select({ id: referrals.id })
    .from(referrals)
    .where(and(eq(referrals.status, "PENDING_MATURATION"), lte(referrals.maturesAt, now)))
    .limit(50);

  let released = 0;
  for (const item of due) {
    const ok = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(referrals).where(eq(referrals.id, item.id)).for("update");
      if (!row || row.status !== "PENDING_MATURATION" || !row.maturesAt || row.maturesAt > now) return false;
      const [referrerBan, refereeBan, [referrerRow], [refereeRow]] = await Promise.all([
        findActiveAccountBan(tx, row.referrerUserId, now),
        findActiveAccountBan(tx, row.refereeUserId, now),
        tx.select({ deletedAt: user.deletedAt }).from(user).where(eq(user.id, row.referrerUserId)).limit(1),
        tx.select({ deletedAt: user.deletedAt }).from(user).where(eq(user.id, row.refereeUserId)).limit(1),
      ]);
      if (referrerBan || refereeBan || !referrerRow || referrerRow.deletedAt || !refereeRow || refereeRow.deletedAt) {
        await tx
          .update(referrals)
          .set({
            status: "HOLD_REVIEW",
            holdReason: referrerBan
              ? "REFERRER_BANNED"
              : refereeBan
                ? "REFEREE_BANNED"
                : "ACCOUNT_DELETED",
            updatedAt: now,
          })
          .where(eq(referrals.id, row.id));
        return false;
      }
      const mode = row.paymentMode === "test" || row.paymentMode === "live" ? row.paymentMode : "mock";
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`referral-referrer:${row.referrerUserId}`}))`);
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      const [[referrerReview], [monthlyStats]] = await Promise.all([
        tx
          .select({ id: billingReviews.id })
          .from(billingReviews)
          .where(and(eq(billingReviews.ownerUserId, row.referrerUserId), isNull(billingReviews.resolvedAt)))
          .limit(1),
        tx
          .select({
            rewardedCount: count(),
            creditsTotal: sql<number>`coalesce(sum(${referrals.referrerCredits}), 0)`.mapWith(Number),
          })
          .from(referrals)
          .where(and(
            eq(referrals.referrerUserId, row.referrerUserId),
            eq(referrals.paymentMode, mode),
            eq(referrals.status, "REWARDED"),
            gte(referrals.rewardedAt, monthStart),
          )),
      ]);
      const overMonthlyCap =
        Number(monthlyStats?.rewardedCount ?? 0) >= MAX_MONTHLY_REWARDED_REFERRALS
        || Number(monthlyStats?.creditsTotal ?? 0) + row.referrerCredits > MAX_MONTHLY_REFERRAL_CREDITS;
      if (referrerReview || overMonthlyCap) {
        await tx
          .update(referrals)
          .set({
            status: "HOLD_REVIEW",
            holdReason: referrerReview ? "REFERRER_BILLING_REVIEW" : "MONTHLY_CAP_REACHED",
            updatedAt: now,
          })
          .where(eq(referrals.id, row.id));
        return false;
      }

      await releaseReferralRewardTx(tx, row, row.referrerCredits, row.refereeCredits, mode, now);
      return true;
    });
    if (ok) released += 1;
  }
  return released;
}

export async function readReferralDashboard(
  db: Database,
  userId: string,
  nameHint?: string | null,
  options: { page?: number; limit?: number } = {},
) {
  const mode = currentPaymentMode();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const code = await ensureUserReferralCode(db, userId, nameHint);
  const [codeRow, milestoneRows, myAttribution, accountRow, paidCountRow, statsRow] = await Promise.all([
    db.select().from(referralCodes).where(eq(referralCodes.userId, userId)).limit(1),
    db
      .select()
      .from(referralMilestones)
      .where(and(eq(referralMilestones.referrerUserId, userId), eq(referralMilestones.paymentMode, mode))),
    db
      .select({ codeUsed: referrals.codeUsed, status: referrals.status, refereeCredits: referrals.refereeCredits })
      .from(referrals)
      .where(eq(referrals.refereeUserId, userId))
      .limit(1),
    db.select({ createdAt: user.createdAt }).from(user).where(eq(user.id, userId)).limit(1),
    db
      .select({ paidCount: count() })
      .from(checkoutIntents)
      .where(and(
        eq(checkoutIntents.ownerUserId, userId),
        eq(checkoutIntents.paymentMode, mode),
        inArray(checkoutIntents.status, ["PAID", "REFUNDED"]),
      )),
    db.select({
      total: count(),
      rewarded: sql<number>`count(*) filter (where ${referrals.status} = 'REWARDED')`.mapWith(Number),
      pending: sql<number>`count(*) filter (where ${referrals.status} in ('ATTRIBUTED', 'PENDING_MATURATION', 'HOLD_REVIEW'))`.mapWith(Number),
      credits: sql<number>`coalesce(sum(${referrals.referrerCredits}) filter (where ${referrals.status} = 'REWARDED'), 0)`.mapWith(Number),
    }).from(referrals).where(and(eq(referrals.referrerUserId, userId), eq(referrals.paymentMode, mode))),
  ]);

  const totalInvited = statsRow[0]?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalInvited / limit));
  const currentPage = Math.min(Math.max(1, options.page ?? 1), totalPages);
  const invitedRows = await db
    .select({
      id: referrals.id,
      status: referrals.status,
      referrerCredits: referrals.referrerCredits,
      createdAt: referrals.createdAt,
      rewardedAt: referrals.rewardedAt,
      refereeEmail: user.email,
      refereeName: user.name,
    })
    .from(referrals)
    .innerJoin(user, eq(user.id, referrals.refereeUserId))
    .where(and(eq(referrals.referrerUserId, userId), eq(referrals.paymentMode, mode)))
    .orderBy(desc(referrals.createdAt), desc(referrals.id))
    .limit(limit)
    .offset((currentPage - 1) * limit);

  const rewardedCount = statsRow[0]?.rewarded ?? 0;
  const pendingCount = statsRow[0]?.pending ?? 0;
  const referralCreditsEarned = statsRow[0]?.credits ?? 0;
  const milestoneCreditsEarned = milestoneRows.reduce((sum, row) => sum + row.bonusCredits, 0);

  const nextMilestone = referralMilestonesCatalog.find((tier) => rewardedCount < tier.threshold) ?? null;
  const createdAt = accountRow[0]?.createdAt ?? new Date(0);
  const canClaimPostSignup =
    myAttribution.length === 0
    && Number(paidCountRow[0]?.paidCount ?? 0) === 0
    && Date.now() - createdAt.getTime() <= POST_SIGNUP_CLAIM_WINDOW_MS;

  return {
    code,
    canCustomizeCode: !codeRow[0]?.customEditedAt,
    stats: {
      totalInvited: statsRow[0]?.total ?? 0,
      paidConversions: rewardedCount,
      pendingCount,
      totalCreditsEarned: referralCreditsEarned + milestoneCreditsEarned,
      milestoneCreditsEarned,
    },
    milestones: referralMilestonesCatalog.map((tier) => ({
      ...tier,
      unlocked: milestoneRows.some((row) => row.tierThreshold === tier.threshold),
    })),
    nextMilestone,
    myAttribution: myAttribution[0] ?? null,
    canClaimPostSignup,
    invitations: invitedRows.map((row) => ({
      id: row.id,
      refereeLabel: maskEmailForPrivacy(row.refereeEmail),
      status: row.status,
      credits: row.referrerCredits,
      createdAt: row.createdAt.toISOString(),
      rewardedAt: row.rewardedAt?.toISOString() ?? null,
    })),
    invitationsPagination: {
      page: currentPage,
      pageSize: limit,
      total: totalInvited,
      totalPages,
    },
  };
}

export async function listAdminFlaggedReferrals(
  db: Database,
  options: { status?: "flagged" | "all" | ReferralStatus; limit?: number } = {},
) {
  const referrerUser = alias(user, "referrer_user");
  const refereeUser = alias(user, "referee_user");
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  const statusFilter = options.status ?? "flagged";
  const whereClause =
    statusFilter === "all"
      ? undefined
      : statusFilter === "flagged"
        ? inArray(referrals.status, ["HOLD_REVIEW", "PENDING_MATURATION"])
        : eq(referrals.status, statusFilter);

  return db
    .select({
      id: referrals.id,
      status: referrals.status,
      holdReason: referrals.holdReason,
      codeUsed: referrals.codeUsed,
      paymentMode: referrals.paymentMode,
      referrerCredits: referrals.referrerCredits,
      refereeCredits: referrals.refereeCredits,
      referrerUserId: referrals.referrerUserId,
      referrerEmail: referrerUser.email,
      referrerName: referrerUser.name,
      refereeUserId: referrals.refereeUserId,
      refereeEmail: refereeUser.email,
      refereeName: refereeUser.name,
      qualifyingIntentId: referrals.qualifyingIntentId,
      maturesAt: referrals.maturesAt,
      rewardedAt: referrals.rewardedAt,
      createdAt: referrals.createdAt,
    })
    .from(referrals)
    .leftJoin(referrerUser, eq(referrerUser.id, referrals.referrerUserId))
    .leftJoin(refereeUser, eq(refereeUser.id, referrals.refereeUserId))
    .where(whereClause)
    .orderBy(desc(referrals.createdAt))
    .limit(limit);
}

export async function listAccountReferrals(db: Database, userId: string) {
  const referrerUser = alias(user, "referrer_user");
  const refereeUser = alias(user, "referee_user");
  const rows = await db
    .select({
      id: referrals.id,
      status: referrals.status,
      holdReason: referrals.holdReason,
      codeUsed: referrals.codeUsed,
      referrerUserId: referrals.referrerUserId,
      referrerEmail: referrerUser.email,
      refereeUserId: referrals.refereeUserId,
      refereeEmail: refereeUser.email,
      referrerCredits: referrals.referrerCredits,
      refereeCredits: referrals.refereeCredits,
      createdAt: referrals.createdAt,
    })
    .from(referrals)
    .leftJoin(referrerUser, eq(referrerUser.id, referrals.referrerUserId))
    .leftJoin(refereeUser, eq(refereeUser.id, referrals.refereeUserId))
    .where(or(eq(referrals.referrerUserId, userId), eq(referrals.refereeUserId, userId)))
    .orderBy(desc(referrals.createdAt))
    .limit(25);

  return rows.map((row) => ({
    id: row.id,
    role: row.referrerUserId === userId ? ("referrer" as const) : ("referee" as const),
    counterpartyId: row.referrerUserId === userId ? row.refereeUserId : row.referrerUserId,
    counterpartyEmail: row.referrerUserId === userId ? row.refereeEmail : row.referrerEmail,
    status: row.status,
    holdReason: row.holdReason,
    codeUsed: row.codeUsed,
    credits: row.referrerUserId === userId ? row.referrerCredits : row.refereeCredits,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function resolveAdminReferral(
  db: Database,
  adminId: string,
  referralId: string,
  action: "approve" | "reject",
  note: string,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(referrals).where(eq(referrals.id, referralId)).for("update");
    if (!row) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (row.status !== "HOLD_REVIEW" && row.status !== "PENDING_MATURATION") {
      throw new ApiError(409, "INVALID_REFERRAL_STATE", "errors.conflict");
    }
    const mode = row.paymentMode === "test" || row.paymentMode === "live" ? row.paymentMode : "mock";
    if (action === "approve") {
      if (!row.qualifyingIntentId || row.referrerCredits <= 0) {
        await tx
          .update(referrals)
          .set({ status: "ATTRIBUTED", holdReason: null, updatedAt: now })
          .where(eq(referrals.id, row.id));
      } else {
        await releaseReferralRewardTx(tx, row, row.referrerCredits, row.refereeCredits, mode, now);
      }
    } else {
      await tx
        .update(referrals)
        .set({ status: "REJECTED", holdReason: note.slice(0, 120), updatedAt: now })
        .where(eq(referrals.id, row.id));
    }
    await tx.insert(auditLogs).values({
      actorUserId: adminId,
      action: action === "approve" ? "referral.approved" : "referral.rejected",
      entityType: "referral",
      entityId: row.id,
      details: { action, note: note.slice(0, 200), referrerCredits: row.referrerCredits, refereeCredits: row.refereeCredits },
    });
    return { id: row.id, action };
  });
}
