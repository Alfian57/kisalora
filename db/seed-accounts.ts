import { and, eq, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import type { Database } from "./connect";
import { account, auditLogs, user } from "./schema";
import { pickRandomDefaultAvatar } from "@/modules/asset/avatar";

const defaultSeedPassword = "password";

export async function getSeedAccountPasswords() {
  return { user: defaultSeedPassword, admin: defaultSeedPassword };
}

const seeds = [
  { email: "kykyrizky57@gmail.com", name: "Gading", role: "user" as const },
  { email: "kisalorastudio@gmail.com", name: "Admin", role: "admin" as const },
];

export type SeededAccount = {
  id: string;
  email: string;
  role: "user" | "admin";
  locale: string;
};

export async function seedAccounts(
  db: Database,
  passwords: { user: string; admin: string } = {
    user: defaultSeedPassword,
    admin: defaultSeedPassword,
  },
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
        mustChangePassword: user.mustChangePassword,
        locale: user.locale,
        image: user.image,
      }).from(user).where(eq(user.email, seed.email)).for("update");
      if (existing) {
        const [marker] = await tx.select({ id: auditLogs.id }).from(auditLogs)
          .where(and(eq(auditLogs.entityId, existing.id), eq(auditLogs.action, "SEED_ACCOUNT"))).limit(1);
        if (!marker || existing.role !== seed.role) {
          throw new Error("An existing account conflicts with the seed identity. Review the accounts before retrying.");
        }
        const now = new Date();
        const updates: Partial<typeof user.$inferInsert> = {};
        if (!existing.emailVerified) {
          updates.emailVerified = true;
        }
        if (!existing.image) {
          updates.image = pickRandomDefaultAvatar(seed.role);
        }
        if (Object.keys(updates).length > 0) {
          await tx.update(user)
            .set({ ...updates, updatedAt: now })
            .where(eq(user.id, existing.id));
        }
        if (existing.mustChangePassword) {
          const hashedPassword = await hashPassword(passwords[seed.role]);
          const updatedAccounts = await tx.update(account)
            .set({ password: hashedPassword, updatedAt: now })
            .where(and(eq(account.userId, existing.id), eq(account.providerId, "credential")))
            .returning({ id: account.id });
          if (updatedAccounts.length === 0) {
            await tx.insert(account).values({
              accountId: existing.id,
              providerId: "credential",
              userId: existing.id,
              password: hashedPassword,
            });
          }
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
