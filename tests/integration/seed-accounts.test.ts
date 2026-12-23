import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { account, auditLogs, session, universes, user, verification } from "@/db/schema";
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
    )).where(inArray(user.email, ["kykyrizky57@gmail.com", "alfiangadingsaputra@gmail.com"]));

    expect(seeded.map(({ email, emailVerified, role, mustChangePassword }) => ({
      email, emailVerified, role, mustChangePassword,
    }))).toEqual(expect.arrayContaining([
      { email: "kykyrizky57@gmail.com", emailVerified: true, role: "user", mustChangePassword: true },
      { email: "alfiangadingsaputra@gmail.com", emailVerified: true, role: "admin", mustChangePassword: true },
    ]));
    for (const entry of seeded) {
      if (!entry.password) throw new Error("Expected a seeded password hash.");
      await expect(verifyPassword({ hash: entry.password, password: "password" })).resolves.toBe(true);
    }

    const admin = seeded.find(({ email }) => email === "alfiangadingsaputra@gmail.com");
    if (!admin) throw new Error("Expected the seeded admin account.");
    const [bootstrap] = await setup.db.select({ id: auditLogs.id }).from(auditLogs)
      .where(and(eq(auditLogs.action, "ADMIN_BOOTSTRAP"), eq(auditLogs.entityId, admin.id)));
    expect(bootstrap).toBeDefined();

    const rotatedHash = await hashPassword("rotated-user-password");
    const regularUser = seeded.find(({ email }) => email === "kykyrizky57@gmail.com");
    if (!regularUser) throw new Error("Expected the seeded user account.");
    await setup.db.update(account).set({ password: rotatedHash }).where(eq(account.userId, regularUser.id));
    await setup.db.update(user).set({ mustChangePassword: false }).where(eq(user.id, regularUser.id));

    await seedAccounts(setup.db, { user: "password", admin: "password" });
    const [preserved] = await setup.db.select({
      password: account.password,
      mustChangePassword: user.mustChangePassword,
    }).from(user).innerJoin(account, and(
      eq(account.userId, user.id), eq(account.providerId, "credential"),
    )).where(eq(user.email, "kykyrizky57@gmail.com"));
    expect(preserved).toEqual({ password: rotatedHash, mustChangePassword: false });
  });

  it("uses local defaults and reads distinct protected files in production", async () => {
    await expect(getSeedAccountPasswords({ KISALORA_ENV: "development" })).resolves.toEqual({ user: "password", admin: "password" });
    await expect(getSeedAccountPasswords({ KISALORA_ENV: "test" })).resolves.toEqual({ user: "password", admin: "password" });
    await expect(getSeedAccountPasswords({ KISALORA_ENV: "test", NODE_ENV: "production" })).rejects.toThrow();
    const production = { KISALORA_ENV: "production", NODE_ENV: "production" };
    await expect(getSeedAccountPasswords(production, async () => "identical-seed-password")).rejects.toThrow();
    await expect(getSeedAccountPasswords(production, async (name) => name + "-test-value\n")).resolves.toEqual({
      user: "seed-creator-password-test-value",
      admin: "seed-admin-password-test-value",
    });
  });

  it("preserves legacy IDs and revokes credentials tied to the previous email", async () => {
    const legacy = await startTestDatabase();
    try {
      const password = "legacy-test-password";
      const [creator, admin] = await legacy.db.insert(user).values([
        { name: "Creator", email: "gading@gmail.com" },
        { name: "Admin", email: "admin@gmail.com", role: "admin" },
      ]).returning({ id: user.id });
      const hash = await hashPassword(password);
      await legacy.db.insert(account).values([
        { accountId: creator.id, userId: creator.id, providerId: "credential", password: hash },
        { accountId: admin.id, userId: admin.id, providerId: "credential", password: hash },
        { accountId: "legacy-oauth", userId: admin.id, providerId: "google" },
      ]);
      const expiresAt = new Date(Date.now() + 60_000);
      await legacy.db.insert(session).values({ userId: admin.id, token: "legacy-test-session", expiresAt });
      await legacy.db.insert(verification).values({ identifier: "reset-password:legacy-test", value: admin.id, expiresAt });

      await expect(seedAccounts(legacy.db, { user: password, admin: "incorrect-password" }, { replaceLegacy: true })).rejects.toThrow();
      await expect(legacy.db.select().from(user).where(eq(user.email, "gading@gmail.com"))).resolves.toHaveLength(1);

      await seedAccounts(legacy.db, { user: password, admin: password }, { replaceLegacy: true });
      const migrated = await legacy.db.select().from(user).where(inArray(user.id, [creator.id, admin.id]));
      expect(migrated).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: creator.id, email: "kykyrizky57@gmail.com", emailVerified: true, mustChangePassword: true }),
        expect.objectContaining({ id: admin.id, email: "alfiangadingsaputra@gmail.com", role: "admin", emailVerified: true, mustChangePassword: true }),
      ]));
      await expect(legacy.db.select().from(session)).resolves.toEqual([]);
      await expect(legacy.db.select().from(verification)).resolves.toEqual([]);
      await expect(legacy.db.select().from(account).where(eq(account.providerId, "google"))).resolves.toEqual([]);
    } finally {
      await legacy.close();
    }
  });
});
