import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: null as null | { user: {
    id: string; emailVerified: boolean; mustChangePassword: boolean; role: "user" | "admin";
  } },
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

import { requireAccount, requireAdminAccount, requireApiAccount, requireApiAdminAccount } from "@/lib/auth/session";

describe("password-change session gate", () => {
  beforeEach(() => {
    state.session = { user: { id: "seed-user", emailVerified: true, mustChangePassword: true, role: "user" } };
  });

  it("routes forced user password changes through the Studio shell", async () => {
    await expect(requireAccount("id")).rejects.toThrow("redirect:/id/studio");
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

  it("routes admins away from Studio pages and denies Studio APIs", async () => {
    if (!state.session) throw new Error("Expected an authenticated session.");
    state.session.user.mustChangePassword = false;
    state.session.user.role = "admin";
    await expect(requireAccount("id")).rejects.toThrow("redirect:/id/admin");
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("allows only admins into admin pages and APIs", async () => {
    if (!state.session) throw new Error("Expected an authenticated session.");
    state.session.user.mustChangePassword = false;
    state.session.user.role = "admin";
    await expect(requireAdminAccount("en")).resolves.toMatchObject({ id: "seed-user", role: "admin" });
    await expect(requireApiAdminAccount()).resolves.toMatchObject({ id: "seed-user", role: "admin" });

    state.session.user.role = "user";
    await expect(requireAdminAccount("en")).rejects.toThrow("redirect:/en/studio");
    await expect(requireApiAdminAccount()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("allows forced admin password rotation only through the admin shell", async () => {
    if (!state.session) throw new Error("Expected an authenticated session.");
    state.session.user.role = "admin";
    await expect(requireAdminAccount("id")).resolves.toMatchObject({ id: "seed-user", mustChangePassword: true });
    await expect(requireApiAdminAccount()).rejects.toMatchObject({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
  });
});
