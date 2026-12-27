import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  headers: vi.fn(async () => new Headers()),
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  credentialRow: null as { id: string } | null,
  requireSameOrigin: vi.fn(),
  assertWritesEnabled: vi.fn(async () => undefined),
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ api: { getSession: mocks.getSession } }),
}));
vi.mock("@/db/client", () => ({
  getDatabase: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (mocks.credentialRow ? [mocks.credentialRow] : []),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>();
  return { ...actual, requireSameOrigin: mocks.requireSameOrigin };
});
vi.mock("@/lib/maintenance", () => ({
  assertWritesEnabled: mocks.assertWritesEnabled,
}));

import { accountMutation, adminMutation } from "@/lib/auth/api";
import {
  accountCanChangePassword,
  getAccount,
  requireAccount,
  requireAdminAccount,
  requireApiAccount,
  requireApiAdminAccount,
  requireAuthenticatedAccount,
} from "@/lib/auth/session";

describe("auth session gate (B-10, T-4)", () => {
  beforeEach(() => {
    mocks.getSession.mockReset();
    mocks.headers.mockReset().mockResolvedValue(new Headers());
    mocks.redirect.mockClear();
    mocks.credentialRow = null;
  });

  it("always calls Better Auth getSession with disableCookieCache: true", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(getAccount()).resolves.toBeNull();
    expect(mocks.getSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } }),
    );
  });

  it("rejects null sessions and unverified emails cleanly", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });

    mocks.getSession.mockResolvedValueOnce({
      user: { id: "u1", name: "Unverified", email: "u@example.test", emailVerified: false, locale: "en", role: "user" },
    });
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });

    mocks.getSession.mockResolvedValueOnce({
      user: { id: "u1", name: "Unverified", email: "u@example.test", emailVerified: false, locale: "en", role: "user" },
    });
    await expect(requireAuthenticatedAccount("en")).rejects.toThrow("NEXT_REDIRECT");
  });

  it("enforces mustChangePassword on requireApiAccount and requireApiAdminAccount", async () => {
    mocks.getSession.mockResolvedValue({
      user: {
        id: "a1", name: "Admin", email: "a@example.test", emailVerified: true,
        locale: "en", role: "admin", mustChangePassword: true,
      },
    });
    const acct = await requireAuthenticatedAccount("en");
    expect(acct.mustChangePassword).toBe(true);
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
    await expect(requireApiAdminAccount()).rejects.toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
  });

  it("denies non-admin users from requireApiAdminAccount and admins from requireApiAccount", async () => {
    mocks.getSession.mockResolvedValueOnce({
      user: { id: "u2", name: "User", email: "u2@example.test", emailVerified: true, locale: "en", role: "user", mustChangePassword: false },
    });
    await expect(requireApiAdminAccount()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    mocks.getSession.mockResolvedValueOnce({
      user: { id: "a2", name: "Admin", email: "a2@example.test", emailVerified: true, locale: "en", role: "admin", mustChangePassword: false },
    });
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("validates callbackURL destinations when redirecting unauthenticated users", async () => {
    const cases: Array<[string | null, string]> = [
      [null, "/en/sign-in"],
      ["/en/studio", "/en/sign-in?callbackURL=%2Fen%2Fstudio"],
      ["/en/studio/universes/new", "/en/sign-in?callbackURL=%2Fen%2Fstudio%2Funiverses%2Fnew"],
      ["/en/studio?view=archived", "/en/sign-in?callbackURL=%2Fen%2Fstudio%3Fview%3Darchived"],
      ["/id/studio", "/en/sign-in"],
      ["/en/studio\\evil", "/en/sign-in"],
      ["https://evil.example/en/studio", "/en/sign-in"],
    ];
    for (const [destination, expected] of cases) {
      mocks.getSession.mockResolvedValueOnce(null);
      mocks.headers.mockResolvedValue(
        destination ? new Headers({ "x-kisalora-studio-destination": destination }) : new Headers(),
      );
      await expect(requireAuthenticatedAccount("en")).rejects.toThrow(`NEXT_REDIRECT:${expected}`);
    }
  });

  it("enforces role and password-change redirects on requireAccount and requireAdminAccount", async () => {
    const regularUser = {
      id: "u-ok", name: "User", email: "u@example.test", emailVerified: true,
      locale: "en", role: "user", mustChangePassword: false,
    };
    const restrictedUser = { ...regularUser, mustChangePassword: true };
    const adminUser = { ...regularUser, id: "a-ok", role: "admin" };

    mocks.getSession.mockResolvedValueOnce({ user: adminUser });
    await expect(requireAccount("en")).rejects.toThrow("NEXT_REDIRECT:/en/admin");

    mocks.getSession.mockResolvedValueOnce({ user: restrictedUser });
    await expect(requireAccount("en")).rejects.toThrow("NEXT_REDIRECT:/en/studio");

    mocks.getSession.mockResolvedValueOnce({ user: regularUser });
    await expect(requireAccount("en")).resolves.toMatchObject({ id: "u-ok" });

    mocks.getSession.mockResolvedValueOnce({ user: regularUser });
    await expect(requireAdminAccount("en")).rejects.toThrow("NEXT_REDIRECT:/en/studio");

    mocks.getSession.mockResolvedValueOnce({ user: adminUser });
    await expect(requireAdminAccount("en")).resolves.toMatchObject({ id: "a-ok" });

    mocks.getSession.mockResolvedValueOnce(null);
    await expect(requireApiAdminAccount()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
  });

  it("checks credential password availability via accountCanChangePassword", async () => {
    mocks.credentialRow = { id: "cred-1" };
    await expect(accountCanChangePassword("u1")).resolves.toBe(true);
    mocks.credentialRow = null;
    await expect(accountCanChangePassword("u1")).resolves.toBe(false);
  });

  it("B-10: lists /update-user in Better Auth disabledPaths", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/auth/server.ts", "utf8");
    expect(src).toContain('"/update-user"');
  });

  it("T-5: accountMutation and adminMutation enforce origin, maintenance gate, and role session checks", async () => {
    const { ApiError } = await import("@/lib/api-error");
    mocks.requireSameOrigin.mockReset();
    mocks.assertWritesEnabled.mockReset();
    mocks.assertWritesEnabled.mockResolvedValue(undefined);

    const req = new Request("http://127.0.0.1:3107/api/v1/test", { method: "POST" });

    // Origin rejected before maintenance or auth
    mocks.requireSameOrigin.mockImplementationOnce(() => {
      throw new ApiError(403, "ORIGIN_FORBIDDEN", "errors.originForbidden");
    });
    const originRes = await accountMutation(req, async () => ({ ok: true }));
    expect(originRes.status).toBe(403);
    expect(mocks.assertWritesEnabled).not.toHaveBeenCalled();

    // Maintenance gate blocks writes with 503
    mocks.assertWritesEnabled.mockRejectedValueOnce(new ApiError(503, "MAINTENANCE", "errors.maintenance"));
    const maintRes = await accountMutation(req, async () => ({ ok: true }));
    expect(maintRes.status).toBe(503);

    // Valid user succeeds on accountMutation with custom status
    mocks.getSession.mockResolvedValueOnce({
      user: { id: "u-ok", name: "Ok", email: "ok@example.test", emailVerified: true, role: "user", mustChangePassword: false, locale: "en" },
    });
    const userRes = await accountMutation(req, async (ownerId) => ({ ownerId }), 201);
    expect(userRes.status).toBe(201);
    expect(await userRes.json()).toMatchObject({ data: { ownerId: "u-ok" } });

    // Regular user denied on adminMutation
    mocks.getSession.mockResolvedValueOnce({
      user: { id: "u-ok", name: "Ok", email: "ok@example.test", emailVerified: true, role: "user", mustChangePassword: false, locale: "en" },
    });
    const forbiddenAdminRes = await adminMutation(req, async (adminId) => ({ adminId }));
    expect(forbiddenAdminRes.status).toBe(403);

    // Admin succeeds on adminMutation
    mocks.getSession.mockResolvedValueOnce({
      user: { id: "a-ok", name: "Admin", email: "a@example.test", emailVerified: true, role: "admin", mustChangePassword: false, locale: "en" },
    });
    const adminRes = await adminMutation(req, async (adminId) => ({ adminId }), 202);
    expect(adminRes.status).toBe(202);
    expect(await adminRes.json()).toMatchObject({ data: { adminId: "a-ok" } });
  });
});
