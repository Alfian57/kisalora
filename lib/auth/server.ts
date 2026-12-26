import "server-only";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { getDatabase } from "@/db/client";
import { account, rateLimit, session, user as authUser, verification } from "@/db/schema";
import { getAuthConfig } from "@/lib/config";
import { decodeReferralCookie, REFERRAL_COOKIE_NAME } from "@/modules/referral/cookie";
import { attributeReferralOnSignup } from "@/modules/referral/service";
import { sendAuthMail } from "./mail";

function createAuth() {
  const settings = getAuthConfig();

  function queuePasswordReset(email: string, url: string, request?: Request) {
    after(async () => {
      try {
        await sendAuthMail(settings, "reset", email, url, request);
      } catch {
        console.error("[auth] Transactional email delivery failed.");
      }
    });
    return Promise.resolve();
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
    advanced: {
      useSecureCookies: settings.production,
      database: { generateId: "uuid" },
      ipAddress: {
        ipAddressHeaders: ["x-real-ip"],
        disableIpTracking: !settings.production,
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
        await getDatabase().update(authUser).set({ mustChangePassword: false, updatedAt: new Date() })
          .where(eq(authUser.id, user.id));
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
      ? { google: { clientId: settings.googleClientId, clientSecret: settings.googleClientSecret } }
      : {},
    databaseHooks: {
      user: {
        create: {
          after: async (createdUser) => {
            try {
              const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
              const headerRef = headerStore.get("x-kisalora-ref")?.trim();
              const cookieRef = decodeReferralCookie(cookieStore.get(REFERRAL_COOKIE_NAME)?.value);
              const referralCode = headerRef || cookieRef;
              if (!referralCode) return;
              const ip = headerStore.get("x-real-ip") ?? headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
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
      storage: "database",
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
