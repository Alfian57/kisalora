import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import {
  checkoutIntents, creditAllocations, creditGrants, creditLedger, creditReservations, plans, rateLimit, session, user,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, getWelcomeDailyGrantCap } from "@/lib/config";
import { createLogger } from "@/lib/logger";

const log = createLogger("credit-ledger");

function ledgerPaymentMode(): "mock" | "test" | "live" {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

export async function lockVerifiedOwner(tx: Transaction, ownerId: string) {
  const [account] = await tx.select({ verified: user.emailVerified }).from(user)
    .where(eq(user.id, ownerId)).for("update");
  if (!account?.verified) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
}

export async function lockAccountOwner(tx: Transaction, ownerId: string) {
  const [account] = await tx.select({ id: user.id }).from(user)
    .where(eq(user.id, ownerId)).for("update");
  if (!account) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
}

export type CreditGrantSource =
  | "WELCOME"
  | "SUBSCRIPTION"
  | "TOPUP"
  | "ADJUSTMENT"
  | "REFERRAL"
  | "MARKETPLACE"
  | "BONUS_RESET";

export async function grantCredit(
  tx: Transaction, ownerId: string, source: CreditGrantSource,
  sourceEvent: string, totalCredits: number, expiresAt: Date | null = null,
  mode: "mock" | "test" | "live" = ledgerPaymentMode(),
  providerPaymentId?: string,
) {
  const [grant] = await tx.insert(creditGrants).values({
    ownerUserId: ownerId, source, sourceEvent, totalCredits, expiresAt, mode, providerPaymentId,
  }).onConflictDoNothing({ target: creditGrants.sourceEvent }).returning({ id: creditGrants.id });
  if (!grant) return null;
  await tx.insert(creditLedger).values({
    grantId: grant.id, ownerUserId: ownerId, eventKey: `grant:${grant.id}`,
    type: "GRANT", availableDelta: totalCredits, reservedDelta: 0,
  });
  return grant.id;
}

export async function readWelcomeCreditsAmount(tx: Transaction): Promise<number> {
  const [explorer] = await tx
    .select({ limits: plans.limits })
    .from(plans)
    .where(and(eq(plans.code, "explorer"), eq(plans.active, true)))
    .limit(1);
  return explorer?.limits.credits ?? 30;
}

const WELCOME_IP_WINDOW_MS = 24 * 3_600_000;
const WELCOME_IP_MAX_GRANTS = 3;

export async function welcomeCredit(
  tx: Transaction,
  ownerId: string,
  credits: number,
  options?: { clientIpHash?: string; now?: Date },
) {
  const mode = ledgerPaymentMode();
  const sourceEvent = `kisalora:${mode}:welcome:${ownerId}`;
  const [alreadyGranted] = await tx
    .select({ id: creditGrants.id })
    .from(creditGrants)
    .where(eq(creditGrants.sourceEvent, sourceEvent))
    .limit(1);
  if (alreadyGranted) return;

  const now = options?.now ?? new Date();
  const dailyCap = getWelcomeDailyGrantCap();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [{ totalToday }] = await tx
    .select({ totalToday: count() })
    .from(creditGrants)
    .where(and(
      eq(creditGrants.source, "WELCOME"),
      eq(creditGrants.mode, mode),
      gte(creditGrants.createdAt, dayStart),
    ));
  if (totalToday >= dailyCap) {
    log.warn("Global daily welcome credit cap reached; skipping welcome grant", {
      ownerId,
      mode,
      totalToday,
      dailyCap,
    });
    return;
  }

  let resolvedIpHash = options?.clientIpHash;
  if (!resolvedIpHash) {
    const [latestSession] = await tx
      .select({ ipAddress: session.ipAddress })
      .from(session)
      .where(and(eq(session.userId, ownerId), isNotNull(session.ipAddress)))
      .orderBy(desc(session.createdAt))
      .limit(1);
    const rawIp = latestSession?.ipAddress?.trim();
    if (rawIp) {
      resolvedIpHash = createHash("sha256").update(`kisalora-welcome-ip:${rawIp}`).digest("hex").slice(0, 32);
    }
  }

  if (resolvedIpHash) {
    const ipKey = `welcome-ip:${mode}:${resolvedIpHash}`;
    const [existingIp] = await tx
      .select({ count: rateLimit.count, lastRequest: rateLimit.lastRequest })
      .from(rateLimit)
      .where(eq(rateLimit.key, ipKey))
      .for("update");
    const nowMs = now.getTime();
    if (existingIp && nowMs - existingIp.lastRequest < WELCOME_IP_WINDOW_MS && existingIp.count >= WELCOME_IP_MAX_GRANTS) {
      log.warn("Hashed IP velocity cap reached; skipping welcome grant", { ownerId, mode });
      return;
    }
    const nextCount = existingIp && nowMs - existingIp.lastRequest < WELCOME_IP_WINDOW_MS
      ? existingIp.count + 1
      : 1;
    await tx
      .insert(rateLimit)
      .values({ key: ipKey, count: nextCount, lastRequest: nowMs })
      .onConflictDoUpdate({
        target: rateLimit.key,
        set: { count: nextCount, lastRequest: nowMs },
      });
  }

  await grantCredit(tx, ownerId, "WELCOME", sourceEvent, credits, null, mode);
}

export function grantBalances(tx: Transaction, ownerId: string) {
  return tx.select({
    id: creditGrants.id, source: creditGrants.source, createdAt: creditGrants.createdAt,
    expiresAt: creditGrants.expiresAt, total: creditGrants.totalCredits,
    available: sql<number>`COALESCE(SUM(${creditLedger.availableDelta}), 0)`.mapWith(Number),
    reserved: sql<number>`COALESCE(SUM(${creditLedger.reservedDelta}), 0)`.mapWith(Number),
  }).from(creditGrants).leftJoin(creditLedger, eq(creditLedger.grantId, creditGrants.id))
    .where(and(eq(creditGrants.ownerUserId, ownerId), eq(creditGrants.mode,
      ledgerPaymentMode())))
    .groupBy(creditGrants.id);
}

type GrantBalance = Awaited<ReturnType<typeof grantBalances>>[number];

export async function expireAndReadCredit(tx: Transaction, ownerId: string, now: Date) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
  const grants = await grantBalances(tx, ownerId);
  const expiredGrants = grants
    .filter((grant) => grant.expiresAt && grant.expiresAt <= now && grant.available > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const grant of expiredGrants) {
    await tx.select({ id: creditGrants.id }).from(creditGrants)
      .where(eq(creditGrants.id, grant.id)).for("update");
    const [latest] = await tx.select({
      available: sql<number>`COALESCE(SUM(${creditLedger.availableDelta}), 0)`.mapWith(Number),
    }).from(creditLedger).where(eq(creditLedger.grantId, grant.id));
    const availableToExpire = latest?.available ?? 0;
    if (availableToExpire <= 0) {
      grant.available = 0;
      continue;
    }
    const [inserted] = await tx.insert(creditLedger).values({
      ownerUserId: ownerId, grantId: grant.id, eventKey: `expire:${grant.id}`,
      type: "EXPIRE", availableDelta: -availableToExpire, reservedDelta: 0,
    }).onConflictDoNothing({ target: creditLedger.eventKey }).returning({ id: creditLedger.id });
    if (!inserted) {
      const [retried] = await tx.insert(creditLedger).values({
        ownerUserId: ownerId, grantId: grant.id,
        eventKey: `expire:${grant.id}:${availableToExpire}:${now.getTime()}`,
        type: "EXPIRE", availableDelta: -availableToExpire, reservedDelta: 0,
      }).onConflictDoNothing({ target: creditLedger.eventKey }).returning({ id: creditLedger.id });
      if (!retried) {
        await tx.insert(creditLedger).values({
          ownerUserId: ownerId, grantId: grant.id,
          eventKey: `expire:${grant.id}:${randomUUID()}`,
          type: "EXPIRE", availableDelta: -availableToExpire, reservedDelta: 0,
        });
      }
    }
    grant.available = 0;
  }
  return {
    grants,
    available: grants.reduce((total, grant) => total + grant.available, 0),
    reserved: grants.reduce((total, grant) => total + grant.reserved, 0),
  };
}

