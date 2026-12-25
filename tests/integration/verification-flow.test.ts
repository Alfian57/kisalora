import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { user } from "@/db/schema";
import { startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
  cookieMap: new Map<string, string>(),
  headerMap: new Headers(),
  sendMailShouldFail: false,
  sentEmails: [] as Array<{ to: string; otp: string }>,
  afterTasks: [] as Array<() => Promise<void>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = state.cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    has: (name: string) => state.cookieMap.has(name),
    set: (name: string, value: string, opts?: { maxAge?: number }) => {
      if (opts?.maxAge === 0 || value === "") state.cookieMap.delete(name);
      else state.cookieMap.set(name, value);
    },
  }),
  headers: async () => state.headerMap,
}));
vi.mock("next/server", () => ({
  after: (cb: () => Promise<void>) => {
    state.afterTasks.push(cb);
  },
}));
vi.mock("@/lib/auth/mail", () => ({
  sendAuthMail: async (_settings: unknown, _kind: unknown, to: string, otp: string) => {
    if (state.sendMailShouldFail) throw new Error("SMTP connection refused");
    state.sentEmails.push({ to, otp });
  },
}));

import {
  getVerificationPage,
  resendVerification,
  verifyEmailCode,
} from "@/lib/auth/verification-flow";
import { getAuthConfig } from "@/lib/config";
import { symmetricEncodeJWT } from "better-auth/crypto";

describe("email verification flow and SMTP failure cooldown rollback (B-31d, B-31f)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-verification-flow-secret-long-enough");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3107");
  });

  afterAll(async () => {
    state.db = null;
    vi.unstubAllEnvs();
    await setup?.close();
  });

  beforeEach(() => {
    state.cookieMap.clear();
    state.headerMap = new Headers();
    state.sendMailShouldFail = false;
    state.sentEmails = [];
    state.afterTasks = [];
  });

  async function seedPendingCookie(accountId: string, email: string, locale: "en" | "id" = "en", destination = "/en/studio/billing") {
    const token = await symmetricEncodeJWT(
      { id: accountId, email, locale, destination },
      getAuthConfig().secret,
      "kisalora-email-verification",
      1800,
    );
    state.cookieMap.set("kisalora-email-verification", token);
  }

  it("B-31f: rolls back account cooldown on SMTP delivery failure so immediate retry succeeds", async () => {
    const email = `verify-rollback-${randomUUID()}@example.test`;
    const [account] = await setup.db
      .insert(user)
      .values({ name: "Verify User", email, emailVerified: false, role: "user" })
      .returning({ id: user.id });

    await seedPendingCookie(account!.id, email);
    const req = new Request("http://127.0.0.1:3107/api/v1/auth/email-verification/resend", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3107", "x-real-ip": "127.0.0.1" },
    });

    // First attempt fails at SMTP -> 503, cooldown released
    state.sendMailShouldFail = true;
    await expect(resendVerification(req)).rejects.toMatchObject({
      status: 503,
      code: "OTP_DELIVERY_FAILED",
    });

    // Second attempt immediately succeeds because cooldown was rolled back!
    state.sendMailShouldFail = false;
    const ok = await resendVerification(req);
    expect(ok.retryAt).toBeGreaterThan(Date.now());
    expect(state.sentEmails).toHaveLength(1);
    const otp = state.sentEmails[0]!.otp;
    expect(otp).toMatch(/^\d{6}$/);

    // Immediate third attempt hits 429 cooldown
    await expect(resendVerification(req)).rejects.toMatchObject({
      status: 429,
      code: "OTP_RESEND_WAIT",
    });

    // Page view shows masked email
    const page = await getVerificationPage();
    expect(page?.email).toMatch(/^v•••@example\.test$/);

    // Wrong OTP -> 400
    await expect(verifyEmailCode(otp === "000000" ? "000001" : "000000", req)).rejects.toMatchObject({
      status: 400,
      code: "OTP_INVALID",
    });

    // B-31d: Valid OTP with x-kisalora-locale: id rewrites destination prefix from /en/ to /id/ and clears cookie
    const idVerifyReq = new Request("http://127.0.0.1:3107/api/v1/auth/email-verification/verify", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:3107", "x-kisalora-locale": "id" },
    });
    const verified = await verifyEmailCode(otp, idVerifyReq);
    expect(verified.destination).toBe("/id/studio/billing");
    expect(state.cookieMap.has("kisalora-email-verification")).toBe(false);

    const [updatedUser] = await setup.db
      .select({ emailVerified: user.emailVerified })
      .from(user)
      .where(eq(user.id, account!.id));
    expect(updatedUser?.emailVerified).toBe(true);
  });

  it("rejects missing pending cookie with 401 OTP_CONTEXT_EXPIRED", async () => {
    const req = new Request("http://127.0.0.1:3107/api/v1/auth/email-verification/resend", { method: "POST" });
    await expect(resendVerification(req)).rejects.toMatchObject({
      status: 401,
      code: "OTP_CONTEXT_EXPIRED",
    });
  });
});
