import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { universes, user } from "@/db/schema";
import type { Locale } from "@/i18n/routing";
import { getActiveAccountBan } from "@/modules/account/moderation";

const STUDIO_HUB_SUFFIXES = new Set(["", "/favorites", "/shared", "/archived"]);

export function sanitizePostAuthCallback(
  rawCallback: string | null | undefined,
  locale: Locale,
): string {
  const fallback = `/${locale}/studio`;
  if (
    !rawCallback
    || !rawCallback.startsWith(`/${locale}/`)
    || rawCallback.startsWith("//")
    || rawCallback.includes("\\")
  ) {
    return fallback;
  }
  try {
    const candidate = new URL(rawCallback, "https://kisalora.invalid");
    if (candidate.origin !== "https://kisalora.invalid") return fallback;
    if (!candidate.pathname.startsWith(`/${locale}/`)) return fallback;
    if (candidate.pathname === `/${locale}/account-banned`) return fallback;
    return candidate.pathname + candidate.search + candidate.hash;
  } catch {
    return fallback;
  }
}

export function isStudioHubDestination(pathWithQuery: string, locale: Locale): boolean {
  try {
    const url = new URL(pathWithQuery, "https://kisalora.invalid");
    const prefix = `/${locale}/studio`;
    if (url.pathname === prefix) return true;
    if (!url.pathname.startsWith(`${prefix}/`)) return false;
    const suffix = url.pathname.slice(prefix.length).replace(/\/+$/, "");
    return STUDIO_HUB_SUFFIXES.has(suffix);
  } catch {
    return false;
  }
}

export function isOnboardingDestination(pathWithQuery: string, locale: Locale): boolean {
  try {
    const url = new URL(pathWithQuery, "https://kisalora.invalid");
    return url.pathname.replace(/\/+$/, "") === `/${locale}/onboarding`;
  } catch {
    return false;
  }
}

export function mergeResponseCookies(
  requestCookieHeader: string | null,
  setCookieHeaders: readonly string[],
): string {
  const jar = new Map<string, string>();
  if (requestCookieHeader) {
    for (const part of requestCookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name) jar.set(name, value);
    }
  }
  for (const header of setCookieHeaders) {
    const segments = header.split(";");
    const first = segments[0] ?? "";
    const idx = first.indexOf("=");
    if (idx <= 0) continue;
    const name = first.slice(0, idx).trim();
    const value = first.slice(idx + 1).trim();
    if (!name) continue;
    const attrs = segments.slice(1).map((segment) => segment.trim().toLowerCase());
    const expired = attrs.some((attr) => {
      if (!attr.startsWith("max-age=")) return false;
      const seconds = Number(attr.slice("max-age=".length));
      return Number.isFinite(seconds) && seconds <= 0;
    });
    if (expired || value === "") {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return Array.from(jar.entries(), ([name, value]) => `${name}=${value}`).join("; ");
}

export type OnboardingSnapshot = {
  completed: boolean;
  seeded: boolean;
  hasProject: boolean;
};

export async function readOnboardingSnapshot(userId: string): Promise<OnboardingSnapshot> {
  const db = getDatabase();
  const [[onboarding], [existing]] = await Promise.all([
    db
      .select({
        completed: user.onboardingCompletedAt,
        seeded: user.sampleProjectSeededAt,
      })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1),
    db
      .select({ id: universes.id })
      .from(universes)
      .where(and(eq(universes.ownerUserId, userId), isNull(universes.deletedAt)))
      .limit(1),
  ]);
  return {
    completed: Boolean(onboarding?.completed),
    seeded: Boolean(onboarding?.seeded),
    hasProject: Boolean(existing),
  };
}

export async function needsStudioOnboarding(userId: string): Promise<boolean> {
  const snapshot = await readOnboardingSnapshot(userId);
  return !snapshot.completed && !snapshot.seeded && !snapshot.hasProject;
}

export type PostAuthDestinationParams = {
  userId: string;
  role: string;
  mustChangePassword: boolean;
  locale: Locale;
  requestedCallback?: string | null;
};

export type PostAuthDestinationDeps = {
  hasActiveBan: (userId: string) => Promise<boolean>;
  readOnboarding: (userId: string) => Promise<OnboardingSnapshot>;
};

const defaultDeps: PostAuthDestinationDeps = {
  hasActiveBan: async (userId) => Boolean(await getActiveAccountBan(userId)),
  readOnboarding: readOnboardingSnapshot,
};

export async function resolvePostAuthDestination(
  params: PostAuthDestinationParams,
  deps: PostAuthDestinationDeps = defaultDeps,
): Promise<string> {
  const { userId, role, mustChangePassword, locale, requestedCallback } = params;

  if (role === "admin") {
    return `/${locale}/admin`;
  }

  if (role === "user" && await deps.hasActiveBan(userId)) {
    return `/${locale}/account-banned`;
  }

  if (mustChangePassword) {
    return `/${locale}/studio`;
  }

  const target = sanitizePostAuthCallback(requestedCallback, locale);
  const targetsStudioHub = isStudioHubDestination(target, locale);
  const targetsOnboarding = isOnboardingDestination(target, locale);

  if (!targetsStudioHub && !targetsOnboarding) {
    return target;
  }

  const snapshot = await deps.readOnboarding(userId);

  if (targetsOnboarding) {
    return snapshot.completed ? `/${locale}/studio` : target;
  }

  if (!snapshot.completed && !snapshot.seeded && !snapshot.hasProject) {
    return `/${locale}/onboarding`;
  }

  return target;
}