function grantOrder(a: GrantBalance, b: GrantBalance) {
  const expiryA = a.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const expiryB = b.expiresAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const isProtectedA = a.source === "TOPUP" || a.source === "MARKETPLACE";
  const isProtectedB = b.source === "TOPUP" || b.source === "MARKETPLACE";
  return expiryA - expiryB || Number(isProtectedA) - Number(isProtectedB)
    || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

export async function reserveCredits(
  tx: Transaction, ownerId: string, jobId: string, amount: number, now: Date,
  onlyPurchased = false, excludeWelcome = false,
) {
  const balances = await expireAndReadCredit(tx, ownerId, now);
  const grants = balances.grants.filter((grant) => {
    if (onlyPurchased && grant.source !== "TOPUP" && grant.source !== "MARKETPLACE") return false;
    if (excludeWelcome && grant.source === "WELCOME") return false;
    return true;
  });
  const available = grants.reduce((total, grant) => total + grant.available, 0);
  if (available < amount) throw new ApiError(403, "INSUFFICIENT_CREDITS", "errors.insufficientCredits");
  await tx.insert(creditReservations).values({ jobId, ownerUserId: ownerId, total: amount });

  let remaining = amount;
  for (const grant of grants.filter((entry) => entry.available > 0).sort(grantOrder)) {
    const allocated = Math.min(remaining, grant.available);
    await tx.insert(creditAllocations).values({ jobId, grantId: grant.id, amount: allocated });
    await tx.insert(creditLedger).values({
      jobId, grantId: grant.id, ownerUserId: ownerId, eventKey: `reserve:${jobId}:${grant.id}`,
      type: "RESERVE", availableDelta: -allocated, reservedDelta: allocated,
    });
    remaining -= allocated;
    if (!remaining) break;
  }
}

export async function settleCredits(
  tx: Transaction, ownerId: string, jobId: string, operation: "COMMIT" | "RELEASE", now: Date,
) {
  const [reservation] = await tx.update(creditReservations).set({
    state: operation === "COMMIT" ? "COMMITTED" : "RELEASED", settledAt: now,
  }).where(and(
    eq(creditReservations.jobId, jobId), eq(creditReservations.ownerUserId, ownerId),
    eq(creditReservations.state, "RESERVED"),
  )).returning({ id: creditReservations.jobId });
  if (!reservation) return false;

  const allocations = await tx.select({
    grantId: creditAllocations.grantId, amount: creditAllocations.amount, expiresAt: creditGrants.expiresAt,
    revokedAt: creditGrants.revokedAt,
    paymentStatus: checkoutIntents.status,
  }).from(creditAllocations).innerJoin(creditGrants, eq(creditGrants.id, creditAllocations.grantId))
    .leftJoin(checkoutIntents, eq(checkoutIntents.grantId, creditGrants.id))
    .where(eq(creditAllocations.jobId, jobId));
  await tx.insert(creditLedger).values(allocations.map((allocation) => ({
    jobId, grantId: allocation.grantId, ownerUserId: ownerId,
    eventKey: `${operation}:${jobId}:${allocation.grantId}`, type: operation,
    reservedDelta: -allocation.amount,
    availableDelta: operation === "RELEASE" && !allocation.revokedAt && allocation.paymentStatus !== "REFUNDED"
      && (!allocation.expiresAt || allocation.expiresAt > now)
      ? allocation.amount : 0,
  })));
  return true;
}
