import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { account, auditLogs, universes, user } from "@/db/schema";
import { getSeedAccountPasswords, seedAccounts } from "@/db/seed-accounts";
import { seedWelcomeSampleProject } from "@/modules/universe/sample-seed";
import { startTestDatabase } from "./database";

describe("seed accounts", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });

  it("creates the requested roles and never resets a rotated password", async () => {
    const seededUsers = await seedAccounts(setup.db, { user: "password", admin: "password" });
    const creatorSeed = seededUsers.find(({ email }) => email === "kykyrizky57@gmail.com");
    if (!creatorSeed) throw new Error("Expected the seeded creator return entry.");
    const sampleId = await seedWelcomeSampleProject(setup.db, creatorSeed.id, creatorSeed.locale, {
      allowMustChangePassword: true,
    });
    expect(sampleId).toBeTruthy();
    await expect(seedWelcomeSampleProject(setup.db, creatorSeed.id, creatorSeed.locale, {
      allowMustChangePassword: true,
    })).resolves.toBeNull();
    const owned = await setup.db.select({ id: universes.id }).from(universes).where(eq(universes.ownerUserId, creatorSeed.id));
    expect(owned).toHaveLength(1);

    const seeded = await setup.db.select({
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      password: account.password,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(inArray(user.email, ["kykyrizky57@gmail.com", "kisalorastudio@gmail.com"]));

    expect(seeded.map(({ email, emailVerified, role, mustChangePassword }) => ({
      email, emailVerified, role, mustChangePassword,
    }))).toEqual(expect.arrayContaining([
      { email: "kykyrizky57@gmail.com", emailVerified: true, role: "user", mustChangePassword: true },
      { email: "kisalorastudio@gmail.com", emailVerified: true, role: "admin", mustChangePassword: true },
    ]));
    for (const entry of seeded) {
      if (!entry.password) throw new Error("Expected a seeded password hash.");
      await expect(verifyPassword({ hash: entry.password, password: "password" })).resolves.toBe(true);
    }

    const admin = seeded.find(({ email }) => email === "kisalorastudio@gmail.com");
    if (!admin) throw new Error("Expected the seeded admin account.");
    const [bootstrap] = await setup.db.select({ id: auditLogs.id }).from(auditLogs)
      .where(and(eq(auditLogs.action, "ADMIN_BOOTSTRAP"), eq(auditLogs.entityId, admin.id)));
    expect(bootstrap).toBeDefined();

    const rotatedHash = await hashPassword("rotated-user-password");
    const regularUser = seeded.find(({ email }) => email === "kykyrizky57@gmail.com");
    if (!regularUser) throw new Error("Expected the seeded user account.");
    await setup.db.update(account).set({ password: rotatedHash }).where(eq(account.userId, regularUser.id));
    await setup.db.update(user).set({ mustChangePassword: false }).where(eq(user.id, regularUser.id));

    // Simulate an unrotated seeded admin whose password was previously set to a different secret and unverified
    const oldAdminHash = await hashPassword("old-unrotated-vault-password-1234");
    await setup.db.update(account).set({ password: oldAdminHash }).where(eq(account.userId, admin.id));
    await setup.db.update(user).set({ emailVerified: false, mustChangePassword: true }).where(eq(user.id, admin.id));

    await seedAccounts(setup.db, { user: "password", admin: "password" });
    const [preserved] = await setup.db.select({
      password: account.password,
      mustChangePassword: user.mustChangePassword,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(eq(user.email, "kykyrizky57@gmail.com"));
    expect(preserved).toEqual({ password: rotatedHash, mustChangePassword: false });

    const [reconciledAdmin] = await setup.db.select({
      password: account.password,
      emailVerified: user.emailVerified,
      mustChangePassword: user.mustChangePassword,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(eq(user.email, "kisalorastudio@gmail.com"));
    expect(reconciledAdmin?.emailVerified).toBe(true);
    expect(reconciledAdmin?.mustChangePassword).toBe(true);
    if (!reconciledAdmin?.password) throw new Error("Expected reconciled admin password hash.");
    await expect(verifyPassword({ hash: reconciledAdmin.password, password: "password" })).resolves.toBe(true);
  });

  it("always uses the default initial seed password across all environments", async () => {
    await expect(getSeedAccountPasswords()).resolves.toEqual({ user: "password", admin: "password" });
  });
});
