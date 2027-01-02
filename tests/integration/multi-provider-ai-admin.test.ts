import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  aiProviderSpendLedger,
  auditLogs,
  providerApiKeys,
  stories,
  user,
} from "@/db/schema";
import {
  ADMIN_REAUTH_COOKIE_NAME,
  createAdminReauthCookieValue,
} from "@/lib/auth/admin-reauth";
import {
  commitProviderSpendById,
  getAllProvidersSpendSummary,
  releaseProviderSpendById,
  reserveProviderSpend,
} from "@/modules/generation/budget";
import { translateStoryboardSketchToShots } from "@/modules/generation/casting-funnel";
import {
  getEffectiveProviderConfig,
  updateProviderConfig,
} from "@/modules/generation/providers/config-store";
import {
  addProviderKey,
  deleteProviderKey,
  executeWithProviderKey,
  listProviderKeys,
  ProviderApiError,
} from "@/modules/generation/providers/key-pool";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote } from "@/modules/generation/service";
import * as providerConfigRoute from "@/app/api/v1/admin/ai-providers/[provider]/route";
import * as providerKeysRoute from "@/app/api/v1/admin/ai-providers/[provider]/keys/route";
import { fixture, startTestDatabase } from "./database";
import {
  jsonRequest,
  sessionFromAccount,
  stubTestOrigin,
  type MockSessionAccount,
} from "./http-harness";

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});

const state = vi.hoisted(() => ({
  db: null as Database | null,
  account: null as MockSessionAccount,
  reauthCookie: undefined as string | undefined,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      if (name === ADMIN_REAUTH_COOKIE_NAME && state.reauthCookie) {
        return { name, value: state.reauthCookie };
      }
      return undefined;
    },
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => sessionFromAccount(state.account),
    },
  }),
}));

const SAMPLE_VERTEX_SA = JSON.stringify({
  type: "service_account",
  project_id: "kisalora-integration-01",
  private_key_id: "keyid99887766",
  private_key: "-----BEGIN PRIVATE KEY-----\nINTEGRATION_TEST_ONLY_NEVER_REAL_SECRET\n-----END PRIVATE KEY-----\n",
  client_email: "kisalora-worker@kisalora-integration-01.iam.gserviceaccount.com",
  token_uri: "https://oauth2.googleapis.com/token",
});

