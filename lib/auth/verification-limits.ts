import "server-only";
import { createHmac } from "node:crypto";
import { and, eq, inArray, like, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { verification } from "@/db/schema";
import { getAuthConfig } from "@/lib/config";

const prefix = "kisalora-email-otp:";
const cooldown = 120_000;
const lifetime = 600_000;
const hour = 3_600_000;
const timestamps = z.array(z.number().int());

function identifier(kind: "account" | "ip", value: string) {
  const digest = createHmac("sha256", getAuthConfig().secret).update(kind).update(":").update(value).digest("hex");
  return `${prefix}${kind}:${digest}`;
}

function recent(value: string | undefined, now: number) {
  return value ? timestamps.parse(JSON.parse(value)).filter((time) => time + hour > now) : [];
}

function retryAt(account: number[], ip: number[]) {
  const last = account.at(-1);
  return Math.max(last === undefined ? 0 : last + cooldown,
    account.length >= 5 ? account[0] + hour : 0,
    ip.length >= 20 ? ip[0] + hour : 0);
}

export async function resendAvailableAt(userId: string, ip: string) {
  const accountKey = identifier("account", userId);
  const ipKey = identifier("ip", ip);
  const rows = await getDatabase().select({ identifier: verification.identifier, value: verification.value })
    .from(verification).where(inArray(verification.identifier, [accountKey, ipKey]));
  const now = Date.now();
  return retryAt(recent(rows.find((row) => row.identifier === accountKey)?.value, now),
    recent(rows.find((row) => row.identifier === ipKey)?.value, now));
}

export function reserveVerificationMail(userId: string, ip: string, automatic: boolean) {
  const accountKey = identifier("account", userId);
  const ipKey = identifier("ip", ip);
  return getDatabase().transaction(async (tx) => {
    for (const key of [accountKey, ipKey]) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 403219))`);
    }
    const now = Date.now();
    await tx.delete(verification).where(and(like(verification.identifier, `${prefix}%`), lt(verification.expiresAt, new Date(now))));
    const rows = await tx.select({ id: verification.id, identifier: verification.identifier, value: verification.value })
      .from(verification).where(inArray(verification.identifier, [accountKey, ipKey]));
    const account = rows.find((row) => row.identifier === accountKey);
    const address = rows.find((row) => row.identifier === ipKey);
    const accountHistory = recent(account?.value, now);
    const ipHistory = recent(address?.value, now);
    const availableAt = retryAt(accountHistory, ipHistory);
    const recentAutomaticCode = automatic && (accountHistory.at(-1) ?? 0) + lifetime > now;
    if (availableAt > now || recentAutomaticCode) return { send: false, availableAt };

    for (const { entry, key, history } of [
      { entry: account, key: accountKey, history: accountHistory },
      { entry: address, key: ipKey, history: ipHistory },
    ]) {
      const value = JSON.stringify([...history, now]);
      const expiresAt = new Date(now + hour);
      if (entry) {
        await tx.update(verification).set({ value, expiresAt, updatedAt: new Date(now) }).where(eq(verification.id, entry.id));
      } else {
        await tx.insert(verification).values({ identifier: key, value, expiresAt });
      }
    }
    return { send: true, reservedAt: now, availableAt: retryAt([...accountHistory, now], [...ipHistory, now]) };
  });
}

export async function releaseVerificationMailCooldown(userId: string, reservedAt: number) {
  const accountKey = identifier("account", userId);
  await getDatabase().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${accountKey}, 403219))`);
    const [account] = await tx
      .select({ id: verification.id, value: verification.value })
      .from(verification)
      .where(eq(verification.identifier, accountKey))
      .limit(1);
    if (!account) return;
    const now = Date.now();
    const filtered = recent(account.value, now).filter((ts) => ts !== reservedAt);
    if (filtered.length === 0) {
      await tx.delete(verification).where(eq(verification.id, account.id));
    } else {
      await tx
        .update(verification)
        .set({ value: JSON.stringify(filtered), expiresAt: new Date(now + hour), updatedAt: new Date(now) })
        .where(eq(verification.id, account.id));
    }
  });
}
