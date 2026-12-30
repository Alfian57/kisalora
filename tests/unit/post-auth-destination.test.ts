import { describe, expect, it, vi } from "vitest";
import {
  isOnboardingDestination,
  isStudioHubDestination,
  mergeResponseCookies,
  resolvePostAuthDestination,
  sanitizePostAuthCallback,
  type PostAuthDestinationDeps,
} from "@/lib/auth/post-auth-destination";

function makeDeps(overrides?: Partial<PostAuthDestinationDeps>): PostAuthDestinationDeps {
  return {
    hasActiveBan: vi.fn(async () => false),
    readOnboarding: vi.fn(async () => ({ completed: false, seeded: false, hasProject: false })),
    ...overrides,
  };
}

describe("lib/auth/post-auth-destination.ts", () => {
  it("sanitizes post-auth callback URLs strictly within the active locale", () => {
    expect(sanitizePostAuthCallback("/id/studio/billing?plan=creator#top", "id")).toBe("/id/studio/billing?plan=creator#top");
    expect(sanitizePostAuthCallback("/en/studio", "id")).toBe("/id/studio");
    expect(sanitizePostAuthCallback("//evil.example/id/studio", "id")).toBe("/id/studio");
    expect(sanitizePostAuthCallback("/id/studio\\evil", "id")).toBe("/id/studio");
    expect(sanitizePostAuthCallback("/id/account-banned?callbackURL=/id/studio", "id")).toBe("/id/studio");
    expect(sanitizePostAuthCallback(null, "en")).toBe("/en/studio");
  });

  it("identifies studio hub and onboarding destinations accurately", () => {
    expect(isStudioHubDestination("/id/studio", "id")).toBe(true);
    expect(isStudioHubDestination("/id/studio?q=test", "id")).toBe(true);
    expect(isStudioHubDestination("/id/studio/favorites", "id")).toBe(true);
    expect(isStudioHubDestination("/id/studio/shared", "id")).toBe(true);
    expect(isStudioHubDestination("/id/studio/archived", "id")).toBe(true);
    expect(isStudioHubDestination("/id/studio/billing?plan=creator", "id")).toBe(false);
    expect(isStudioHubDestination("/id/studio/templates", "id")).toBe(false);
    expect(isOnboardingDestination("/id/onboarding", "id")).toBe(true);
    expect(isOnboardingDestination("/id/onboarding/", "id")).toBe(true);
    expect(isOnboardingDestination("/id/studio", "id")).toBe(false);
  });

  it("merges request cookies with Set-Cookie additions and Max-Age=0 deletions", () => {
    const merged = mergeResponseCookies("NEXT_LOCALE=id; better-auth.state=old", [
      "better-auth.state=; Max-Age=0; Path=/",
      "better-auth.session_token=tok_123; Path=/; HttpOnly; SameSite=Lax",
    ]);
    expect(merged).toBe("NEXT_LOCALE=id; better-auth.session_token=tok_123");
  });

  it("routes admins straight to /{locale}/admin without checking bans or onboarding", async () => {
    const deps = makeDeps();
    const destination = await resolvePostAuthDestination(
      { userId: "u1", role: "admin", mustChangePassword: true, locale: "id", requestedCallback: "/id/studio" },
      deps,
    );
    expect(destination).toBe("/id/admin");
    expect(deps.hasActiveBan).not.toHaveBeenCalled();
    expect(deps.readOnboarding).not.toHaveBeenCalled();
  });

  it("routes actively banned users straight to /{locale}/account-banned even with a public callbackURL", async () => {
    const deps = makeDeps({ hasActiveBan: vi.fn(async () => true) });
    const destination = await resolvePostAuthDestination(
      { userId: "u2", role: "user", mustChangePassword: false, locale: "id", requestedCallback: "/id/creators/gading57" },
      deps,
    );
    expect(destination).toBe("/id/account-banned");
    expect(deps.readOnboarding).not.toHaveBeenCalled();
  });

  it("routes users who must change password straight to /{locale}/studio", async () => {
    const deps = makeDeps();
    const destination = await resolvePostAuthDestination(
      { userId: "u3", role: "user", mustChangePassword: true, locale: "en", requestedCallback: "/en/onboarding" },
      deps,
    );
    expect(destination).toBe("/en/studio");
    expect(deps.readOnboarding).not.toHaveBeenCalled();
  });

  it("routes brand-new users directly to /{locale}/onboarding instead of bouncing through /studio", async () => {
    const deps = makeDeps({
      readOnboarding: vi.fn(async () => ({ completed: false, seeded: false, hasProject: false })),
    });
    const destination = await resolvePostAuthDestination(
      { userId: "u4", role: "user", mustChangePassword: false, locale: "id", requestedCallback: "/id/studio" },
      deps,
    );
    expect(destination).toBe("/id/onboarding");
  });

  it("preserves deep links (billing/templates/creator pages) for brand-new users without forcing onboarding", async () => {
    const deps = makeDeps();
    const billingDest = await resolvePostAuthDestination(
      { userId: "u5", role: "user", mustChangePassword: false, locale: "id", requestedCallback: "/id/studio/billing?plan=creator" },
      deps,
    );
    expect(billingDest).toBe("/id/studio/billing?plan=creator");
    expect(deps.readOnboarding).not.toHaveBeenCalled();
  });

  it("routes already-onboarded users directly to /{locale}/studio even if callbackURL was /{locale}/onboarding", async () => {
    const deps = makeDeps({
      readOnboarding: vi.fn(async () => ({ completed: true, seeded: true, hasProject: true })),
    });
    const studioDest = await resolvePostAuthDestination(
      { userId: "u6", role: "user", mustChangePassword: false, locale: "id", requestedCallback: "/id/studio" },
      deps,
    );
    const onboardingCallbackDest = await resolvePostAuthDestination(
      { userId: "u6", role: "user", mustChangePassword: false, locale: "id", requestedCallback: "/id/onboarding" },
      deps,
    );
    expect(studioDest).toBe("/id/studio");
    expect(onboardingCallbackDest).toBe("/id/studio");
  });

  it("skips onboarding for existing users who already have a project or seeded sample", async () => {
    const deps = makeDeps({
      readOnboarding: vi.fn(async () => ({ completed: false, seeded: false, hasProject: true })),
    });
    const destination = await resolvePostAuthDestination(
      { userId: "u7", role: "user", mustChangePassword: false, locale: "en", requestedCallback: "/en/studio" },
      deps,
    );
    expect(destination).toBe("/en/studio");
  });
});