describe("Multi-Provider AI Platform: Credential Pool, Dynamic Configs, Budgets & Step-Up Re-Auth", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminAccount: NonNullable<MockSessionAccount>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();

    const [insertedAdmin] = await setup.db
      .insert(user)
      .values({
        name: "AI Platform Admin",
        email: `ai-platform-admin-${randomUUID()}@example.test`,
        role: "admin",
        emailVerified: true,
      })
      .returning();
    adminAccount = { ...insertedAdmin!, locale: "en" };
  });

  afterEach(async () => {
    state.account = null;
    state.reauthCookie = undefined;
    vi.unstubAllEnvs();
    stubTestOrigin();
    // Restore default enabled state & budgets across all 4 providers between tests
    if (state.db) {
      for (const provider of ["elevenlabs", "vertex", "alibaba", "nexabot"] as const) {
        await updateProviderConfig(state.db, adminAccount.id, provider, {
          enabled: provider !== "nexabot",
          maxJobMicroUsd: null,
          dailyBudgetMicroUsd: null,
          monthlyBudgetMicroUsd: null,
        });
      }
      await state.db.delete(aiProviderSpendLedger);
    }
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("isolates encrypted credentials across ElevenLabs, Vertex SA JSON, and Alibaba with zero plaintext leakage and sticky failover", async () => {
    const db = setup.db;
    const rawElevenKey = "sk_elevenlabs_test_primary_0011223344";
    const rawAlibabaPrimary = "sk-dashscope-primary-aaaabbbbccccdddd";
    const rawAlibabaBackup = "sk-dashscope-backup-1111222233334444";
    const rawNexabotKey = "nxb_nexabot_test_secret_998877665544";

    const elKey = await addProviderKey(db, adminAccount.id, "elevenlabs", {
      label: "Creator Primary",
      secret: rawElevenKey,
      priority: 10,
      makeActive: true,
    });
    const vertexKey = await addProviderKey(db, adminAccount.id, "vertex", {
      label: "Vertex Prod SA",
      secret: SAMPLE_VERTEX_SA,
      priority: 10,
      makeActive: true,
    });
    const aliPrimary = await addProviderKey(db, adminAccount.id, "alibaba", {
      label: "Alibaba SG Primary",
      secret: rawAlibabaPrimary,
      priority: 10,
      makeActive: true,
    });
    const aliBackup = await addProviderKey(db, adminAccount.id, "alibaba", {
      label: "Alibaba SG Backup",
      secret: rawAlibabaBackup,
      priority: 20,
      makeActive: false,
    });
    const nexaKey = await addProviderKey(db, adminAccount.id, "nexabot", {
      label: "NexaBot Muse API",
      secret: rawNexabotKey,
      priority: 10,
      makeActive: true,
    });

    try {
      // 1. Verify zero plaintext leakage in DB columns, public listings, and audit logs
      const rawRows = await db.select().from(providerApiKeys);
      const serializedRows = JSON.stringify(rawRows);
      expect(serializedRows).not.toContain(rawElevenKey);
      expect(serializedRows).not.toContain(rawAlibabaPrimary);
      expect(serializedRows).not.toContain(rawNexabotKey);
      expect(serializedRows).not.toContain("INTEGRATION_TEST_ONLY_NEVER_REAL_SECRET");

      const elList = await listProviderKeys(db, "elevenlabs");
      const vList = await listProviderKeys(db, "vertex");
      const aList = await listProviderKeys(db, "alibaba");
      const nList = await listProviderKeys(db, "nexabot");
      expect(elList.some((k) => k.id === elKey.id && k.isActivePointer && k.keyPrefix === "sk_ele...3344")).toBe(true);
      expect(vList.some((k) => k.id === vertexKey.id && k.isActivePointer && k.keyPrefix.startsWith("sa:kisalo***@"))).toBe(true);
      expect(aList.find((k) => k.id === aliPrimary.id)?.isActivePointer).toBe(true);
      expect(aList.find((k) => k.id === aliBackup.id)?.isActivePointer).toBe(false);
      expect(nList.some((k) => k.id === nexaKey.id && k.isActivePointer && k.keyPrefix === "nxb_ne...5544")).toBe(true);

      const recentAudits = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(10);
      const auditText = JSON.stringify(recentAudits);
      expect(auditText).not.toContain(rawElevenKey);
      expect(auditText).not.toContain(rawAlibabaPrimary);
      expect(auditText).not.toContain("INTEGRATION_TEST_ONLY_NEVER_REAL_SECRET");

      // 2. MODEL_PERMISSION error does NOT failover or put primary key on cooldown
      await expect(
        executeWithProviderKey(db, "alibaba", async () => {
          throw new ProviderApiError({
            provider: "alibaba",
            message: "Model access denied",
            status: 403,
            code: "ALIBABA_MODEL_PERMISSION",
            category: "MODEL_PERMISSION",
            shouldFailover: false,
          });
        }),
      ).rejects.toMatchObject({ code: "ALIBABA_MODEL_PERMISSION" });

      const afterPermErr = await listProviderKeys(db, "alibaba");
      expect(afterPermErr.find((k) => k.id === aliPrimary.id)?.isActivePointer).toBe(true);
      expect(afterPermErr.find((k) => k.id === aliPrimary.id)?.cooldownUntil).toBeNull();

      // 3. QUOTA_OR_BILLING on primary automatically fails over to backup key and rotates active pointer
      const attemptedSecrets: string[] = [];
      const failoverResult = await executeWithProviderKey(db, "alibaba", async ({ secret }) => {
        attemptedSecrets.push(secret);
        if (secret === rawAlibabaPrimary) {
          throw new ProviderApiError({
            provider: "alibaba",
            message: "Account Arrearage for sk-dashscope-primary-aaaabbbbccccdddd",
            status: 400,
            code: "ALIBABA_QUOTA_OR_BILLING",
            category: "QUOTA_OR_BILLING",
            shouldFailover: true,
          });
        }
        return "backup-ok";
      });

      expect(failoverResult.result).toBe("backup-ok");
      expect(failoverResult.keyId).toBe(aliBackup.id);
      expect(attemptedSecrets).toEqual([rawAlibabaPrimary, rawAlibabaBackup]);

      const afterFailover = await listProviderKeys(db, "alibaba");
      const primaryAfter = afterFailover.find((k) => k.id === aliPrimary.id)!;
      const backupAfter = afterFailover.find((k) => k.id === aliBackup.id)!;
      expect(backupAfter.isActivePointer).toBe(true);
      expect(primaryAfter.isActivePointer).toBe(false);
      expect(primaryAfter.cooldownUntil).not.toBeNull();
      // Stored error message must scrub raw secret!
      expect(primaryAfter.lastErrorMessage).not.toContain(rawAlibabaPrimary);
    } finally {
      await deleteProviderKey(db, adminAccount.id, "elevenlabs", elKey.id).catch(() => undefined);
      await deleteProviderKey(db, adminAccount.id, "vertex", vertexKey.id).catch(() => undefined);
      await deleteProviderKey(db, adminAccount.id, "alibaba", aliPrimary.id).catch(() => undefined);
      await deleteProviderKey(db, adminAccount.id, "alibaba", aliBackup.id).catch(() => undefined);
      await deleteProviderKey(db, adminAccount.id, "nexabot", nexaKey.id).catch(() => undefined);
    }
  });

  it("enforces dynamic provider configs, provider disable kill-switch, and atomic per-provider spend budget caps", async () => {
    const db = setup.db;
    const { account, project } = await fixture(db);

    // 1. Dynamic Vertex region/project update writes atomic audit log
    const updatedVertex = await updateProviderConfig(db, adminAccount.id, "vertex", {
      enabled: true,
      endpointConfig: {
        authMode: "db_pool",
        projectId: "kisalora-dynamic-01",
        location: "asia-southeast1",
        videoLocation: "us-central1",
      },
      maxJobMicroUsd: 2_000_000,
      dailyBudgetMicroUsd: 20_000_000,
      monthlyBudgetMicroUsd: 200_000_000,
    });
    expect(updatedVertex.region).toBe("asia-southeast1");
    expect(updatedVertex.endpointConfig.projectId).toBe("kisalora-dynamic-01");
    expect(updatedVertex.dailyBudgetMicroUsd).toBe(20_000_000);

    // Rejects arbitrary raw URL / disallowed region (anti-SSRF)
    await expect(
      updateProviderConfig(db, adminAccount.id, "alibaba", {
        endpointConfig: { region: "https://evil.example.com" },
      }),
    ).rejects.toThrow();

    // 2. Disabling Alibaba immediately blocks live image-draft quotes while ElevenLabs stays enabled
    vi.stubEnv("AI_PROVIDER_MODE", "live");
    await updateProviderConfig(db, adminAccount.id, "alibaba", { enabled: false });
    await expect(
      createQuote(
        db,
        account.id,
        quoteInput.parse({
          universeId: project.id,
          modelCode: "image-draft",
          kind: "image",
          providerProcessingAccepted: true,
          parameters: { prompt: "Blocked while Alibaba disabled" },
        }),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // 3. Per-provider spend ledger enforces daily cap across RESERVED + COMMITTED and frees on release
    await updateProviderConfig(db, adminAccount.id, "alibaba", {
      enabled: true,
      maxJobMicroUsd: 100_000,
      dailyBudgetMicroUsd: 150_000,
      monthlyBudgetMicroUsd: 1_000_000,
    });

    const firstLedger = await db.transaction((tx) =>
      reserveProviderSpend(tx, {
        provider: "alibaba",
        ownerUserId: account.id,
        feature: "image",
        modelCode: "image-draft",
        estimatedMicroUsd: 100_000,
      }),
    );

    const summaryMid = (await getAllProvidersSpendSummary(db)).alibaba;
    expect(summaryMid.todayReservedMicroUsd).toBe(100_000);

    // Second reservation of 80_000 exceeds 150_000 daily cap -> fails closed with 503 PROVIDER_BUDGET_EXCEEDED
    await expect(
      db.transaction((tx) =>
        reserveProviderSpend(tx, {
          provider: "alibaba",
          ownerUserId: account.id,
          feature: "image",
          modelCode: "image-draft",
          estimatedMicroUsd: 80_000,
        }),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_BUDGET_EXCEEDED" });

    // Releasing first reservation frees daily cap immediately
    await db.transaction((tx) => releaseProviderSpendById(tx, firstLedger.spendId));
    const secondLedger = await db.transaction((tx) =>
      reserveProviderSpend(tx, {
        provider: "alibaba",
        ownerUserId: account.id,
        feature: "image",
        modelCode: "image-draft",
        estimatedMicroUsd: 80_000,
      }),
    );
    await db.transaction((tx) => commitProviderSpendById(tx, secondLedger.spendId, { actualMicroUsd: 75_000 }));

    const summaryAfter = (await getAllProvidersSpendSummary(db)).alibaba;
    expect(summaryAfter.todayReservedMicroUsd).toBe(0);
    expect(summaryAfter.todayCommittedMicroUsd).toBe(75_000);

    const cfgCheck = await getEffectiveProviderConfig(db, "alibaba");
    expect(cfgCheck.enabled).toBe(true);
  });

  it("enforces admin step-up re-authentication on /api/v1/admin/ai-providers sensitive routes and blocks Explorer on sketch-to-shots", async () => {
    const db = setup.db;
    state.account = adminAccount;
    state.reauthCookie = undefined;

    // 1. Without step-up cookie -> 403 ADMIN_REAUTH_REQUIRED
    const blockedPatch = await providerConfigRoute.PATCH(
      jsonRequest("/api/v1/admin/ai-providers/alibaba", {
        method: "PATCH",
        body: { enabled: true, maxJobMicroUsd: 250_000 },
      }),
      { params: Promise.resolve({ provider: "alibaba" }) },
    );
    expect(blockedPatch.status).toBe(403);
    expect(((await blockedPatch.json()) as { error?: { code?: string } }).error?.code).toBe(
      "ADMIN_REAUTH_REQUIRED",
    );

    const blockedKeyAdd = await providerKeysRoute.POST(
      jsonRequest("/api/v1/admin/ai-providers/alibaba/keys", {
        method: "POST",
        body: { label: "Blocked Key", secret: "sk-dashscope-blocked-1234567890" },
      }),
      { params: Promise.resolve({ provider: "alibaba" }) },
    );
    expect(blockedKeyAdd.status).toBe(403);

    // 2. With valid step-up cookie bound to (adminId, sessionId) -> succeeds & masks secret
    state.reauthCookie = createAdminReauthCookieValue(adminAccount.id, `session-${adminAccount.id}`);

    const okPatch = await providerConfigRoute.PATCH(
      jsonRequest("/api/v1/admin/ai-providers/alibaba", {
        method: "PATCH",
        body: {
          enabled: true,
          endpointConfig: { region: "ap-southeast-1", endpointMode: "dashscope_intl" },
          maxJobMicroUsd: 250_000,
        },
      }),
      { params: Promise.resolve({ provider: "alibaba" }) },
    );
    expect(okPatch.status).toBe(200);

    const rawSecret = "sk-dashscope-route-test-9988776655";
    const okKeyAdd = await providerKeysRoute.POST(
      jsonRequest("/api/v1/admin/ai-providers/alibaba/keys", {
        method: "POST",
        body: { label: "Route Verified Key", secret: rawSecret, priority: 50 },
      }),
      { params: Promise.resolve({ provider: "alibaba" }) },
    );
    expect(okKeyAdd.status).toBe(201);
    const createdBody = (await okKeyAdd.json()) as { data: { key: { id: string; keyPrefix: string } } };
    expect(JSON.stringify(createdBody)).not.toContain(rawSecret);
    expect(createdBody.data.key.keyPrefix).toBe("sk-das...6655");

    await deleteProviderKey(db, adminAccount.id, "alibaba", createdBody.data.key.id);

    // 3. Explorer user is gated out of translateStoryboardSketchToShots (Starter+)
    const { account: explorerUser, project: explorerProject } = await fixture(db);
    const [explorerStory] = await db
      .insert(stories)
      .values({ universeId: explorerProject.id, title: "Explorer Sketch Test", language: "en" })
      .returning({ id: stories.id });
    await expect(
      translateStoryboardSketchToShots(explorerUser.id, explorerStory!.id, {
        sketchDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        desiredShotCount: 3,
      }),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Verify audit trail recorded the step-up authorized config update
    const [configAudit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorUserId, adminAccount.id),
          eq(auditLogs.action, "admin.ai_provider.update"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(configAudit).toBeTruthy();
  });
});
