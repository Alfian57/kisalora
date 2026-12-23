import { readFile } from "node:fs/promises";
import { and, eq, inArray, like, ne, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import type { Database } from "./connect";
import { account, auditLogs, session, user, verification } from "./schema";

const secretPassword = z.string().min(12).max(128);
const localSeedPassword = "password";

export async function getSeedAccountPasswords(
  env: { KISALORA_ENV?: string; NODE_ENV?: string } = process.env,
  readSecret = (name: string) => readFile("/run/secrets/" + name, "utf8"),
) {
  const deployment = env.KISALORA_ENV?.trim()
    ?? (env.NODE_ENV === "production" ? "production" : "development");
  if (deployment === "development" || deployment === "test") {
    if (env.NODE_ENV === "production") {
      throw new Error("Production builds cannot use development seed credentials.");
    }
    return { user: localSeedPassword, admin: localSeedPassword };
  }

  const [creator, administrator] = await Promise.all([
    readSecret("seed-creator-password"),
    readSecret("seed-admin-password"),
  ]).catch(() => { throw new Error("Mount the creator and admin password files as seed service secrets."); });
  const userPassword = secretPassword.safeParse(creator.trim());
  const adminPassword = secretPassword.safeParse(administrator.trim());
  if (!userPassword.success || !adminPassword.success || userPassword.data === adminPassword.data) {
    throw new Error("Seed password files must contain distinct 12–128 character passwords.");
  }
  return { user: userPassword.data, admin: adminPassword.data };
}

const seeds = [
  { email: "kykyrizky57@gmail.com", previous: "gading@gmail.com", name: "Gading", role: "user" as const },
  { email: "alfiangadingsaputra@gmail.com", previous: "admin@gmail.com", name: "Admin", role: "admin" as const },
];

export type SeededAccount = {
  id: string;
  email: string;
  role: "user" | "admin";
  locale: string;
};

export async function seedAccounts(
  db: Database,
  passwords: { user: string; admin: string },
  { replaceLegacy = false } = {},
): Promise<SeededAccount[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(382414036)`);
    const seeded: SeededAccount[] = [];
    for (const seed of seeds) {
      const rows = await tx.select({
        id: user.id,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        locale: user.locale,
      })
        .from(user).where(inArray(user.email, [seed.email, seed.previous])).orderBy(user.id).for("update");
      const existing = rows.find((entry) => entry.email === seed.email);
      const legacy = rows.find((entry) => entry.email === seed.previous);
      if (existing) {
        const [marker] = await tx.select({ id: auditLogs.id }).from(auditLogs)
          .where(and(eq(auditLogs.entityId, existing.id), eq(auditLogs.action, "SEED_ACCOUNT"))).limit(1);
        if (!marker || existing.role !== seed.role || !existing.emailVerified || legacy) {
          throw new Error("An existing account conflicts with the seed identity. Review the accounts before retrying.");
        }
        seeded.push({ id: existing.id, email: existing.email, role: existing.role, locale: existing.locale });
        continue;
      }

      const password = passwords[seed.role];
      if (legacy) {
        if (!replaceLegacy || legacy.role !== seed.role) {
          throw new Error("A legacy seed address exists. Use the documented replacement operation.");
        }
        const [credential] = await tx.select({ password: account.password }).from(account)
          .where(and(eq(account.userId, legacy.id), eq(account.providerId, "credential"))).for("update");
        if (!credential?.password || !await verifyPassword({ hash: credential.password, password })) {
          throw new Error("The seed password did not confirm the legacy account. No seed identity was changed.");
        }

        await tx.update(user).set({
          email: seed.email, emailVerified: true, mustChangePassword: true, updatedAt: new Date(),
        }).where(eq(user.id, legacy.id));
        await tx.delete(session).where(eq(session.userId, legacy.id));
        await tx.delete(account).where(and(eq(account.userId, legacy.id), ne(account.providerId, "credential")));
        await tx.delete(verification).where(and(eq(verification.value, legacy.id), like(verification.identifier, "reset-password:%")));
        await tx.insert(auditLogs).values({ action: "SEED_ACCOUNT", entityId: legacy.id });
        seeded.push({ id: legacy.id, email: seed.email, role: seed.role, locale: legacy.locale });
        continue;
      }

      const [created] = await tx.insert(user).values({
        name: seed.name,
        email: seed.email,
        emailVerified: true,
        role: seed.role,
        mustChangePassword: true,
      }).returning({ id: user.id, locale: user.locale });

      await tx.insert(account).values({
        accountId: created.id,
        providerId: "credential",
        userId: created.id,
        password: await hashPassword(password),
      });
      await tx.insert(auditLogs).values({ action: "SEED_ACCOUNT", entityId: created.id });
      if (seed.role === "admin") {
        await tx.insert(auditLogs).values({ action: "ADMIN_BOOTSTRAP", entityId: created.id });
      }
      seeded.push({ id: created.id, email: seed.email, role: seed.role, locale: created.locale });
    }
    return seeded;
  });
}
