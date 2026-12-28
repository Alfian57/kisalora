import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { and, desc, eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { getDatabase } from "@/db/client";
import { account as authAccount, session as authSession } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig } from "@/lib/config";
import { getAuth } from "./server";

export const ADMIN_REAUTH_COOKIE_NAME = "kisalora_admin_reauth";
export const ADMIN_REAUTH_TTL_SECONDS = 15 * 60; // 15 minutes

function signingKey(): Buffer {
  const { secret } = getAuthConfig();
  return Buffer.from(`kisalora:admin-reauth-v1:${secret}`, "utf8");
}

function signToken(payload: string): string {
  return createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export function createAdminReauthCookieValue(userId: string, sessionId: string, now = Date.now()): string {
  const expiresAt = now + ADMIN_REAUTH_TTL_SECONDS * 1000;
  const payload = `${userId}.${sessionId}.${expiresAt}`;
  const sig = signToken(payload);
  return `${payload}.${sig}`;
}

export function verifyAdminReauthCookieValue(
  cookieValue: string | undefined,
  expectedUserId: string,
  expectedSessionId: string,
  now = Date.now(),
): boolean {
  if (!cookieValue) return false;
  const parts = cookieValue.split(".");
  if (parts.length !== 4) return false;
  const [userId, sessionId, expiresRaw, sig] = parts;
  if (!userId || !sessionId || !expiresRaw || !sig) return false;
  if (userId !== expectedUserId || sessionId !== expectedSessionId) return false;
  const expiresAt = Number(expiresRaw);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;

  const expectedSig = signToken(`${userId}.${sessionId}.${expiresRaw}`);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function getCurrentAdminSession() {
  const requestHeaders = await headers();
  const current = await getAuth().api.getSession({
    headers: requestHeaders,
    query: { disableCookieCache: true },
  });
  if (!current?.user.emailVerified || current.user.role !== "admin" || !current.session?.id) {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
  if (current.user.mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
  }
  return { userId: current.user.id, sessionId: current.session.id, sessionCreatedAt: current.session.createdAt };
}

export async function isAdminReauthActive(): Promise<{
  verified: boolean;
  ttlSeconds: number;
}> {
  const current = await getCurrentAdminSession();
  const store = await cookies();
  const token = store.get(ADMIN_REAUTH_COOKIE_NAME)?.value;
  const verified = verifyAdminReauthCookieValue(token, current.userId, current.sessionId);
  return { verified, ttlSeconds: ADMIN_REAUTH_TTL_SECONDS };
}

export async function requireAdminReauth(): Promise<{ userId: string; sessionId: string }> {
  const current = await getCurrentAdminSession();
  const store = await cookies();
  const token = store.get(ADMIN_REAUTH_COOKIE_NAME)?.value;
  if (!verifyAdminReauthCookieValue(token, current.userId, current.sessionId)) {
    throw new ApiError(403, "ADMIN_REAUTH_REQUIRED", "errors.adminReauthRequired");
  }
  return { userId: current.userId, sessionId: current.sessionId };
}

/**
 * Verifies the admin's password (or recent <=15m session for OAuth-only admin accounts)
 * and issues a signed HTTP-only step-up cookie bound to (userId, sessionId).
 */
export async function verifyAndIssueAdminReauth(password?: string): Promise<{
  cookieValue: string;
  secure: boolean;
  maxAge: number;
}> {
  const current = await getCurrentAdminSession();
  const db = getDatabase();

  const [credential] = await db
    .select({ password: authAccount.password })
    .from(authAccount)
    .where(and(eq(authAccount.userId, current.userId), eq(authAccount.providerId, "credential")))
    .limit(1);

  if (credential?.password) {
    if (!password || password.length < 1) {
      throw new ApiError(401, "REAUTH_REQUIRED", "errors.reauthRequired");
    }
    const valid = await verifyPassword({ hash: credential.password, password });
    if (!valid) {
      throw new ApiError(401, "INVALID_PASSWORD", "errors.invalidPassword");
    }
  } else {
    const [latestSession] = await db
      .select({ createdAt: authSession.createdAt })
      .from(authSession)
      .where(eq(authSession.userId, current.userId))
      .orderBy(desc(authSession.createdAt))
      .limit(1);
    if (latestSession && Date.now() - latestSession.createdAt.getTime() > ADMIN_REAUTH_TTL_SECONDS * 1000) {
      throw new ApiError(401, "REAUTH_REQUIRED", "errors.reauthRequired");
    }
  }

  const cookieValue = createAdminReauthCookieValue(current.userId, current.sessionId);
  const { url } = getAuthConfig();
  return {
    cookieValue,
    secure: url.startsWith("https://"),
    maxAge: ADMIN_REAUTH_TTL_SECONDS,
  };
}
