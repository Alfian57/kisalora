import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; emailVerified: boolean; mustChangePassword: boolean } },
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: <T>(callback: T) => callback }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`redirect:${path}`); },
}));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ api: { getSession: async () => state.session } }),
}));

import { requireAccount, requireApiAccount } from "@/lib/auth/session";

describe("password-change session gate", () => {
  beforeEach(() => {
    state.session = { user: { id: "seed-user", emailVerified: true, mustChangePassword: true } };
  });

  it("redirects protected pages to the required password dialog", async () => {
    await expect(requireAccount("id")).rejects.toThrow("redirect:/id/change-password");
  });

  it("denies protected APIs while the seed password is still required", async () => {
    await expect(requireApiAccount()).rejects.toMatchObject({
      status: 403,
      code: "PASSWORD_CHANGE_REQUIRED",
    });
  });

  it("restores access after the account flag is cleared", async () => {
    if (!state.session) throw new Error("Expected an authenticated session.");
    state.session.user.mustChangePassword = false;
    await expect(requireApiAccount()).resolves.toMatchObject({ id: "seed-user" });
  });
});
