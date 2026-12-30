import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { ApiError } from "@/lib/api-error";
import { getAuthConfig } from "@/lib/config";
import { mergeResponseCookies, resolvePostAuthDestination } from "@/lib/auth/post-auth-destination";
import { getAuth } from "@/lib/auth/server";
import { handleCredentialAuth } from "@/lib/auth/verification-flow";
import { createLogger } from "@/lib/logger";
import { assertWritesEnabled } from "@/lib/maintenance";
import { extractHashedClientIp } from "@/lib/net/client-ip";
import { enforceRateLimit } from "@/lib/rate-limit";
import { getActiveAccountBan } from "@/modules/account/moderation";

const log = createLogger("auth");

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

async function rewriteOAuthCallbackRedirect(request: Request, response: Response): Promise<Response> {
  if (response.status < 300 || response.status >= 400) return response;
  const location = response.headers.get("location");
  if (!location) return response;
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length === 0) return response;

  try {
    const appOrigin = new URL(getAuthConfig().url).origin;
    const locationUrl = new URL(location, appOrigin);
    if (locationUrl.origin !== appOrigin) return response;
    if (locationUrl.searchParams.has("error")) return response;

    const firstSegment = locationUrl.pathname.split("/").filter(Boolean)[0];
    if (!hasLocale(routing.locales, firstSegment)) return response;
    const locale = firstSegment;

    const combinedCookie = mergeResponseCookies(request.headers.get("cookie"), setCookies);
    if (!combinedCookie) return response;

    const session = await getAuth().api.getSession({
      headers: new Headers({ cookie: combinedCookie }),
      query: { disableCookieCache: true },
    });
    if (!session?.user?.emailVerified) return response;

    const requestedCallback = locationUrl.pathname === `/${locale}/account-banned`
      ? locationUrl.searchParams.get("callbackURL")
      : locationUrl.pathname + locationUrl.search + locationUrl.hash;

    const destination = await resolvePostAuthDestination({
      userId: session.user.id,
      role: session.user.role ?? "user",
      mustChangePassword: Boolean(session.user.mustChangePassword),
      locale,
      requestedCallback,
    });

    const headers = new Headers(response.headers);
    headers.set("location", destination);
    return new Response(null, { status: response.status, headers });
  } catch (err) {
    log.warn("Failed to resolve direct OAuth post-auth destination; falling back to default redirect", {
      error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
    });
    return response;
  }
}

export async function GET(request: Request) {
  const isOAuthCallback = new URL(request.url).pathname.startsWith("/api/auth/callback/");
  if (isOAuthCallback) {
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
  const response = await getAuth().handler(request);
  if (isOAuthCallback) {
    return rewriteOAuthCallbackRedirect(request, response);
  }
  return response;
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
