import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: new Map<string, string>(),
  session: null as null | {
    user: { id: string; emailVerified: boolean; role: string; mustChangePassword?: boolean };
    session: { id: string; createdAt: Date };
  },
}));

vi.mock("next/headers", () => ({
  headers: async () => state.headers,
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
  }),
}));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => state.session,
    },
  }),
}));

import {
  ADMIN_REAUTH_COOKIE_NAME,
  ADMIN_REAUTH_TTL_SECONDS,
  createAdminReauthCookieValue,
  isAdminReauthActive,
  requireAdminReauth,
  verifyAdminReauthCookieValue,
} from "@/lib/auth/admin-reauth";

describe("admin-reauth cookie verification & guards (TEST-P0-4 unit)", () => {
  const prevSecret = process.env.BETTER_AUTH_SECRET;
  const prevUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.BETTER_AUTH_SECRET = "test-secret-key-with-at-least-32-chars-1234";
    process.env.APP_URL = "http://localhost:3000";
    state.cookies.clear();
    state.session = {
      user: { id: "admin-1", emailVerified: true, role: "admin", mustChangePassword: false },
      session: { id: "sess-1", createdAt: new Date() },
    };
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = prevSecret;
    if (prevUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevUrl;
  });

  it("verifies valid HMAC cookie and rejects tampered, expired, mismatched, or malformed values", () => {
    const now = 1_700_000_000_000;
    const token = createAdminReauthCookieValue("admin-1", "sess-1", now);

    expect(verifyAdminReauthCookieValue(token, "admin-1", "sess-1", now)).toBe(true);
    expect(verifyAdminReauthCookieValue(token, "admin-1", "sess-1", now + ADMIN_REAUTH_TTL_SECONDS * 1000 - 1)).toBe(true);
    // Exact expiry boundary must be rejected
    expect(verifyAdminReauthCookieValue(token, "admin-1", "sess-1", now + ADMIN_REAUTH_TTL_SECONDS * 1000)).toBe(false);
    // Wrong user or session
    expect(verifyAdminReauthCookieValue(token, "admin-2", "sess-1", now)).toBe(false);
    expect(verifyAdminReauthCookieValue(token, "admin-1", "sess-2", now)).toBe(false);
    // Tampered signature
    expect(verifyAdminReauthCookieValue(`${token}x`, "admin-1", "sess-1", now)).toBe(false);
    const parts = token.split(".");
    const flipped = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]!.slice(0, -1)}${parts[3]!.endsWith("a") ? "b" : "a"}`;
    expect(verifyAdminReauthCookieValue(flipped, "admin-1", "sess-1", now)).toBe(false);
    // Malformed / missing / non-integer timestamp
    expect(verifyAdminReauthCookieValue(undefined, "admin-1", "sess-1", now)).toBe(false);
    expect(verifyAdminReauthCookieValue("a.b.c", "admin-1", "sess-1", now)).toBe(false);
    expect(verifyAdminReauthCookieValue("admin-1.sess-1.123.5.sig", "admin-1", "sess-1", now)).toBe(false);
    expect(verifyAdminReauthCookieValue("admin-1.sess-1.abc.sig", "admin-1", "sess-1", now)).toBe(false);
    expect(verifyAdminReauthCookieValue("admin-1.sess-1..sig", "admin-1", "sess-1", now)).toBe(false);
  });

  it("enforces admin role, email verification, and mustChangePassword in requireAdminReauth and isAdminReauthActive", async () => {
    // Missing cookie -> isAdminReauthActive returns false, requireAdminReauth throws 403 ADMIN_REAUTH_REQUIRED
    await expect(isAdminReauthActive()).resolves.toEqual({ verified: false, ttlSeconds: ADMIN_REAUTH_TTL_SECONDS });
    await expect(requireAdminReauth()).rejects.toMatchObject({ status: 403, code: "ADMIN_REAUTH_REQUIRED" });

    // Valid cookie -> passes
    state.cookies.set(ADMIN_REAUTH_COOKIE_NAME, createAdminReauthCookieValue("admin-1", "sess-1"));
    await expect(isAdminReauthActive()).resolves.toEqual({ verified: true, ttlSeconds: ADMIN_REAUTH_TTL_SECONDS });
    await expect(requireAdminReauth()).resolves.toEqual({ userId: "admin-1", sessionId: "sess-1" });

    // mustChangePassword -> 403 PASSWORD_CHANGE_REQUIRED
    state.session!.user.mustChangePassword = true;
    await expect(requireAdminReauth()).rejects.toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });

    // Non-admin -> 403 FORBIDDEN
    state.session!.user.mustChangePassword = false;
    state.session!.user.role = "user";
    await expect(requireAdminReauth()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    // Unverified admin -> 403 FORBIDDEN
    state.session!.user.role = "admin";
    state.session!.user.emailVerified = false;
    await expect(requireAdminReauth()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });
});
