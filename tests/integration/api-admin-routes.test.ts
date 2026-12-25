import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { eq } from "drizzle-orm";
import { auditLogs, billingReviews, creditLedger, plans, user } from "@/db/schema";
import { listConfigAuditLogs } from "@/modules/admin/audit";
import { listAdminAccounts, lookupAccounts, readAdminAccount, suggestAccounts } from "@/modules/admin/operations";
import { createPlanVersion, updatePlanFeatures } from "@/modules/admin/plans";
import { updateModel } from "@/modules/admin/models";
import { startTestDatabase } from "./database";
import { jsonRequest, stubTestOrigin, type MockSessionAccount } from "./http-harness";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});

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

vi.mock("@/lib/auth/session", async () => {
  const { ApiError } = await import("@/lib/api-error");
  return {
    getAccount: async () => state.account,
    requireApiAccount: async () => {
      if (!state.account) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
      if (state.account.mustChangePassword) throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
      if (state.account.role === "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      return state.account;
    },
    requireApiAdminAccount: async () => {
      if (!state.account) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
      if (state.account.mustChangePassword) throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
      if (state.account.role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      return state.account;
    },
  };
});

import { POST as searchRoute } from "@/app/api/v1/admin/accounts/search/route";
import { POST as directoryRoute } from "@/app/api/v1/admin/accounts/directory/route";
import { GET as auditLogsRoute } from "@/app/api/v1/admin/audit-logs/route";
import {
  GET as supportChatSettingsGet,
  PATCH as supportChatSettingsPatch,
} from "@/app/api/v1/admin/support-chat/route";

describe("admin HTTP routes, directory pagination, and audit logs", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminUser: NonNullable<MockSessionAccount>;
  let regularUser: NonNullable<MockSessionAccount>;
  let restrictedAdmin: NonNullable<MockSessionAccount>;
  let literalPercentUserId: string;
  let literalUnderscoreUserId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();

    const inserted = await setup.db
      .insert(user)
      .values([
        { name: "Chief Admin", email: "chief@example.test", role: "admin", emailVerified: true, mustChangePassword: false },
        { name: "Regular Creator", email: "creator@example.test", role: "user", emailVerified: true, mustChangePassword: false },
        { name: "Forced Admin", email: "forced@example.test", role: "admin", emailVerified: true, mustChangePassword: true },
        { name: "100% Literal", email: "percent@example.test", role: "user", emailVerified: true },
        { name: "under_score Name", email: "under_score@example.test", role: "user", emailVerified: true },
      ])
      .returning();

    adminUser = { ...inserted[0]!, locale: "en" };
    regularUser = { ...inserted[1]!, locale: "en" };
    restrictedAdmin = { ...inserted[2]!, locale: "en" };
    literalPercentUserId = inserted[3]!.id;
    literalUnderscoreUserId = inserted[4]!.id;

    // Seed 42 accounts with shared timestamps to stress deterministic cursor pagination
    const sharedTime = new Date("2026-06-01T12:00:00.000Z");
    await setup.db.insert(user).values(
      Array.from({ length: 42 }, (_, idx) => ({
        name: `Bulk Member ${String(idx).padStart(2, "0")}`,
        email: `bulk-${String(idx).padStart(2, "0")}-${randomUUID().slice(0, 6)}@example.test`,
        role: "user" as const,
        emailVerified: idx % 2 === 0,
        createdAt: idx < 10 ? sharedTime : new Date(sharedTime.getTime() - idx * 60_000),
      })),
    );
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  it("enforces auth, mustChangePassword, origin, validation, DTO shape, and literal LIKE escaping on /search", async () => {
    // Guest -> 401
    state.account = null;
    const guestRes = await searchRoute(jsonRequest("/api/v1/admin/accounts/search", { body: { q: "bu" } }));
    expect(guestRes.status).toBe(401);

    // Regular user -> 403
    state.account = regularUser;
    const userRes = await searchRoute(jsonRequest("/api/v1/admin/accounts/search", { body: { q: "bu" } }));
    expect(userRes.status).toBe(403);

    // Restricted admin -> 403 PASSWORD_CHANGE_REQUIRED
    state.account = restrictedAdmin;
    const forcedRes = await searchRoute(jsonRequest("/api/v1/admin/accounts/search", { body: { q: "bu" } }));
    expect(forcedRes.status).toBe(403);
    expect(await forcedRes.json()).toMatchObject({ error: { code: "PASSWORD_CHANGE_REQUIRED" } });

    // Cross-origin -> 403
    state.account = adminUser;
    const crossRes = await searchRoute(
      jsonRequest("/api/v1/admin/accounts/search", { origin: "https://evil.example", body: { q: "bu" } }),
    );
    expect(crossRes.status).toBe(403);

    // Invalid bounds (1 char) -> 400
    const shortRes = await searchRoute(jsonRequest("/api/v1/admin/accounts/search", { body: { q: "a" } }));
    expect(shortRes.status).toBe(400);

    // Valid admin search: private no-store, strict DTO {id,name,email}, max 6
    const okRes = await searchRoute(jsonRequest("/api/v1/admin/accounts/search", { body: { q: "Bulk Member" } }));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toBe("private, no-store");
    const okJson = (await okRes.json()) as { data: Array<Record<string, unknown>> };
    expect(okJson.data.length).toBeLessThanOrEqual(6);
    for (const item of okJson.data) {
      expect(Object.keys(item).sort()).toEqual(["email", "id", "name"]);
    }

    // Literal % and _ escaping
    const pct = await suggestAccounts("100%");
    expect(pct.map((u) => u.id)).toContain(literalPercentUserId);
    const under = await suggestAccounts("under_score");
    expect(under.map((u) => u.id)).toContain(literalUnderscoreUserId);
  });

  it("paginates >40 accounts stably with identical timestamps and handles deleted cursor anchors", async () => {
    state.account = adminUser;
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;

    do {
      const res = await directoryRoute(
        jsonRequest("/api/v1/admin/accounts/directory", { body: cursor ? { cursor } : {} }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<{ id: string; name: string; email: string; emailVerified: boolean }>;
        meta: { nextCursor: string | null };
      };
      expect(body.data.length).toBeLessThanOrEqual(20);
      for (const item of body.data) {
        expect(Object.keys(item).sort()).toEqual(["email", "emailVerified", "id", "name"]);
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = body.meta.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 10);

    expect(seen.size).toBe(47);

    // Search finds account outside initial 20
    const searched = await listAdminAccounts({ q: "Bulk Member 41" });
    expect(searched.items.some((i) => i.name === "Bulk Member 41")).toBe(true);

    // Non-existent deleted anchor cursor returns empty cleanly
    const orphan = await listAdminAccounts({ cursor: randomUUID() });
    expect(orphan.items).toEqual([]);
    expect(orphan.nextCursor).toBeNull();

    // lookupAccounts & readAdminAccount return usage
    const looked = await lookupAccounts("creator@example.test");
    expect(looked[0]?.email).toBe("creator@example.test");
    const detail = await readAdminAccount(regularUser.id);
    expect(detail?.plan).toContain("explorer");
  });

  it("records sanitized configuration audit logs for plan and model mutations", async () => {
    state.account = adminUser;
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter")).limit(1);
    const created = await createPlanVersion(adminUser.id, {
      code: "starter",
      priceCents: 900,
      limits: {
        ...starter!.limits,
        maxRenderHeight: (starter!.limits.maxRenderHeight === 1080 ? 1080 : starter!.limits.maxRenderHeight === 720 ? 720 : 0),
      },
    });
    await updatePlanFeatures(adminUser.id, created.id, {
      limits: {
        ...starter!.limits,
        maxRenderHeight: (starter!.limits.maxRenderHeight === 1080 ? 1080 : starter!.limits.maxRenderHeight === 720 ? 720 : 0),
        monthlyLlmCalls: 75,
      },
    });

    await updateModel(adminUser.id, "image-draft", {
      credits: 3,
      enabled: true,
    });

    const res = await auditLogsRoute(new Request("http://127.0.0.1:3107/api/v1/admin/audit-logs?limit=20"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ action: string }> } };
    const actions = body.data.items.map((item) => item.action);
    expect(actions).toContain("plan.version.created");
    expect(actions).toContain("plan.limits.updated");

    const direct = await listConfigAuditLogs({ limit: 50 });
    expect(direct.items.length).toBeGreaterThanOrEqual(3);
    expect(await setup.db.select().from(auditLogs)).toHaveLength(direct.items.length);
    expect(await setup.db.select().from(creditLedger)).toHaveLength(0);
    expect(await setup.db.select().from(billingReviews)).toHaveLength(0);
  });

  it("enforces admin ACL on /api/v1/admin/support-chat and audits dynamic model updates", async () => {
    state.account = null;
    expect((await supportChatSettingsGet()).status).toBe(401);

    state.account = regularUser;
    expect((await supportChatSettingsGet()).status).toBe(403);
    expect(
      (
        await supportChatSettingsPatch(
          jsonRequest("/api/v1/admin/support-chat", {
            method: "PATCH",
            body: {
              mode: "rag_only",
              maxOutputTokens: 300,
              temperature: 0,
            },
          }),
        )
      ).status,
    ).toBe(403);

    state.account = restrictedAdmin;
    expect((await supportChatSettingsGet()).status).toBe(403);

    state.account = adminUser;
    const getRes = await supportChatSettingsGet();
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      data: { settings: { mode: string; modelCode: string | null }; llmModels: Array<{ code: string }> };
    };
    expect(getBody.data.settings.mode).toBe("catalog");
    expect(getBody.data.llmModels.some((m) => m.code === "llm-deepseek-v3")).toBe(true);

    // Rejects non-LLM model code
    const badModelRes = await supportChatSettingsPatch(
      jsonRequest("/api/v1/admin/support-chat", {
        method: "PATCH",
        body: {
          mode: "catalog",
          modelCode: "image-draft",
          maxOutputTokens: 400,
          temperature: 0.2,
        },
      }),
    );
    expect(badModelRes.status).toBe(400);

    // Accepts valid LLM catalog switch
    const okCatalogRes = await supportChatSettingsPatch(
      jsonRequest("/api/v1/admin/support-chat", {
        method: "PATCH",
        body: {
          mode: "catalog",
          modelCode: "llm-gpt-mini",
          maxOutputTokens: 420,
          temperature: 0.25,
        },
      }),
    );
    expect(okCatalogRes.status).toBe(200);

    // Accepts custom OpenRouter model ID
    const okCustomRes = await supportChatSettingsPatch(
      jsonRequest("/api/v1/admin/support-chat", {
        method: "PATCH",
        body: {
          mode: "custom",
          customModelEndpoint: "openai/gpt-4.1-nano",
          maxOutputTokens: 360,
          temperature: 0.1,
        },
      }),
    );
    expect(okCustomRes.status).toBe(200);

    const audit = await listConfigAuditLogs({ entityType: "support_chat_settings", limit: 10 });
    expect(audit.items.length).toBeGreaterThanOrEqual(2);
    expect(audit.items[0]?.action).toBe("support_chat.settings.updated");
  });
});
