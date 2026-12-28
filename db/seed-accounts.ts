import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import type { Database } from "./connect";
import { account, auditLogs, user } from "./schema";
import { pickRandomDefaultAvatar } from "@/modules/asset/avatar";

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
  { email: "kykyrizky57@gmail.com", name: "Gading", role: "user" as const },
  { email: "alfiangadingsaputra@gmail.com", name: "Admin", role: "admin" as const },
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
): Promise<SeededAccount[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(382414036)`);
    const seeded: SeededAccount[] = [];
    for (const seed of seeds) {
      const [existing] = await tx.select({
        id: user.id,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        locale: user.locale,
        image: user.image,
      }).from(user).where(eq(user.email, seed.email)).for("update");
      if (existing) {
        const [marker] = await tx.select({ id: auditLogs.id }).from(auditLogs)
          .where(and(eq(auditLogs.entityId, existing.id), eq(auditLogs.action, "SEED_ACCOUNT"))).limit(1);
        if (!marker || existing.role !== seed.role || !existing.emailVerified) {
          throw new Error("An existing account conflicts with the seed identity. Review the accounts before retrying.");
        }
        if (!existing.image) {
          await tx.update(user)
            .set({ image: pickRandomDefaultAvatar(seed.role), updatedAt: new Date() })
            .where(eq(user.id, existing.id));
        }
        seeded.push({ id: existing.id, email: existing.email, role: existing.role, locale: existing.locale });
        continue;
      }

      const [created] = await tx.insert(user).values({
        name: seed.name,
        email: seed.email,
        emailVerified: true,
        role: seed.role,
        image: pickRandomDefaultAvatar(seed.role),
        mustChangePassword: true,
      }).returning({ id: user.id, locale: user.locale });

      await tx.insert(account).values({
        accountId: created.id,
        providerId: "credential",
        userId: created.id,
        password: await hashPassword(passwords[seed.role]),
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
