import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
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
    get: () => undefined,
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
    handler: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  }),
}));

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Explicit allowlist of /api/v1 routes that intentionally do NOT require a
 * standard authenticated user/admin session cookie.
 */
const PUBLIC_OR_ALTERNATE_AUTH_ROUTES: Record<string, string> = {
  // Public plan catalog displayed on marketing and pricing pages.
  "GET app/api/v1/plans/route.ts": "public plan catalog",
  // Public approved Creator Marketplace listings displayed on marketing and studio pages.
  "GET app/api/v1/marketplace/route.ts": "public approved marketplace catalog",
  // Pre-verification endpoints authenticated by an encrypted HTTP-only continuation cookie.
  "POST app/api/v1/auth/email-verification/resend/route.ts": "continuation cookie auth (pre-verification)",
  "POST app/api/v1/auth/email-verification/verify/route.ts": "continuation cookie auth (pre-verification)",
  // MCP JSON-RPC endpoint authenticated via Bearer token (not session cookie).
  "POST app/api/v1/mcp/route.ts": "bearer MCP token auth",
  // MCP stateless transport explicitly rejects SSE GET with 405 Method Not Allowed.
  "GET app/api/v1/mcp/route.ts": "returns 405 Allow: POST, DELETE",
  // MCP stateless transport session termination no-op returning 204.
  "DELETE app/api/v1/mcp/route.ts": "bearer MCP token auth + origin check returning 204",
  // Guest-accessible support chat widget (uses optional session + signed cookie).
  "GET app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  "POST app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  "DELETE app/api/v1/support/chat/route.ts": "guest-accessible support chat",
  // Serves avatar only if creator profile is public (returns 404 for private profiles when signed out).
  "GET app/api/v1/users/[id]/avatar/route.ts": "public for published creator profiles; private returns 404",
  // Public opt-in portfolio showcase media (unpublished private universe assets return 404).
  "GET app/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]/route.ts": "public opt-in portfolio showcase media; unpublished returns 404",
  "HEAD app/api/v1/public/portfolio/[slug]/[entrySlug]/media/[assetId]/route.ts": "public opt-in portfolio showcase media; unpublished returns 404",
  // Pre-signup referral code cookie stash so Google OAuth signup preserves ?ref= codes.
  "POST app/api/v1/referrals/stash/route.ts": "pre-signup referral code cookie stash for OAuth redirects",
};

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
    params[name] = name === "code" ? "image-draft" : name === "slug" ? "nonexistent-slug" : randomUUID();
  }
  return params;
}

function urlPathFromRouteFile(relPath: string): string {
  const clean = relPath
    .replace(/^app/, "")
    .replace(/\/route\.ts$/, "")
    .replace(/\[([^\]]+)\]/g, (_, name: string) =>
      name === "code" ? "image-draft" : name === "slug" ? "nonexistent-slug" : randomUUID(),
    );
  return clean;
}

type RouteHandler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
type RouteModule = Partial<Record<(typeof HTTP_METHODS)[number], RouteHandler>>;

const apiV1Root = resolve(process.cwd(), "app/api/v1");
const routeFiles = discoverRouteFiles(apiV1Root).map((abs) => ({
  abs,
  rel: relative(process.cwd(), abs).replaceAll("\\", "/"),
}));

