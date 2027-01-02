import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  account as accountTable,
  accountBanAppeals,
  accountBans,
  auditLogs,
  billingReviews,
  creditGrants,
  creditLedger,
  organizationMembers,
  organizations,
  projectTemplates,
  session as sessionTable,
  storedImages,
  universes,
  user,
} from "@/db/schema";
import { deleteUserAccount, requestAccountDataExport } from "@/modules/account/privacy";
import { createBetterAuthRedisStorage } from "@/lib/auth/better-auth-storage";
import { resetRedisStateForTests, setRedisClientForTests, type RedisLike } from "@/lib/cache/redis";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { getAssetStorage, templateAssetObjectKey, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { grantCredit } from "@/modules/credit/ledger";
import { openExportJobDownload, processNextExportJob } from "@/modules/export/jobs";
import { readZipArchive } from "@/modules/export/zip-reader";
import { fixture, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("Self-Service Account Export & Account Deletion Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    await setup.close();
  });

  it("exports privacy-safe account data ZIP without passwords or session tokens", async () => {
    const { account } = await fixture(setup.db);
    const [ban] = await setup.db.insert(accountBans).values({ userId: account.id, reason: "Exported moderation reason", liftedAt: new Date() }).returning();
    await setup.db.insert(accountBanAppeals).values({ banId: ban.id, message: "Exported appeal message", status: "accepted", reviewedAt: new Date(), decisionNote: "Access restored" });
    const hashed = await hashPassword("TopSecretPass#123");
    await setup.db.insert(accountTable).values({
      accountId: account.id,
      providerId: "credential",
      userId: account.id,
      password: hashed,
    });
    await setup.db.insert(sessionTable).values({
      userId: account.id,
      token: `sess-secret-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, account.id, "WELCOME", `welcome-exp-${account.id}`, 30, null, "mock");
    });

    const job = await requestAccountDataExport(account.id, `acct-export-${randomUUID()}`);
    expect(job.kind).toBe("account_export");
    expect(await processNextExportJob(setup.db)).toBe(true);

    const download = await openExportJobDownload(setup.db, account.id, job.id);
    expect(download.status).toBe(200);
    const zipBuf = Buffer.from(await download.arrayBuffer());
    const entries = readZipArchive(zipBuf);

    expect(entries.has("profile.json")).toBe(true);
    expect(entries.has("universes.json")).toBe(true);
    expect(entries.has("credit-ledger.json")).toBe(true);
    expect(entries.has("audit-logs.json")).toBe(true);
    expect(entries.get("account-moderation.json")?.data.toString("utf8")).toContain("Exported appeal message");

    const combinedText = [...entries.values()].map((e) => e.data.toString("utf8")).join("\n");
    expect(combinedText).toContain(account.email);
    expect(combinedText).not.toContain(hashed);
    expect(combinedText).not.toContain("sess-secret-");
  });

  it("enforces re-auth, blocks open billing reviews, anonymizes PII, deletes storage, and preserves append-only ledger", async () => {
    const { account, project } = await fixture(setup.db);
    const [ban] = await setup.db.insert(accountBans).values({ userId: account.id, reason: "Personal moderation reason", liftedAt: new Date() }).returning();
    await setup.db.insert(accountBanAppeals).values({ banId: ban.id, message: "Personal appeal message", status: "closed", reviewedAt: new Date() });
    const password = "DeleteMePass#987";
    await setup.db.insert(accountTable).values({
      accountId: account.id,
      providerId: "credential",
      userId: account.id,
      password: await hashPassword(password),
    });
    await setup.db.insert(sessionTable).values({
      userId: account.id,
      token: `sess-del-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 50, b: 30 } },
    })
      .png()
      .toBuffer();
    const assetId = randomUUID();
    await setup.db.insert(storedImages).values({
      id: assetId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "private.png",
      mime: "image/png",
      bytes: png.length,
      sha256: "c".repeat(64),
      width: 16,
      height: 16,
      readyAt: new Date(),
    });
    await commitAssetBuffer(account.id, project.id, "image", assetId, png, "image/png");
    const mediaKey = userMediaObjectKey(account.id, project.id, "image", assetId);

    // Also attach an owned personal template object and an owned solo organization
    const [personalTpl] = await setup.db
      .insert(projectTemplates)
      .values({
        ownerUserId: account.id,
        scope: "personal",
        name: "Private Template",
        description: "",
        genre: "",
        projectLanguage: "en",
        category: "starter",
        published: false,
        snapshot: {
          schemaVersion: 1,
          coverAssetId: null,
          assets: [],
          characters: [],
          characterRelationships: [],
          locations: [],
          locationConnections: [],
          worldRecords: [],
          stories: [],
        },
        stats: {
          characters: 0,
          relationships: 0,
          locations: 0,
          worldRecords: 0,
          stories: 0,
          assets: 0,
          totalBytes: 0,
        },
      })
      .returning();
    const tplAssetId = randomUUID();
    const tplKey = templateAssetObjectKey(personalTpl!.id, "image", tplAssetId);
    await getAssetStorage().putBuffer(tplKey, png, "image/png");

    const [ownedOrg] = await setup.db
      .insert(organizations)
      .values({ ownerUserId: account.id, name: "Solo Org", slug: `solo-org-${randomUUID().slice(0, 8)}`, description: "" })
      .returning();
    await setup.db
      .insert(organizationMembers)
      .values({ organizationId: ownedOrg!.id, userId: account.id, role: "owner" });

    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, account.id, "WELCOME", `welcome-del-${account.id}`, 30, null, "mock");
    });

    // Wrong password rejected
    await expect(
      deleteUserAccount(account.id, { confirmationText: "DELETE MY ACCOUNT", password: "wrong-password" }),
    ).rejects.toMatchObject({ status: 401, code: "INVALID_PASSWORD" });

    // Open billing review blocks deletion
    const [review] = await setup.db
      .insert(billingReviews)
      .values({
        ownerUserId: account.id,
        providerPaymentId: `pay-${randomUUID()}`,
        paymentMode: "mock",
        reasonCode: "DISPUTE_OPENED",
      })
      .returning({ id: billingReviews.id });
    await expect(
      deleteUserAccount(account.id, { confirmationText: "DELETE MY ACCOUNT", password }),
    ).rejects.toMatchObject({ status: 409, code: "BILLING_REVIEW_OPEN" });

    // Resolve billing review -> deletion succeeds
    await setup.db
      .update(billingReviews)
      .set({ resolvedAt: new Date(), resolvedBy: account.id, resolution: "reconciled", note: "Resolved test review" })
      .where(eq(billingReviews.id, review!.id));

    const result = await deleteUserAccount(account.id, {
      confirmationText: "DELETE MY ACCOUNT",
      password,
    });
    expect(result.deleted).toBe(true);

    const [deletedUser] = await setup.db.select().from(user).where(eq(user.id, account.id));
    expect(deletedUser?.name).toBe("Deleted User");
    expect(deletedUser?.email).toContain("@deleted.kisalora.invalid");
    expect(deletedUser?.deletedAt).not.toBeNull();

    const remainingSessions = await setup.db.select().from(sessionTable).where(eq(sessionTable.userId, account.id));
    expect(remainingSessions).toHaveLength(0);
    expect(await setup.db.select().from(accountBans).where(eq(accountBans.userId, account.id))).toEqual([]);
    expect(await setup.db.select().from(accountBanAppeals).where(eq(accountBanAppeals.banId, ban.id))).toEqual([]);

    const [deletedProj] = await setup.db.select().from(universes).where(eq(universes.id, project.id));
    expect(deletedProj?.deletedAt).not.toBeNull();

    // Private media file, personal template storage, and owned solo organization deleted
    expect(await getAssetStorage().exists(mediaKey)).toBe(false);
    expect(await getAssetStorage().exists(tplKey)).toBe(false);
    const remainingOrgs = await setup.db.select().from(organizations).where(eq(organizations.id, ownedOrg!.id));
    expect(remainingOrgs).toHaveLength(0);

    // Append-only credit ledger, grants, and audit logs preserved!
    const grants = await setup.db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, account.id));
    const ledger = await setup.db.select().from(creditLedger).where(eq(creditLedger.ownerUserId, account.id));
    const audits = await setup.db.select().from(auditLogs).where(eq(auditLogs.actorUserId, account.id));
    expect(grants.length).toBeGreaterThanOrEqual(1);
    expect(ledger.length).toBeGreaterThanOrEqual(1);
    expect(audits.some((a) => a.action === "account.deleted")).toBe(true);
  });

  it("IT1-01: purges Better Auth Redis secondaryStorage sessions and writes revoked-sessions-before watermark on delete", async () => {
    const store = new Map<string, string>();
    const fakeRedis: RedisLike = {
      status: "ready",
      get: async (key) => store.get(key) ?? null,
      mget: async (...keys) => keys.map((k) => store.get(k) ?? null),
      set: async (key, value) => {
        store.set(key, String(value));
        return "OK";
      },
      del: async (...keys) => {
        let deleted = 0;
        for (const k of keys) {
          if (store.delete(k)) deleted += 1;
        }
        return deleted;
      },
      incr: async (key) => {
        const next = Number(store.get(key) ?? 0) + 1;
        store.set(key, String(next));
        return next;
      },
      hgetall: async () => ({}),
      hmget: async (...fields) => fields.map(() => null),
      hincrby: async () => 1,
      hset: async () => 1,
      eval: async () => null,
      ping: async () => "PONG",
      info: async () => "",
      pipeline: () => {
        const ops: Array<() => void> = [];
        const p = {
          incr: () => p,
          hset: () => p,
          set: () => p,
          expire: () => p,
          del: () => p,
          exec: async () => {
            for (const op of ops) op();
            return [];
          },
        };
        return p;
      },
      quit: async () => "OK",
      disconnect: () => undefined,
    };

    const { account } = await fixture(setup.db);
    const password = "RedisPurgePassword123!";
    await setup.db.insert(accountTable).values({
      accountId: account.id,
      providerId: "credential",
      userId: account.id,
      password: await hashPassword(password),
    });
    const sessionToken = `tok-redis-${randomUUID()}`;
    await setup.db.insert(sessionTable).values({
      userId: account.id,
      token: sessionToken,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    setRedisClientForTests(fakeRedis);
    try {
      const storage = createBetterAuthRedisStorage();
      await storage.set(
        sessionToken,
        JSON.stringify({
          session: { expiresAt: new Date(Date.now() + 3_600_000).toISOString(), userId: account.id },
          user: { id: account.id, email: account.email },
        }),
        3600,
      );
      await storage.set(
        `active-sessions-${account.id}`,
        JSON.stringify([{ token: sessionToken, expiresAt: Date.now() + 3_600_000 }]),
        3600,
      );

      const beforeMs = Date.now();
      await deleteUserAccount(account.id, { confirmationText: "DELETE MY ACCOUNT", password });

      expect(await storage.get(sessionToken)).toBeNull();
      expect(await storage.get(`active-sessions-${account.id}`)).toBeNull();
      const watermark = await storage.get(`revoked-sessions-before-${account.id}`);
      expect(watermark).not.toBeNull();
      expect(Number(watermark)).toBeGreaterThanOrEqual(beforeMs);
    } finally {
      resetRedisStateForTests();
    }
  });
});
