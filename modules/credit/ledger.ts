import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { checkoutIntents, creditAllocations, creditGrants, creditLedger, creditReservations, plans, user } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode } from "@/lib/config";

function ledgerPaymentMode(): "mock" | "test" | "live" {
  const mode = getPaymentProviderMode();
  return mode === "off" ? "mock" : mode;
}

export async function lockVerifiedOwner(tx: Transaction, ownerId: string) {
  const [account] = await tx.select({ verified: user.emailVerified }).from(user)
    .where(eq(user.id, ownerId)).for("update");
  if (!account?.verified) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
}

export type CreditGrantSource = "WELCOME" | "SUBSCRIPTION" | "TOPUP" | "ADJUSTMENT" | "REFERRAL";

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

export async function welcomeCredit(tx: Transaction, ownerId: string, credits: number) {
  const mode = ledgerPaymentMode();
  await grantCredit(tx, ownerId, "WELCOME", `kisalora:${mode}:welcome:${ownerId}`, credits, null, mode);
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
  return expiryA - expiryB || Number(a.source === "TOPUP") - Number(b.source === "TOPUP")
    || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

export async function reserveCredits(
  tx: Transaction, ownerId: string, jobId: string, amount: number, now: Date,
  onlyPurchased = false, excludeWelcome = false,
) {
  const balances = await expireAndReadCredit(tx, ownerId, now);
  const grants = balances.grants.filter((grant) => {
    if (onlyPurchased && grant.source !== "TOPUP") return false;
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
