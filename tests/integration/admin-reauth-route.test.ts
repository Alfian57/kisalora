import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { account as authAccount, user } from "@/db/schema";
import { ADMIN_REAUTH_COOKIE_NAME } from "@/lib/auth/admin-reauth";
import { startTestDatabase } from "./database";
import { jsonRequest, stubTestOrigin } from "./http-harness";

const reauthState = vi.hoisted(() => ({
  db: null as Database | null,
  session: null as null | {
    user: { id: string; emailVerified: boolean; role: string; mustChangePassword?: boolean };
    session: { id: string; createdAt: Date };
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!reauthState.db) throw new Error("Test database not started.");
    return reauthState.db;
  },
}));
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
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => reauthState.session,
    },
  }),
}));

import { POST } from "@/app/api/v1/admin/reauth/route";

describe("POST /api/v1/admin/reauth route contract (TEST-P0-4 integration)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminId: string;
  let oauthAdminId: string;
  const ADMIN_PASS = "Sup3rS3cretAdminPass!";

  beforeAll(async () => {
    setup = await startTestDatabase();
    reauthState.db = setup.db;
    stubTestOrigin();

    const [credAdmin, oauthAdmin] = await setup.db
      .insert(user)
      .values([
        { name: "Cred Admin", email: "reauth-cred@example.test", role: "admin", emailVerified: true },
        { name: "OAuth Admin", email: "reauth-oauth@example.test", role: "admin", emailVerified: true },
      ])
      .returning({ id: user.id });
    adminId = credAdmin!.id;
    oauthAdminId = oauthAdmin!.id;

    const hash = await hashPassword(ADMIN_PASS);
    await setup.db.insert(authAccount).values({
      accountId: adminId,
      providerId: "credential",
      userId: adminId,
      password: hash,
    });
  });

  beforeEach(() => {
    reauthState.session = {
      user: { id: adminId, emailVerified: true, role: "admin", mustChangePassword: false },
      session: { id: "sess-cred-1", createdAt: new Date() },
    };
  });

  afterAll(async () => {
    reauthState.db = null;
    await setup?.close();
  });

  it("rejects empty/wrong password with 401 and issues signed HttpOnly cookie on valid password", async () => {
    const emptyRes = await POST(jsonRequest("/api/v1/admin/reauth", { body: {} }));
    expect(emptyRes.status).toBe(401);

    const wrongRes = await POST(jsonRequest("/api/v1/admin/reauth", { body: { password: "WrongPassword!" } }));
    expect(wrongRes.status).toBe(401);

    const okRes = await POST(jsonRequest("/api/v1/admin/reauth", { body: { password: ADMIN_PASS } }));
    expect(okRes.status).toBe(200);
    const setCookie = okRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${ADMIN_REAUTH_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(await okRes.json()).toMatchObject({ data: { verified: true, ttlSeconds: 900 } });
  });

  it("allows recent OAuth-only admin session and rejects stale OAuth-only session (>15m)", async () => {
    reauthState.session = {
      user: { id: oauthAdminId, emailVerified: true, role: "admin", mustChangePassword: false },
      session: { id: "sess-oauth-fresh", createdAt: new Date() },
    };
    const freshRes = await POST(jsonRequest("/api/v1/admin/reauth", { body: {} }));
    expect(freshRes.status).toBe(200);

    reauthState.session = {
      user: { id: oauthAdminId, emailVerified: true, role: "admin", mustChangePassword: false },
      session: { id: "sess-oauth-stale", createdAt: new Date(Date.now() - 20 * 60_000) },
    };
    const staleRes = await POST(jsonRequest("/api/v1/admin/reauth", { body: {} }));
    expect(staleRes.status).toBe(401);
  });
});
