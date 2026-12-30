import "server-only";
import { createHmac } from "node:crypto";
import { and, eq, inArray, like, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { verification } from "@/db/schema";
import { getAuthConfig } from "@/lib/config";

const prefix = "kisalora-password-reset-mail:";
const cooldown = 120_000;
const maxPerEmailPerHour = 5;
const maxPerIpPerHour = 20;
const hour = 3_600_000;
const timestamps = z.array(z.number().int());

export type PasswordResetReservation =
  | { send: true; reservedAt: number; availableAt: number }
  | { send: false; availableAt: number };

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function identifier(kind: "email" | "ip", value: string) {
  const digest = createHmac("sha256", getAuthConfig().secret).update(kind).update(":").update(value).digest("hex");
  return `${prefix}${kind}:${digest}`;
}

function recent(value: string | undefined, now: number) {
  return value ? timestamps.parse(JSON.parse(value)).filter((time) => time + hour > now) : [];
}

function retryAt(emailHistory: number[], ipHistory: number[]) {
  const last = emailHistory.at(-1);
  return Math.max(
    last === undefined ? 0 : last + cooldown,
    emailHistory.length >= maxPerEmailPerHour ? emailHistory[0] + hour : 0,
    ipHistory.length >= maxPerIpPerHour ? ipHistory[0] + hour : 0,
  );
}

export function reservePasswordResetMail(email: string, ip: string): Promise<PasswordResetReservation> {
  const emailKey = identifier("email", normalizeEmail(email));
  const ipKey = identifier("ip", ip);
  return getDatabase().transaction(async (tx) => {
    for (const key of [emailKey, ipKey].sort()) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 403223))`);
    }
    const now = Date.now();
    await tx
      .delete(verification)
      .where(and(like(verification.identifier, `${prefix}%`), lt(verification.expiresAt, new Date(now))));
    const rows = await tx
      .select({ id: verification.id, identifier: verification.identifier, value: verification.value })
      .from(verification)
      .where(inArray(verification.identifier, [emailKey, ipKey]));
    const emailRow = rows.find((row) => row.identifier === emailKey);
    const ipRow = rows.find((row) => row.identifier === ipKey);
    const emailHistory = recent(emailRow?.value, now);
    const ipHistory = recent(ipRow?.value, now);
    const availableAt = retryAt(emailHistory, ipHistory);
    if (availableAt > now) {
      return { send: false as const, availableAt };
    }

    for (const { entry, key, history } of [
      { entry: emailRow, key: emailKey, history: emailHistory },
      { entry: ipRow, key: ipKey, history: ipHistory },
    ]) {
      const value = JSON.stringify([...history, now]);
      const expiresAt = new Date(now + hour);
      if (entry) {
        await tx
          .update(verification)
          .set({ value, expiresAt, updatedAt: new Date(now) })
          .where(eq(verification.id, entry.id));
      } else {
        await tx.insert(verification).values({ identifier: key, value, expiresAt });
      }
    }
    return {
      send: true as const,
      reservedAt: now,
      availableAt: retryAt([...emailHistory, now], [...ipHistory, now]),
    };
  });
}

export async function releasePasswordResetMailCooldown(email: string, reservedAt: number) {
  const emailKey = identifier("email", normalizeEmail(email));
  await getDatabase().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${emailKey}, 403223))`);
    const [emailRow] = await tx
      .select({ id: verification.id, value: verification.value })
      .from(verification)
      .where(eq(verification.identifier, emailKey))
      .limit(1);
    if (!emailRow) return;
    const now = Date.now();
    const filtered = recent(emailRow.value, now).filter((ts) => ts !== reservedAt);
    if (filtered.length === 0) {
      await tx.delete(verification).where(eq(verification.id, emailRow.id));
    } else {
      await tx
        .update(verification)
        .set({ value: JSON.stringify(filtered), expiresAt: new Date(now + hour), updatedAt: new Date(now) })
        .where(eq(verification.id, emailRow.id));
    }
  });
}
