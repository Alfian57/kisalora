import { ApiError } from "@/lib/api-error";
import { getAuth } from "@/lib/auth/server";
import { handleCredentialAuth } from "@/lib/auth/verification-flow";
import { assertWritesEnabled } from "@/lib/maintenance";
import { extractHashedClientIp } from "@/lib/net/client-ip";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getActiveAccountBan } from "@/modules/account/moderation";

function authErrorResponse(error: ApiError) {
  const headers: Record<string, string> = { "Cache-Control": "private, no-store" };
  if (error.retryAfter) headers["Retry-After"] = String(error.retryAfter);
  return Response.json(
    { error: { code: error.code, messageKey: error.messageKey } },
    { status: error.status, headers },
  );
}

const PASSWORD_RESET_PATH = "/api/auth/request-password-reset";

// Banned accounts keep a verified session solely for the appeal flow and sign-out.
const unrestrictedAuthPaths = new Set([
  "/get-session", "/sign-out", "/sign-in/email", "/sign-in/social", "/sign-up/email",
  "/request-password-reset", "/reset-password", "/reset-password/",
]);

async function checkRestrictedAuthAccess(request: Request) {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "").replace(/\/+$/, "");
  if (unrestrictedAuthPaths.has(path) || path.startsWith("/callback/") || path.startsWith("/reset-password/")) return;
  const current = await getAuth().api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
  if (current?.user.role === "user" && await getActiveAccountBan(current.user.id)) {
    throw new ApiError(403, "ACCOUNT_BANNED", "errors.accountBanned");
  }
}

async function enforcePasswordResetIpLimit(request: Request) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if (path !== PASSWORD_RESET_PATH) return;
  const hashedIp = extractHashedClientIp(request.headers, "auth-password-reset");
  await enforceRateLimit({
    key: `auth:pwd-reset:ip:1m:${hashedIp}`,
    max: 5,
    windowSeconds: 60,
  });
  await enforceRateLimit({
    key: `auth:pwd-reset:ip:1h:${hashedIp}`,
    max: 20,
    windowSeconds: 3600,
  });
}

export async function GET(request: Request) {
  if (new URL(request.url).pathname.startsWith("/api/auth/callback/")) {
    try {
      await assertWritesEnabled();
    } catch (error) {
      if (error instanceof ApiError) return authErrorResponse(error);
      throw error;
    }
  }
  try {
    await checkRestrictedAuthAccess(request);
  } catch (error) {
    if (error instanceof ApiError) return authErrorResponse(error);
    throw error;
  }
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  try {
    await assertWritesEnabled();
    await checkRestrictedAuthAccess(request);
    await enforcePasswordResetIpLimit(request);
  } catch (error) {
    if (error instanceof ApiError) return authErrorResponse(error);
    throw error;
  }
  return handleCredentialAuth(request);
}
