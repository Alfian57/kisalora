import "server-only";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { after } from "next/server";
import { getDatabase } from "@/db/client";
import { account, rateLimit, session, user, verification } from "@/db/schema";
import { getAuthConfig } from "@/lib/config";
import { sendAuthMail } from "./mail";

function createAuth() {
  const settings = getAuthConfig();

  function queueMail(kind: "verify" | "reset", email: string, url: string, request?: Request) {
    after(async () => {
      try {
        await sendAuthMail(settings, kind, email, url, request);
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
      schema: { account, rateLimit, session, user, verification },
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
    logger: { disabled: true },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }, request) => queueMail("reset", user.email, url, request),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      sendVerificationEmail: ({ user, url }, request) => queueMail("verify", user.email, url, request),
    },
    user: {
      additionalFields: {
        role: { type: ["user", "admin"], input: false, defaultValue: "user" },
        locale: { type: ["en", "id"], input: false, defaultValue: "en" },
      },
    },
    socialProviders: settings.googleClientId && settings.googleClientSecret
      ? { google: { clientId: settings.googleClientId, clientSecret: settings.googleClientSecret } }
      : {},
    rateLimit: {
      enabled: settings.production,
      storage: "database",
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/send-verification-email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
      },
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  auth ??= createAuth();
  return auth;
}
