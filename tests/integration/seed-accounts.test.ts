import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { account, auditLogs, user } from "@/db/schema";
import { getSeedAccountPasswords, seedAccounts } from "@/db/seed-accounts";
import { startTestDatabase } from "./database";

describe("seed accounts", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });

  it("creates the requested roles and never resets a rotated password", async () => {
    await seedAccounts(setup.db, { user: "password", admin: "password" });

    const seeded = await setup.db.select({
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      password: account.password,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(inArray(user.email, ["gading@gmail.com", "admin@gmail.com"]));

    expect(seeded.map(({ email, emailVerified, role, mustChangePassword }) => ({
      email, emailVerified, role, mustChangePassword,
    }))).toEqual(expect.arrayContaining([
      { email: "gading@gmail.com", emailVerified: false, role: "user", mustChangePassword: true },
      { email: "admin@gmail.com", emailVerified: false, role: "admin", mustChangePassword: true },
    ]));
    for (const entry of seeded) {
      if (!entry.password) throw new Error("Expected a seeded password hash.");
      await expect(verifyPassword({ hash: entry.password, password: "password" })).resolves.toBe(true);
    }

    const admin = seeded.find(({ email }) => email === "admin@gmail.com");
    if (!admin) throw new Error("Expected the seeded admin account.");
    const [bootstrap] = await setup.db.select({ id: auditLogs.id }).from(auditLogs)
      .where(and(eq(auditLogs.action, "ADMIN_BOOTSTRAP"), eq(auditLogs.entityId, admin.id)));
    expect(bootstrap).toBeDefined();

    const rotatedHash = await hashPassword("rotated-user-password");
    const regularUser = seeded.find(({ email }) => email === "gading@gmail.com");
    if (!regularUser) throw new Error("Expected the seeded user account.");
    await setup.db.update(account).set({ password: rotatedHash }).where(eq(account.userId, regularUser.id));
    await setup.db.update(user).set({ mustChangePassword: false }).where(eq(user.id, regularUser.id));

    await seedAccounts(setup.db, { user: "password", admin: "password" });
    const [preserved] = await setup.db.select({
      password: account.password,
      mustChangePassword: user.mustChangePassword,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(eq(user.email, "gading@gmail.com"));
    expect(preserved).toEqual({ password: rotatedHash, mustChangePassword: false });
  });

  it("uses local defaults only outside staging and production", () => {
    expect(getSeedAccountPasswords({ KISALORA_ENV: "development", NODE_ENV: "development" })).toEqual({ user: "password", admin: "password" });
    expect(getSeedAccountPasswords({ KISALORA_ENV: "test", NODE_ENV: "test" })).toEqual({ user: "password", admin: "password" });
    expect(() => getSeedAccountPasswords({ KISALORA_ENV: "production", NODE_ENV: "production" })).toThrow();
    expect(() => getSeedAccountPasswords({
      KISALORA_ENV: "production",
      NODE_ENV: "production",
      KISALORA_SEED_USER_PASSWORD: "a-secure-user-seed-password",
      KISALORA_SEED_ADMIN_PASSWORD: "a-secure-user-seed-password",
    })).toThrow();
  });
});
