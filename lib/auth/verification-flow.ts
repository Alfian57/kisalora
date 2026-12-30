import "server-only";
import { isIP } from "node:net";
import { symmetricDecodeJWT, symmetricEncodeJWT } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { routing, type Locale } from "@/i18n/routing";
import { getAuthConfig } from "@/lib/config";
import { ApiError, readJson } from "@/lib/http";
import { sendAuthMail } from "./mail";
import { resolvePostAuthDestination } from "./post-auth-destination";
import { getAuth } from "./server";
import { releaseVerificationMailCooldown, resendAvailableAt, reserveVerificationMail } from "./verification-limits";

const lifetime = 1800;
const purpose = "kisalora-email-verification";
const pendingSchema = z.object({
  id: z.uuid(),
  email: z.email().max(254),
  locale: z.enum(routing.locales),
  destination: z.string().max(2048),
});
const credentialInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  callbackURL: z.string().max(2048).optional(),
});
const signUpResult = z.object({ user: z.object({ id: z.uuid() }) });
const signInResult = z.object({
  user: z.object({
    id: z.uuid(),
    role: z.string().optional(),
    mustChangePassword: z.boolean().optional(),
  }),
});
const authError = z.object({ code: z.string() });

type Pending = z.infer<typeof pendingSchema>;

function safeDestination(path: string | undefined, locale: Locale, origin: string) {
  if (path?.startsWith(`/${locale}/`) && !path.includes("\\")) {
    const url = new URL(path, origin);
    if (url.origin === origin && url.pathname.startsWith(`/${locale}/`)) {
      return url.pathname + url.search + url.hash;
    }
  }
  return `/${locale}/studio`;
}

function cookieOptions() {
  const secure = new URL(getAuthConfig().url).protocol === "https:";
  return {
    name: secure ? `__Host-${purpose}` : purpose,
    attributes: { httpOnly: true, sameSite: "lax" as const, secure, path: "/" },
  };
}

function clientIp(requestHeaders: Headers) {
  const candidate = requestHeaders.get("x-real-ip") ?? "";
  return getAuthConfig().production && isIP(candidate) ? candidate : "loopback";
}

async function readPending() {
  const { name } = cookieOptions();
  const token = (await cookies()).get(name)?.value;
  if (!token) return null;
  const parsed = pendingSchema.safeParse(await symmetricDecodeJWT<unknown>(token, getAuthConfig().secret, purpose));
  return parsed.success ? parsed.data : null;
}

async function getUnverified(email: string, id?: string) {
  const [account] = await getDatabase().select({ id: user.id, role: user.role }).from(user)
    .where(and(eq(user.email, email), eq(user.emailVerified, false), id ? eq(user.id, id) : undefined)).limit(1);
  return account;
}

async function sendCode(email: string, request: Request) {
  const otp = await getAuth().api.createVerificationOTP({ body: { email, type: "email-verification" } });
  await sendAuthMail(getAuthConfig(), "verify", email, otp, request);
}

async function trySendCode(email: string, request: Request) {
  try {
    await sendCode(email, request);
    return true;
  } catch {
    console.error("[auth] Verification email delivery failed.");
    return false;
  }
}

export async function handleCredentialAuth(request: Request) {
  const auth = getAuth();
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
  const signUp = pathname === "/api/auth/sign-up/email";
  if (!signUp && pathname !== "/api/auth/sign-in/email") return auth.handler(request);

  const [input, response] = await Promise.all([
    readJson(request.clone()).then((body) => credentialInput.safeParse(body)).catch(() => null),
    auth.handler(request),
  ]);
  const cookieStore = await cookies();
  const { name, attributes } = cookieOptions();
  if (!signUp && response.ok) {
    if (cookieStore.has(name)) cookieStore.set(name, "", { ...attributes, maxAge: 0 });
    const rawBytes = await response.arrayBuffer();
    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(rawBytes));
    } catch {
      parsedBody = null;
    }
    const parsedSignIn = signInResult.safeParse(parsedBody);
    const responseHeaders = new Headers(response.headers);
    if (parsedSignIn.success) {
      const requestedLocale = request.headers.get("x-kisalora-locale");
      const locale = routing.locales.find((entry) => entry === requestedLocale) ?? routing.defaultLocale;
      const destination = await resolvePostAuthDestination({
        userId: parsedSignIn.data.user.id,
        role: parsedSignIn.data.user.role ?? "user",
        mustChangePassword: Boolean(parsedSignIn.data.user.mustChangePassword),
        locale,
        requestedCallback: input?.success ? input.data.callbackURL : undefined,
      });
      responseHeaders.set("x-kisalora-destination", destination);
    }
    return new Response(rawBytes, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  }
  if (!input?.success) return response;

  const result: unknown = await response.clone().json().catch(() => null);
  const registration = signUp && response.ok ? signUpResult.safeParse(result) : null;
  const needsVerification = !signUp && response.status === 403 && authError.safeParse(result).data?.code === "EMAIL_NOT_VERIFIED";
  if (!registration?.success && !needsVerification) return response;

  const { email, callbackURL } = input.data;
  const registeredId = registration?.success ? registration.data.user.id : undefined;
  const account = await getUnverified(email, registeredId);
  const id = registeredId ?? account?.id;
  if (!id) return response;
  const requestedLocale = request.headers.get("x-kisalora-locale");
  const locale = routing.locales.find((entry) => entry === requestedLocale) ?? routing.defaultLocale;
  const settings = getAuthConfig();
  const reservation = await reserveVerificationMail(id, clientIp(request.headers), true);
  if (account && reservation.send) {
    after(async () => {
      const sent = await trySendCode(email, request);
      if (!sent && reservation.reservedAt) {
        await releaseVerificationMailCooldown(id, reservation.reservedAt).catch(() => undefined);
      }
    });
  }
  const token = await symmetricEncodeJWT({
    id, email, locale, destination: safeDestination(callbackURL, locale, settings.url),
  } satisfies Pending, settings.secret, purpose, lifetime);
  cookieStore.set(name, token, { ...attributes, maxAge: lifetime });
  return response;
}

