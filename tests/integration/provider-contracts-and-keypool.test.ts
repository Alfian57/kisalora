import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { aiProviderConfigs, providerApiKeys, user } from "@/db/schema";
import {
  buildAlibabaApiBaseUrl,
  getEffectiveProviderConfig,
  updateProviderConfig,
  validateProviderEndpointPatch,
} from "@/modules/generation/providers/config-store";
import {
  addProviderKey,
  deleteProviderKey,
  executeWithProviderKey,
  listProviderKeys,
  ProviderApiError,
  updateProviderKey,
} from "@/modules/generation/providers/key-pool";
import { testVertexConnection } from "@/modules/generation/providers/vertex-auth";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

describe("provider key-pool failover, config-store tx-bypass & connection checks (TEST-P1-6, BUG-006, BUG-011, BUG-032)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let adminId: string;
  let prevEncKey: string | undefined;

  beforeAll(async () => {
    prevEncKey = process.env.SECRETS_ENCRYPTION_KEY;
    process.env.SECRETS_ENCRYPTION_KEY = "k".repeat(48);
    setup = await startTestDatabase();
    db = setup.db;
    const [u] = await db
      .insert(user)
      .values({ name: "Provider Admin", email: "prov-admin@example.test", role: "admin", emailVerified: true })
      .returning({ id: user.id });
    adminId = u!.id;
  });

  beforeEach(async () => {
    vi.unstubAllGlobals();
    await db.delete(providerApiKeys);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    if (prevEncKey === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
    else process.env.SECRETS_ENCRYPTION_KEY = prevEncKey;
    await setup?.close();
  });

  it("supports provider key CRUD, sticky primary, failover on 429, and non-failover on MODEL_PERMISSION", async () => {
    const k1 = await addProviderKey(db, adminId, "alibaba", {
      label: "Primary Key",
      secret: "sk-alibaba-primary-key-123456",
      priority: 1,
    });
    const k2 = await addProviderKey(db, adminId, "alibaba", {
      label: "Backup Key",
      secret: "sk-alibaba-backup-key-654321",
      priority: 2,
    });
    expect(await listProviderKeys(db, "alibaba")).toHaveLength(2);

    // 429 on primary fails over transparently to backup
    const attempted: string[] = [];
    const res = await executeWithProviderKey(db, "alibaba", async ({ secret }) => {
      attempted.push(secret);
      if (secret === "sk-alibaba-primary-key-123456") {
        throw new ProviderApiError({
          provider: "alibaba",
          message: "rate limited",
          status: 429,
          code: "ALIBABA_RATE_LIMIT",
          category: "RATE_LIMIT",
          shouldFailover: true,
        });
      }
      return "ok-from-backup";
    });
    expect(res.result).toBe("ok-from-backup");
    expect(res.keyId).toBe(k2.id);
    expect(attempted).toEqual([
      "sk-alibaba-primary-key-123456",
      "sk-alibaba-backup-key-654321",
    ]);

    // Primary should now be in cooldown with failure recorded
    const [k1Row] = await db.select().from(providerApiKeys).where(eq(providerApiKeys.id, k1.id));
    expect(k1Row?.cooldownUntil).not.toBeNull();
    expect(k1Row?.lastErrorCode).toBe("ALIBABA_RATE_LIMIT");

    // Non-failover MODEL_PERMISSION error must NOT try another key
    const nonFailoverAttempts: string[] = [];
    await expect(
      executeWithProviderKey(db, "alibaba", async ({ secret }) => {
        nonFailoverAttempts.push(secret);
        throw new ProviderApiError({
          provider: "alibaba",
          message: "model not permitted",
          status: 403,
          code: "ALIBABA_MODEL_PERMISSION",
          category: "MODEL_PERMISSION",
          shouldFailover: false,
        });
      }),
    ).rejects.toMatchObject({ code: "ALIBABA_MODEL_PERMISSION" });
    expect(nonFailoverAttempts).toHaveLength(1);

    // Update & delete
    const updated = await updateProviderKey(db, adminId, "alibaba", k1.id, { enabled: false, label: "Disabled Primary" });
    expect(updated.label).toBe("Disabled Primary");
    expect(updated.enabled).toBe(false);
    await deleteProviderKey(db, adminId, "alibaba", k1.id);
    expect(await listProviderKeys(db, "alibaba")).toHaveLength(1);
  });

  it("enforces BUG-006 eu-central-1 workspace validation and BUG-011 tx bypass on getEffectiveProviderConfig", async () => {
    expect(() =>
      validateProviderEndpointPatch("alibaba", {}, { region: "eu-central-1", endpointMode: "dashscope_intl" }),
    ).toThrow();
    expect(() =>
      buildAlibabaApiBaseUrl({ region: "eu-central-1", endpointMode: "dashscope_intl" }),
    ).toThrow(ProviderApiError);

    const saved = await updateProviderConfig(db, adminId, "alibaba", {
      enabled: true,
      endpointConfig: { region: "ap-southeast-1" },
      maxJobMicroUsd: 2_500_000,
    });
    expect(saved.maxJobMicroUsd).toBe(2_500_000);

    // Reading inside a transaction must bypass cachedRead safely (BUG-011)
    const insideTx = await db.transaction((tx) => getEffectiveProviderConfig(tx, "alibaba"));
    expect(insideTx.maxJobMicroUsd).toBe(2_500_000);
    const [rawRow] = await db.select().from(aiProviderConfigs).where(eq(aiProviderConfigs.provider, "alibaba"));
    expect(rawRow?.maxJobMicroUsd).toBe(2_500_000);
  });

  it("treats HTTP 404 in testVertexConnection as failure (BUG-032)", async () => {
    await db
      .insert(aiProviderConfigs)
      .values({
        provider: "vertex",
        enabled: true,
        billingMode: "postpaid",
        region: "global",
        endpointConfig: { projectId: "kisalora-test-proj", location: "global" },
      })
      .onConflictDoUpdate({
        target: aiProviderConfigs.provider,
        set: { enabled: true, endpointConfig: { projectId: "kisalora-test-proj", location: "global" } },
      });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 })),
    );

    const check = await testVertexConnection(db);
    expect(check.ok).toBe(false);
  });
});
