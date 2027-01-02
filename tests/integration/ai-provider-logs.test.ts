import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { aiProviderLogs, user } from "@/db/schema";
import * as providerLogsRoute from "@/app/api/v1/admin/ai-providers/logs/route";
import { listAiProviderLogsPage } from "@/modules/admin/ai-provider-logs";
import { runAdminProviderConnectionTest } from "@/modules/admin/ai-providers";
import {
  pruneOldAiProviderLogs,
  recordAiProviderLog,
} from "@/modules/generation/providers/usage-logger";
import { startTestDatabase } from "./database";
import {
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
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));

const state = vi.hoisted(() => ({
  db: null as Database | null,
  account: null as MockSessionAccount,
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

describe("AI Provider Usage Logs (persistence, metrics, RBAC API, CSV, health checks & retention)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminUser: NonNullable<MockSessionAccount>;
  let memberUser: NonNullable<MockSessionAccount>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();

    const adminId = randomUUID();
    const memberId = randomUUID();
    await setup.db.insert(user).values([
      {
        id: adminId,
        name: "Admin Logger",
        email: `admin-logs-${adminId.slice(0, 8)}@kisalora.test`,
        emailVerified: true,
        role: "admin",
      },
      {
        id: memberId,
        name: "Creator Member",
        email: `member-logs-${memberId.slice(0, 8)}@kisalora.test`,
        emailVerified: true,
        role: "user",
      },
    ]);
    adminUser = {
      id: adminId,
      email: `admin-logs-${adminId.slice(0, 8)}@kisalora.test`,
      name: "Admin Logger",
      role: "admin",
      emailVerified: true,
      mustChangePassword: false,
      locale: "en",
    };
    memberUser = {
      id: memberId,
      email: `member-logs-${memberId.slice(0, 8)}@kisalora.test`,
      name: "Creator Member",
      role: "user",
      emailVerified: true,
      mustChangePassword: false,
      locale: "en",
    };
  });

  afterEach(async () => {
    state.account = null;
    await setup.db.delete(aiProviderLogs);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await setup.close();
  });

  it("persists logs, computes accurate avg/P95 latency & live cost metrics, and supports multi-filter queries", async () => {
    const db = setup.db;
    const now = new Date();

    await recordAiProviderLog(db, {
      provider: "vertex",
      providerMode: "live",
      category: "llm",
      operation: "vertex_llm",
      feature: "keyframe_qa",
      modelCode: "llm-gemini-flash",
      providerModelId: "gemini-3.8-flash",
      endpoint: "vertex/llm/gemini-3.8-flash",
      status: "SUCCESS",
      httpStatus: 200,
      startedAt: new Date(now.getTime() - 1200),
      completedAt: new Date(now.getTime() - 200),
      keyLabelSnapshot: "Vertex Prod",
      keyPrefixSnapshot: "sa:prod***@gcp",
      failoverAttempts: 1,
      ownerUserId: memberUser.id,
      providerRequestId: "req-vertex-001",
      inputTokens: 1000,
      outputTokens: 250,
      cachedTokens: 200,
      estimatedCostMicroUsd: 18_000,
      actualCostMicroUsd: 14_500,
      metadata: { region: "global", authSource: "db_pool", processSource: "web" },
    });

    await recordAiProviderLog(db, {
      provider: "alibaba",
      providerMode: "mock",
      category: "media",
      operation: "alibaba_image",
      feature: "character",
      modelCode: "image-draft",
      providerModelId: "z-image-turbo",
      endpoint: "alibaba/image/z-image-turbo",
      status: "SUCCESS",
      httpStatus: 200,
      startedAt: new Date(now.getTime() - 350),
      completedAt: new Date(now.getTime() - 100),
      ownerUserId: memberUser.id,
      estimatedCostMicroUsd: 15_000,
      actualCostMicroUsd: 15_000,
      metadata: { authSource: "mock", outputBytes: 42_000, processSource: "worker" },
    });

    await recordAiProviderLog(db, {
      provider: "elevenlabs",
      providerMode: "live",
      category: "media",
      operation: "tts",
      feature: "audio-lab",
      modelCode: "voice-en",
      endpoint: "elevenlabs/tts/eleven_multilingual_v2",
      status: "ERROR",
      httpStatus: 429,
      startedAt: new Date(now.getTime() - 2500),
      completedAt: new Date(now.getTime() - 500),
      ownerUserId: memberUser.id,
      errorCode: "ELEVENLABS_RATE_LIMIT",
      errorCategory: "RATE_LIMIT",
      errorMessage: "Too many requests",
      metadata: { region: "global", processSource: "worker" },
    });

    const all = await listAiProviderLogsPage(db, { range: "7d", page: 1, limit: 25 }, now);
    expect(all.total).toBe(3);
    expect(all.items).toHaveLength(3);
    expect(all.metrics).toMatchObject({
      totalCalls: 3,
      liveCalls: 2,
      mockCalls: 1,
      successCalls: 2,
      errorCalls: 1,
      timeoutCalls: 0,
      blockedCalls: 0,
      successRatePct: 66.7,
      failoverCalls: 1,
      totalInputTokens: 1000,
      totalOutputTokens: 250,
      totalCachedTokens: 200,
      // Only LIVE SUCCESS cost counts toward liveCostMicroUsd (mock row excluded)
      liveCostMicroUsd: 14_500,
    });
    // Response times: 250ms, 1000ms, 2000ms -> avg 1083ms, P95 >= 1800ms
    expect(all.metrics.avgResponseTimeMs).toBe(1083);
    expect(all.metrics.p95ResponseTimeMs).toBeGreaterThanOrEqual(1800);

    // Filter by provider + mode
    const onlyVertexLive = await listAiProviderLogsPage(
      db,
      { provider: "vertex", providerMode: "live", range: "7d", page: 1, limit: 25 },
      now,
    );
    expect(onlyVertexLive.total).toBe(1);
    expect(onlyVertexLive.items[0]?.providerRequestId).toBe("req-vertex-001");
    expect(onlyVertexLive.items[0]?.ownerEmail).toBe(memberUser.email);

    // Filter by search query matching errorCode
    const searchErr = await listAiProviderLogsPage(db, { q: "ELEVENLABS_RATE_LIMIT", range: "7d", page: 1, limit: 25 }, now);
    expect(searchErr.total).toBe(1);
    expect(searchErr.items[0]?.status).toBe("ERROR");
  });

  it("enforces admin RBAC on GET /api/v1/admin/ai-providers/logs and exports formula-safe CSV", async () => {
    await recordAiProviderLog(setup.db, {
      provider: "nexabot",
      providerMode: "live",
      category: "llm",
      operation: "nexabot_llm",
      feature: "support_chat",
      modelCode: "llm-nexabot-chat",
      status: "ERROR",
      httpStatus: 502,
      startedAt: new Date(Date.now() - 400),
      completedAt: new Date(),
      keyLabelSnapshot: "=cmd|' /C calc'!A0",
      errorCode: "NEXABOT_LLM_FAILED",
      errorMessage: "+SUM(1,2)",
    });

    // Unauthenticated -> 401
    state.account = null;
    const unauthRes = await providerLogsRoute.GET(new Request("http://127.0.0.1:3000/api/v1/admin/ai-providers/logs"));
    expect(unauthRes.status).toBe(401);

    // Non-admin user -> 403
    state.account = memberUser;
    const memberRes = await providerLogsRoute.GET(new Request("http://127.0.0.1:3000/api/v1/admin/ai-providers/logs"));
    expect(memberRes.status).toBe(403);

    const memberCsvRes = await providerLogsRoute.GET(
      new Request("http://127.0.0.1:3000/api/v1/admin/ai-providers/logs?format=csv"),
    );
    expect(memberCsvRes.status).toBe(403);

    // Admin -> 200 JSON
    state.account = adminUser;
    const adminJsonRes = await providerLogsRoute.GET(
      new Request("http://127.0.0.1:3000/api/v1/admin/ai-providers/logs?provider=nexabot"),
    );
    expect(adminJsonRes.status).toBe(200);
    const jsonBody = (await adminJsonRes.json()) as {
      data: { total: number; items: Array<{ provider: string; errorCode: string }> };
    };
    expect(jsonBody.data.total).toBe(1);
    expect(jsonBody.data.items[0]?.errorCode).toBe("NEXABOT_LLM_FAILED");

    // Admin -> 200 CSV with formula escaping
    const adminCsvRes = await providerLogsRoute.GET(
      new Request("http://127.0.0.1:3000/api/v1/admin/ai-providers/logs?format=csv"),
    );
    expect(adminCsvRes.status).toBe(200);
    expect(adminCsvRes.headers.get("content-type")).toContain("text/csv");
    expect(adminCsvRes.headers.get("cache-control")).toBe("no-store");
    const csvText = await adminCsvRes.text();
    expect(csvText).toContain("Timestamp (UTC+7)");
    expect(csvText).toContain("'=cmd");
    expect(csvText).toContain("'+SUM(1,2)");
  });

  it("records a health_check log with response time during admin connection tests and prunes expired logs", async () => {
    await runAdminProviderConnectionTest(setup.db, adminUser.id, "alibaba");

    const healthRows = await setup.db
      .select()
      .from(aiProviderLogs)
      .where(eq(aiProviderLogs.category, "health_check"));
    expect(healthRows).toHaveLength(1);
    expect(healthRows[0]).toMatchObject({
      provider: "alibaba",
      providerMode: "live",
      operation: "connection_test",
      feature: "admin_health_check",
      ownerUserId: adminUser.id,
    });
    expect(healthRows[0]!.responseTimeMs).toBeGreaterThanOrEqual(0);

    // Insert an expired row (120 days old) and verify 90-day retention pruning
    const oldDate = new Date(Date.now() - 120 * 86_400_000);
    await recordAiProviderLog(setup.db, {
      provider: "vertex",
      providerMode: "mock",
      category: "media",
      operation: "vertex_image",
      status: "SUCCESS",
      startedAt: new Date(oldDate.getTime() - 200),
      completedAt: oldDate,
    });

    const deletedCount = await pruneOldAiProviderLogs(setup.db, 90);
    expect(deletedCount).toBe(1);

    const remaining = await setup.db.select({ id: aiProviderLogs.id }).from(aiProviderLogs);
    expect(remaining).toHaveLength(1);
  });
});
