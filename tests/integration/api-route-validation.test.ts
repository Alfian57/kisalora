import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { user } from "@/db/schema";
import { ADMIN_REAUTH_COOKIE_NAME, createAdminReauthCookieValue } from "@/lib/auth/admin-reauth";
import { startTestDatabase } from "./database";
import { jsonRequest, sessionFromAccount, stubTestOrigin, type MockSessionAccount } from "./http-harness";

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      if (name === ADMIN_REAUTH_COOKIE_NAME && state.account?.role === "admin") {
        return {
          name,
          value: createAdminReauthCookieValue(state.account.id, `session-${state.account.id}`),
        };
      }
      return undefined;
    },
    set: () => undefined,
    delete: () => undefined,
    getAll: () => [],
  }),
}));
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

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => sessionFromAccount(state.account),
    },
  }),
}));

const MUTATION_METHODS = ["POST", "PUT", "PATCH"] as const;

/**
 * Mutation routes that do not require a JSON request body (multipart uploads,
 * state-action routes keyed solely by route params, or alternate protocols).
 */
const NON_JSON_OR_PARAM_ONLY_MUTATIONS = new Set([
  "POST app/api/v1/account/export/route.ts",
  "POST app/api/v1/admin/ai-providers/[provider]/keys/[keyId]/check/route.ts",
  "POST app/api/v1/admin/ai-providers/[provider]/test-connection/route.ts",
  "POST app/api/v1/admin/billing-reviews/reconcile/route.ts",
  "POST app/api/v1/admin/credit-resets/[id]/run-now/route.ts",
  "POST app/api/v1/admin/refund-requests/[id]/sync/route.ts",
  "POST app/api/v1/auth/email-verification/resend/route.ts",
  "POST app/api/v1/mcp/route.ts",
  "POST app/api/v1/me/avatar/route.ts",
  "POST app/api/v1/universes/[id]/uploads/route.ts",
  "POST app/api/v1/universes/[id]/media/route.ts",
  "POST app/api/v1/universes/[id]/archive/route.ts",
  "POST app/api/v1/universes/[id]/restore/route.ts",
  "POST app/api/v1/universes/[id]/exports/route.ts",
  "POST app/api/v1/universes/[id]/places/history/[historyId]/restore/route.ts",
  "POST app/api/v1/universes/[id]/relationships/history/[historyId]/restore/route.ts",
  "POST app/api/v1/assets/[id]/history/[historyId]/restore/route.ts",
  "POST app/api/v1/asset-versions/[id]/approve/route.ts",
  "POST app/api/v1/billing/cancel/route.ts",
  "POST app/api/v1/billing/cancel-change/route.ts",
  "POST app/api/v1/billing/checkout/[id]/cancel/route.ts",
  "POST app/api/v1/billing/checkout/[id]/sync/route.ts",
  "POST app/api/v1/billing/portal/route.ts",
  "POST app/api/v1/billing/reactivate/route.ts",
  "POST app/api/v1/billing/refund-requests/[id]/sync-reference/route.ts",
  "POST app/api/v1/billing/refund-requests/[id]/withdraw/route.ts",
  "POST app/api/v1/characters/[id]/history/[historyId]/restore/route.ts",
  "POST app/api/v1/exports/[id]/cancel/route.ts",
  "POST app/api/v1/generation/jobs/[id]/cancel/route.ts",
  "POST app/api/v1/render/jobs/[id]/cancel/route.ts",
  "POST app/api/v1/locations/[id]/history/[historyId]/restore/route.ts",
  "POST app/api/v1/template-library/listings/[id]/unlock/route.ts",
  "POST app/api/v1/stories/[id]/history/[historyId]/restore/route.ts",
  "POST app/api/v1/stories/[id]/timeline/history/[historyId]/restore/route.ts",
  "POST app/api/v1/stories/[id]/timeline/checkpoints/[checkpointId]/restore/route.ts",
  "POST app/api/v1/voice-profile-versions/[id]/approve/route.ts",
  "POST app/api/v1/world-records/[id]/history/[historyId]/restore/route.ts",
]);

function discoverRouteFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...discoverRouteFiles(full));
    else if (entry.name === "route.ts") results.push(full);
  }
  return results.sort();
}

function buildParams(relPath: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const match of relPath.matchAll(/\[([^\]]+)\]/g)) {
    const name = match[1]!;
    params[name] =
      name === "code"
        ? "image-draft"
        : name === "provider"
          ? "vertex"
          : name === "slug"
            ? "nonexistent-slug"
            : randomUUID();
  }
  return params;
}

function urlPathFromRouteFile(relPath: string): string {
  return relPath
    .replace(/^app/, "")
    .replace(/\/route\.ts$/, "")
    .replace(/\[([^\]]+)\]/g, (_, name: string) =>
      name === "code"
        ? "image-draft"
        : name === "provider"
          ? "vertex"
          : name === "slug"
            ? "nonexistent-slug"
            : randomUUID(),
    );
}

type RouteHandler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
type RouteModule = Partial<Record<(typeof MUTATION_METHODS)[number], RouteHandler>>;

describe("API v1 mutation contract validation sweep", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let regularUser: NonNullable<MockSessionAccount>;
  let adminUser: NonNullable<MockSessionAccount>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();
    const inserted = await setup.db
      .insert(user)
      .values([
        { name: "Contract Creator", email: `contract-user-${randomUUID()}@example.test`, role: "user", emailVerified: true },
        { name: "Contract Admin", email: `contract-admin-${randomUUID()}@example.test`, role: "admin", emailVerified: true },
      ])
      .returning();
    regularUser = { ...inserted[0]!, locale: "en" };
    adminUser = { ...inserted[1]!, locale: "en" };
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  it("returns 400/415/422 ApiError (never 500) for invalid JSON bodies across /api/v1 mutation routes", async () => {
    const files = discoverRouteFiles(resolve(process.cwd(), "app/api/v1")).map((abs) => ({
      abs,
      rel: relative(process.cwd(), abs).replaceAll("\\", "/"),
    }));
    const failures: string[] = [];

    for (const { abs, rel } of files) {
      const mod = (await import(abs)) as RouteModule;
      const isAdminRoute = rel.includes("/admin/");
      state.account = isAdminRoute ? adminUser : regularUser;

      for (const method of MUTATION_METHODS) {
        if (typeof mod[method] !== "function") continue;
        const key = `${method} ${rel}`;
        if (NON_JSON_OR_PARAM_ONLY_MUTATIONS.has(key)) continue;

        const handler = mod[method]!;
        const req = jsonRequest(urlPathFromRouteFile(rel), {
          method,
          body: [{ __invalid_contract_probe__: 12345 }],
          headers: { "Idempotency-Key": `probe-${randomUUID()}` },
        });
        const res = await handler(req, { params: Promise.resolve(buildParams(rel)) });
        if (![400, 415, 422].includes(res.status)) {
          failures.push(`${key} returned ${res.status} for invalid body`);
          continue;
        }
        const payload = (await res.json()) as { error?: { code?: string; messageKey?: string }; meta?: { requestId?: string } };
        if (!payload.error?.code || !payload.error?.messageKey || !payload.meta?.requestId) {
          failures.push(`${key} returned non-ApiError body: ${JSON.stringify(payload)}`);
        }
      }
    }

    expect(failures, failures.join("\n")).toEqual([]);
  }, 60_000);
});