describe("API v1 automated auth-guard, CSRF origin, and idempotency checks", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    stubTestOrigin();
  });

  afterAll(async () => {
    state.db = null;
    state.account = null;
    await setup?.close();
  });

  it("discovers all /api/v1 route files", () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(140);
  });

  it("rejects unauthenticated requests on every non-allowlisted /api/v1 route method", async () => {
    state.account = null;
    const failures: string[] = [];
    const seenKeys = new Set<string>();

    for (const { abs, rel } of routeFiles) {
      const mod = (await import(abs)) as RouteModule;
      const exported = HTTP_METHODS.filter((method) => typeof mod[method] === "function");
      expect(exported.length, `No HTTP handler exported in ${rel}`).toBeGreaterThan(0);

      for (const method of exported) {
        const key = `${method} ${rel}`;
        seenKeys.add(key);
        if (key in PUBLIC_OR_ALTERNATE_AUTH_ROUTES) continue;

        const handler = mod[method]!;
        const isMutation = MUTATION_METHODS.has(method);
        const req = jsonRequest(urlPathFromRouteFile(rel), {
          method,
          body: isMutation ? {} : undefined,
        });
        const res = await handler(req, { params: Promise.resolve(buildParams(rel)) });
        if (res.status !== 401) {
          failures.push(`${key} returned ${res.status} instead of 401`);
          continue;
        }
        if (method !== "HEAD") {
          const payload = (await res.json()) as { error?: { code?: string; messageKey?: string }; meta?: { requestId?: string } };
          if (!payload.error?.code || !payload.error?.messageKey || !payload.meta?.requestId) {
            failures.push(`${key} did not return standard ApiError shape: ${JSON.stringify(payload)}`);
          }
        }
      }
    }

    // Ensure allowlist has no stale entries
    for (const allowKey of Object.keys(PUBLIC_OR_ALTERNATE_AUTH_ROUTES)) {
      if (!seenKeys.has(allowKey)) {
        failures.push(`Stale allowlist entry (route/method not found): ${allowKey}`);
      }
    }

    expect(failures, failures.join("\n")).toEqual([]);
  }, 60_000);

  it("enforces same-origin CSRF protection on every non-allowlisted /api/v1 mutation method", async () => {
    const { user } = await import("@/db/schema");
    const inserted = await setup.db
      .insert(user)
      .values([
        { name: "CSRF User", email: `csrf-user-${randomUUID()}@example.test`, role: "user", emailVerified: true },
        { name: "CSRF Admin", email: `csrf-admin-${randomUUID()}@example.test`, role: "admin", emailVerified: true },
      ])
      .returning();
    const csrfUser: NonNullable<MockSessionAccount> = { ...inserted[0]!, locale: "en" };
    const csrfAdmin: NonNullable<MockSessionAccount> = { ...inserted[1]!, locale: "en" };
    const failures: string[] = [];

    for (const { abs, rel } of routeFiles) {
      const mod = (await import(abs)) as RouteModule;
      state.account = rel.includes("/admin/") ? csrfAdmin : csrfUser;
      for (const method of HTTP_METHODS) {
        if (!MUTATION_METHODS.has(method) || typeof mod[method] !== "function") continue;
        const key = `${method} ${rel}`;
        if (key in PUBLIC_OR_ALTERNATE_AUTH_ROUTES) continue;

        const handler = mod[method]!;
        for (const origin of ["https://evil.example", null]) {
          const req = jsonRequest(urlPathFromRouteFile(rel), {
            method,
            origin,
            body: {},
          });
          const res = await handler(req, { params: Promise.resolve(buildParams(rel)) });
          if (res.status !== 403) {
            failures.push(`${key} (origin=${String(origin)}) returned ${res.status} instead of 403`);
            continue;
          }
          const payload = (await res.json()) as { error?: { code?: string } };
          if (payload.error?.code !== "ORIGIN_FORBIDDEN") {
            failures.push(`${key} (origin=${String(origin)}) returned code=${payload.error?.code} instead of ORIGIN_FORBIDDEN`);
          }
        }
      }
    }

    expect(failures, failures.join("\n")).toEqual([]);
  }, 60_000);

  it("rejects missing Idempotency-Key with 400 VALIDATION_ERROR on idempotent endpoints", async () => {
    const { fixture } = await import("./database");
    const { account } = await fixture(setup.db);
    state.account = {
      id: account.id,
      name: "Idem Creator",
      email: account.email,
      role: "user",
      emailVerified: true,
      mustChangePassword: false,
      locale: "en",
    };

    const { POST: checkoutPost } = await import("@/app/api/v1/billing/checkout/route");
    const { POST: generationPost } = await import("@/app/api/v1/generation/jobs/route");
    const { POST: renderPost } = await import("@/app/api/v1/render/jobs/route");

    const cases = [
      {
        name: "POST /api/v1/billing/checkout",
        run: () => checkoutPost(jsonRequest("/api/v1/billing/checkout", { body: { kind: "subscription", code: "starter" } })),
      },
      {
        name: "POST /api/v1/generation/jobs",
        run: () => generationPost(jsonRequest("/api/v1/generation/jobs", { body: { quoteId: randomUUID() } })),
      },
      {
        name: "POST /api/v1/render/jobs",
        run: () => renderPost(jsonRequest("/api/v1/render/jobs", { body: { storyId: randomUUID(), scope: "timeline", height: 720 } })),
      },
    ];

    for (const item of cases) {
      const res = await item.run();
      expect(res.status, item.name).toBe(400);
      const body = (await res.json()) as { error?: { code?: string; messageKey?: string } };
      expect(body.error?.code, item.name).toBe("VALIDATION_ERROR");
    }
  });

  it("B-25: blocks all 11 mutation routes with 503 MAINTENANCE when maintenance gate is CLOSED", async () => {
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { user } = await import("@/db/schema");
    const dir = await mkdtemp(join(tmpdir(), "kisalora-maint-"));
    const gateFile = join(dir, "maintenance");
    await writeFile(gateFile, "CLOSED", "utf8");
    const prevGate = process.env.MAINTENANCE_GATE_FILE;
    process.env.MAINTENANCE_GATE_FILE = gateFile;
    try {
      const [u, a] = await setup.db.insert(user).values([
        { name: "Maint User", email: `maint-u-${randomUUID()}@example.test`, role: "user", emailVerified: true },
        { name: "Maint Admin", email: `maint-a-${randomUUID()}@example.test`, role: "admin", emailVerified: true },
      ]).returning();
      const regular: NonNullable<MockSessionAccount> = { ...u!, locale: "en" };
      const admin: NonNullable<MockSessionAccount> = { ...a!, locale: "en" };

      const id = randomUUID();
      const checks: Array<{ name: string; role: "user" | "admin" | "guest"; run: () => Promise<Response> }> = [
        { name: "POST /tickets", role: "user", run: async () => (await import("@/app/api/v1/tickets/route")).POST(jsonRequest("/api/v1/tickets", { body: {} })) },
        { name: "PATCH /tickets/[ticketId]", role: "user", run: async () => (await import("@/app/api/v1/tickets/[ticketId]/route")).PATCH(jsonRequest(`/api/v1/tickets/${id}`, { method: "PATCH", body: {} }), { params: Promise.resolve({ ticketId: id }) }) },
        { name: "POST /tickets/[ticketId]/messages", role: "user", run: async () => (await import("@/app/api/v1/tickets/[ticketId]/messages/route")).POST(jsonRequest(`/api/v1/tickets/${id}/messages`, { body: {} }), { params: Promise.resolve({ ticketId: id }) }) },
        { name: "PATCH /admin/tickets/[ticketId]", role: "admin", run: async () => (await import("@/app/api/v1/admin/tickets/[ticketId]/route")).PATCH(jsonRequest(`/api/v1/admin/tickets/${id}`, { method: "PATCH", body: {} }), { params: Promise.resolve({ ticketId: id }) }) },
        { name: "POST /admin/tickets/[ticketId]/messages", role: "admin", run: async () => (await import("@/app/api/v1/admin/tickets/[ticketId]/messages/route")).POST(jsonRequest(`/api/v1/admin/tickets/${id}/messages`, { body: {} }), { params: Promise.resolve({ ticketId: id }) }) },
        { name: "PATCH /me", role: "user", run: async () => (await import("@/app/api/v1/me/route")).PATCH(jsonRequest("/api/v1/me", { method: "PATCH", body: {} })) },
        { name: "POST /me/password", role: "user", run: async () => (await import("@/app/api/v1/me/password/route")).POST(jsonRequest("/api/v1/me/password", { body: {} })) },
        { name: "POST /support/chat", role: "guest", run: async () => (await import("@/app/api/v1/support/chat/route")).POST(jsonRequest("/api/v1/support/chat", { body: { message: "hi" } })) },
        { name: "POST /auth/email-verification/resend", role: "guest", run: async () => (await import("@/app/api/v1/auth/email-verification/resend/route")).POST(jsonRequest("/api/v1/auth/email-verification/resend", { body: {} })) },
        { name: "POST /auth/email-verification/verify", role: "guest", run: async () => (await import("@/app/api/v1/auth/email-verification/verify/route")).POST(jsonRequest("/api/v1/auth/email-verification/verify", { body: {} })) },
        { name: "POST /api/auth/sign-in/email", role: "guest", run: async () => (await import("@/app/api/auth/[...all]/route")).POST(jsonRequest("/api/auth/sign-in/email", { body: {} })) },
      ];

      for (const check of checks) {
        state.account = check.role === "admin" ? admin : check.role === "user" ? regular : null;
        const res = await check.run();
        expect(res.status, check.name).toBe(503);
        const body = (await res.json()) as { error?: { code?: string } };
        expect(body.error?.code, check.name).toBe("MAINTENANCE");
      }
    } finally {
      if (prevGate === undefined) delete process.env.MAINTENANCE_GATE_FILE;
      else process.env.MAINTENANCE_GATE_FILE = prevGate;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
