import { and, eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import type { Database } from "./connect";
import { account, auditLogs, user } from "./schema";

const secretPassword = z.string().min(12).max(128);
const localSeedPassword = "password";

export function getSeedAccountPasswords(env: NodeJS.ProcessEnv = process.env) {
  const deployment = env.KISALORA_ENV?.trim()
    ?? (env.NODE_ENV === "production" ? "production" : "development");

  if (deployment === "development" || deployment === "test") {
    if (env.NODE_ENV === "production") {
      throw new Error("Production builds cannot use development seed credentials.");
    }
    return { user: localSeedPassword, admin: localSeedPassword };
  }

  const userPassword = env.KISALORA_SEED_USER_PASSWORD;
  const adminPassword = env.KISALORA_SEED_ADMIN_PASSWORD;
  const parsedUserPassword = secretPassword.safeParse(userPassword);
  const parsedAdminPassword = secretPassword.safeParse(adminPassword);
  if (!parsedUserPassword.success || !parsedAdminPassword.success) {
    throw new Error("Set separate 12-128 character seed passwords for both accounts outside development/test.");
  }
  if (parsedUserPassword.data === parsedAdminPassword.data) {
    throw new Error("Use different seed passwords for the user and admin accounts.");
  }

  return { user: parsedUserPassword.data, admin: parsedAdminPassword.data };
}

const accountsToSeed = [
  { email: "gading@gmail.com", name: "Gading", role: "user" as const },
  { email: "admin@gmail.com", name: "Admin", role: "admin" as const },
];

export async function seedAccounts(db: Database, passwords: { user: string; admin: string }) {
  for (const seed of accountsToSeed) {
    const password = passwords[seed.role];
    const passwordHash = await hashPassword(password);

    await db.transaction(async (tx) => {
      const [existing] = await tx.select({
        id: user.id,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        credentialProvider: account.providerId,
        credentialPassword: account.password,
      }).from(user).leftJoin(account, and(
        eq(account.userId, user.id), eq(account.providerId, "credential"),
      )).where(eq(user.email, seed.email)).limit(1);

      if (existing) {
        if (existing.role !== seed.role) {
          throw new Error("A seed account already has a different role; no role was changed.");
        }
        if (existing.credentialProvider !== "credential" || !existing.credentialPassword) {
          throw new Error("A seed account has no password credential; no credential was changed.");
        }

        const stillUsesSeedPassword = await verifyPassword({
          hash: existing.credentialPassword,
          password,
        });
        if (existing.mustChangePassword !== stillUsesSeedPassword) {
          await tx.update(user).set({
            mustChangePassword: stillUsesSeedPassword,
            updatedAt: new Date(),
          }).where(eq(user.id, existing.id));
        }
        return;
      }

      const [created] = await tx.insert(user).values({
        name: seed.name,
        email: seed.email,
        emailVerified: false,
        role: seed.role,
        mustChangePassword: true,
      }).returning({ id: user.id });

      await tx.insert(account).values({
        accountId: created.id,
        providerId: "credential",
        userId: created.id,
        password: passwordHash,
      });

      if (seed.role === "admin") {
        await tx.insert(auditLogs).values({ action: "ADMIN_BOOTSTRAP", entityId: created.id });
      }
    });
  }
}
