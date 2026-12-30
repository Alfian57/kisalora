import "server-only";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { hasLocale } from "next-intl";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { getDatabase } from "@/db/client";
import { account, rateLimit, session, user as authUser, verification } from "@/db/schema";
import { routing } from "@/i18n/routing";
import { getAuthConfig } from "@/lib/config";
import { isRedisBackendActive } from "@/lib/cache/redis";
import { createLogger } from "@/lib/logger";
import { createBetterAuthRedisStorage, syncBetterAuthUserSessions } from "./better-auth-storage";
import { resolveClientIp } from "@/lib/net/client-ip";
import { importExternalUserAvatar, pickRandomDefaultAvatar } from "@/modules/asset/avatar";
import { decodeReferralCookie, REFERRAL_COOKIE_NAME } from "@/modules/referral/cookie";
import { attributeReferralOnSignup } from "@/modules/referral/service";
import { getRegistrationPolicy, isDisposableEmail } from "@/modules/account/registration-policy";
import { sendAuthMail } from "./mail";
import { releasePasswordResetMailCooldown, reservePasswordResetMail } from "./password-reset-limits";

const log = createLogger("auth");

function createAuth() {
  const settings = getAuthConfig();
  const useRedisSecondary = isRedisBackendActive();

  async function queuePasswordReset(email: string, url: string, request?: Request) {
    const ip = request ? resolveClientIp(request.headers) : "127.0.0.1";
    const reservation = await reservePasswordResetMail(email, ip);
    if (!reservation.send) {
      log.info("Suppressed duplicate password reset email within cooldown/limit window");
      return;
    }

    after(async () => {
      try {
        await sendAuthMail(settings, "reset", email, url, request);
      } catch (err) {
        await releasePasswordResetMailCooldown(email, reservation.reservedAt).catch(() => undefined);
        log.error("Transactional password reset email delivery failed", {
          error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
        });
      }
    });
  }

  return betterAuth({
    appName: "Kisalora",
    baseURL: settings.url,
    secret: settings.secret,
    database: drizzleAdapter(getDatabase(), {
      provider: "pg",
      schema: { account, rateLimit, session, user: authUser, verification },
      transaction: true,
    }),
    ...(useRedisSecondary
      ? {
          secondaryStorage: createBetterAuthRedisStorage(),
          session: {
            storeSessionInDatabase: true,
          },
          verification: {
            storeInDatabase: true,
          },
        }
      : {}),
    advanced: {
      useSecureCookies: settings.production,
      database: { generateId: "uuid" },
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-real-ip"],
        disableIpTracking: !settings.production,
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
      },
    },
    trustedOrigins: [settings.url],
    disabledPaths: [
      "/verify-email", "/send-verification-email", "/update-user",
      "/email-otp/send-verification-otp", "/email-otp/check-verification-otp", "/email-otp/verify-email",
      "/sign-in/email-otp", "/email-otp/request-password-reset", "/forget-password/email-otp",
      "/email-otp/reset-password", "/email-otp/request-email-change", "/email-otp/change-email",
    ],
    plugins: [emailOTP({
      otpLength: 6,
      expiresIn: 600,
      allowedAttempts: 5,
      storeOTP: "encrypted",
      disableSignUp: true,
      sendVerificationOTP: ({ email, otp }, ctx) => sendAuthMail(settings, "verify", email, otp, ctx?.request),
    })],
    logger: { disabled: true },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }, request) => queuePasswordReset(user.email, url, request),
      onPasswordReset: async ({ user }) => {
        const updatedAt = new Date();
        await getDatabase().update(authUser).set({ mustChangePassword: false, updatedAt })
          .where(eq(authUser.id, user.id));
        await syncBetterAuthUserSessions(user.id, {
          mustChangePassword: false,
          updatedAt: updatedAt.toISOString(),
        });
      },
    },
    emailVerification: {
      sendOnSignUp: false,
      sendOnSignIn: false,
      autoSignInAfterVerification: true,
    },
    user: {
      additionalFields: {
        role: { type: ["user", "admin"], input: false, defaultValue: "user" },
        locale: { type: ["en", "id"], input: false, defaultValue: "en" },
        mustChangePassword: { type: "boolean", input: false, defaultValue: false },
      },
    },
    socialProviders: settings.googleClientId && settings.googleClientSecret
      ? {
          google: {
            clientId: settings.googleClientId,
            clientSecret: settings.googleClientSecret,
            prompt: "select_account",
          },
        }
      : {},
    databaseHooks: {
      user: {
        create: {
          before: async (draftUser) => {
            if (isDisposableEmail(draftUser.email, await getRegistrationPolicy())) {
              throw APIError.from("BAD_REQUEST", { code: "DISPOSABLE_EMAIL_FORBIDDEN", message: "Disposable email addresses cannot be used to register." });
            }
            const role = draftUser.role === "admin" ? "admin" : "user";
            const image = draftUser.image || pickRandomDefaultAvatar(role);
            try {
              const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
              const candidate = headerStore.get("x-kisalora-locale") ?? cookieStore.get("NEXT_LOCALE")?.value;
              const locale = hasLocale(routing.locales, candidate) ? candidate : routing.defaultLocale;
              return { data: { ...draftUser, locale, image } };
            } catch {
              return { data: { ...draftUser, image } };
            }
          },
          after: async (createdUser) => {
            // 1. Best-effort safe import of Google OAuth avatar into private WebP storage
            if (typeof createdUser.image === "string" && createdUser.image.startsWith("https://")) {
              after(async () => {
                const imported = await importExternalUserAvatar(getDatabase(), createdUser.id, createdUser.image!).catch(() => null);
                if (!imported) {
                  // Replace raw external URL with a random built-in default avatar so Kisalora never hotlinks third-party URLs
                  const fallbackRole = createdUser.role === "admin" ? "admin" : "user";
                  const fallbackImage = pickRandomDefaultAvatar(fallbackRole);
                  const updatedAt = new Date();
                  await getDatabase()
                    .update(authUser)
                    .set({ image: fallbackImage, updatedAt })
                    .where(eq(authUser.id, createdUser.id))
                    .catch(() => undefined);
                  await syncBetterAuthUserSessions(createdUser.id, {
                    image: fallbackImage,
                    updatedAt: updatedAt.toISOString(),
                  }).catch(() => undefined);
                }
              });
            }

            // 2. Referral attribution from header or signed cookie (works across both Email & Google OAuth!)
            try {
              const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
              const headerRef = headerStore.get("x-kisalora-ref")?.trim();
              const cookieRef = decodeReferralCookie(cookieStore.get(REFERRAL_COOKIE_NAME)?.value);
              const referralCode = headerRef || cookieRef;
              if (!referralCode) return;
              const ip = resolveClientIp(headerStore);
              await attributeReferralOnSignup(getDatabase(), {
                refereeUserId: createdUser.id,
                refereeEmail: createdUser.email,
                code: referralCode,
                signupIp: ip,
              });
            } catch {
              // Referral attribution is best-effort and must never block account creation.
            }
          },
        },
      },
    },
    rateLimit: {
      enabled: settings.production,
      storage: useRedisSecondary ? "secondary-storage" : "database",
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
      },
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  auth ??= createAuth();
  return auth;
}
