import { and, eq, gt, isNull, or, sql, type AnyColumn } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { accountBans } from "@/db/schema";
import type { ActiveBan } from "./moderation-contracts";

/**
 * Worker-safe active ban helpers (kept free of `server-only` so Node.js workers
 * and CLI scripts sharing referral/avatar/storage logic can import them directly).
 */
export function activeBanPredicate(now: Date) {
  return and(isNull(accountBans.liftedAt), or(isNull(accountBans.expiresAt), gt(accountBans.expiresAt, now)));
}

export function notActivelyBanned(userIdCol: AnyColumn, now = new Date()) {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${accountBans}
    WHERE ${accountBans.userId} = ${userIdCol}
      AND ${accountBans.liftedAt} IS NULL
      AND (${accountBans.expiresAt} IS NULL OR ${accountBans.expiresAt} > ${now})
  )`;
}

export async function findActiveAccountBan(
  db: Database | Transaction,
  userId: string,
  now = new Date(),
): Promise<ActiveBan | null> {
  const [ban] = await db
    .select({
      id: accountBans.id,
      reason: accountBans.reason,
      createdAt: accountBans.createdAt,
      expiresAt: accountBans.expiresAt,
    })
    .from(accountBans)
    .where(and(eq(accountBans.userId, userId), activeBanPredicate(now)))
    .limit(1);
  return ban
    ? {
        id: ban.id,
        reason: ban.reason,
        createdAt: ban.createdAt.toISOString(),
        expiresAt: ban.expiresAt?.toISOString() ?? null,
      }
    : null;
}