export async function getVerificationPage() {
  const pending = await readPending();
  if (!pending) return null;
  const [local, domain] = pending.email.split("@");
  const retryAt = await resendAvailableAt(pending.id, clientIp(await headers()));
  return { email: `${local.slice(0, 1)}•••@${domain}`, retryAt, now: Date.now() };
}

async function requirePending() {
  const pending = await readPending();
  if (!pending) throw new ApiError(401, "OTP_CONTEXT_EXPIRED", "auth.verification.contextExpired");
  return { pending, account: await getUnverified(pending.email, pending.id) };
}

export async function resendVerification(request: Request) {
  const { pending, account } = await requirePending();
  const now = Date.now();
  const reservation = await reserveVerificationMail(pending.id, clientIp(request.headers), false);
  const retryAfter = Math.max(1, Math.ceil((reservation.availableAt - now) / 1000));
  if (!reservation.send) {
    throw new ApiError(429, "OTP_RESEND_WAIT", "auth.verification.wait", retryAfter);
  }
  if (account && !await trySendCode(pending.email, request)) {
    if ("reservedAt" in reservation && typeof reservation.reservedAt === "number") {
      await releaseVerificationMailCooldown(pending.id, reservation.reservedAt).catch(() => undefined);
    }
    throw new ApiError(503, "OTP_DELIVERY_FAILED", "auth.verification.deliveryFailed", 1);
  }
  return { retryAt: reservation.availableAt };
}

export async function verifyEmailCode(otp: string, request: Request) {
  const { pending, account } = await requirePending();
  if (!account) throw new ApiError(400, "OTP_INVALID", "auth.verification.invalid");
  const response = await getAuth().api.verifyEmailOTP({
    body: { email: pending.email, otp },
    headers: request.headers,
    asResponse: true,
  });
  if (!response.ok) {
    const data = authError.safeParse(await response.json().catch(() => null));
    const code = data.data?.code;
    if (code === "OTP_EXPIRED" || code === "TOO_MANY_ATTEMPTS") {
      throw new ApiError(400, "OTP_EXPIRED", "auth.verification.expired");
    }
    if (response.status >= 500) throw new Error("Email verification failed.");
    throw new ApiError(400, "OTP_INVALID", "auth.verification.invalid");
  }

  const { name, attributes } = cookieOptions();
  (await cookies()).set(name, "", { ...attributes, maxAge: 0 });
  const [verified] = await getDatabase().select({ mustChangePassword: user.mustChangePassword, role: user.role })
    .from(user).where(eq(user.id, account.id)).limit(1);
  const requestedLocale = request.headers.get("x-kisalora-locale");
  const activeLocale = routing.locales.find((entry) => entry === requestedLocale) ?? pending.locale;
  const localizedDestination = pending.destination.startsWith(`/${pending.locale}/`)
    ? `/${activeLocale}${pending.destination.slice(pending.locale.length + 1)}`
    : pending.destination;
  const destination = await resolvePostAuthDestination({
    userId: account.id,
    role: verified?.role ?? "user",
    mustChangePassword: Boolean(verified?.mustChangePassword),
    locale: activeLocale,
    requestedCallback: localizedDestination,
  });
  return {
    cookies: response.headers.getSetCookie(),
    destination,
  };
}
