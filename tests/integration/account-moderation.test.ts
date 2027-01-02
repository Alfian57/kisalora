import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword } from "better-auth/crypto";
import type { Database } from "@/db/connect";
import {
  account,
  accountBans,
  accountBanAppeals,
  auditLogs,
  billingReviews,
  mockSubscriptions,
  plans,
  renderJobs,
  storedImages,
  universes,
  user,
} from "@/db/schema";
import { startTestDatabase } from "./database";
import { jsonRequest, stubTestOrigin, TEST_APP_ORIGIN } from "./http-harness";

const state = vi.hoisted(() => ({ db: null as Database | null, headers: new Headers(), cookies: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ getDatabase: () => {
  if (!state.db) throw new Error("Test database not started.");
  return state.db;
} }));
vi.mock("react", async (importOriginal) => ({ ...await importOriginal<typeof import("react")>(), cache: <T extends (...args: never[]) => unknown>(fn: T) => fn }));
vi.mock("next/headers", () => ({ headers: async () => state.headers, cookies: async () => ({
  get: (name: string) => state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined,
  has: (name: string) => state.cookies.has(name), set: (name: string, value: string) => state.cookies.set(name, value),
}) }));
vi.mock("next/server", async (importOriginal) => ({ ...await importOriginal<typeof import("next/server")>(), connection: async () => undefined, after: () => undefined }));

import { getAuth } from "@/lib/auth/server";
import { getAccount, requireApiAccount } from "@/lib/auth/session";
import { getRegistrationPolicy, isDisposableEmail } from "@/modules/account/registration-policy";
import { changeAccountBan, getActiveAccountBan, listAdminBanAppeals, reviewBanAppeal, submitBanAppeal } from "@/modules/account/moderation";
import { authenticateMcpBearer, createMcpToken } from "@/modules/mcp/tokens";
import { listAdminAccounts } from "@/modules/admin/operations";
import { emptyComposition } from "@/modules/timeline/composition";
import { POST as banRoute } from "@/app/api/v1/admin/accounts/[id]/ban/route";
import { POST as appealRoute } from "@/app/api/v1/account/ban-appeal/route";
import { PATCH as reviewRoute } from "@/app/api/v1/admin/accounts/appeals/[appealId]/route";
import { PATCH as policyRoute } from "@/app/api/v1/admin/accounts/registration-policy/route";
import { POST as reauthRoute } from "@/app/api/v1/admin/reauth/route";
import { POST as authPost } from "@/app/api/auth/[...all]/route";

const password = "ModerationTestPassword123!";
const banReason = "Abusive activity under review";
const note = "Reviewed the account activity";

function setSession(cookie: string) {
  state.headers = new Headers({ cookie, origin: TEST_APP_ORIGIN });
  state.cookies = new Map(cookie.split(/;\s*/).filter(Boolean).map((entry) => {
    const index = entry.indexOf("=");
    return [entry.slice(0, index), entry.slice(index + 1)];
  }));
}

function cookieHeader(response: Response) {
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
}

async function signIn(email: string) {
  const response = await getAuth().handler(jsonRequest("/api/auth/sign-in/email", { body: { email, password } }));
  expect(response.status).toBe(200);
  return cookieHeader(response);
}

describe("account moderation and registration policy", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let admin: typeof user.$inferSelect;
  let creator: typeof user.$inferSelect;
  let adminCookie: string;
  let creatorCookie: string;

  beforeAll(async () => {
    setup = await startTestDatabase(); state.db = setup.db; stubTestOrigin();
    vi.stubEnv("BETTER_AUTH_SECRET", "isolated-account-moderation-test-secret-123456789");
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-google-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-google-secret");
    [admin, creator] = await setup.db.insert(user).values([
      { name: "Moderation Admin", email: "mod-admin@example.test", role: "admin", emailVerified: true },
      { name: "Moderated Creator", email: "mod-user@example.test", role: "user", emailVerified: true },
    ]).returning();
    const hash = await hashPassword(password);
    await setup.db.insert(account).values([admin, creator].map(({ id }) => ({ userId: id, accountId: id, providerId: "credential", password: hash })));
    adminCookie = await signIn(admin.email);
    creatorCookie = await signIn(creator.email);
    setSession(adminCookie);
    const verified = await reauthRoute(jsonRequest("/api/v1/admin/reauth", { body: { password } }));
    expect(verified.status).toBe(200);
    const reauthCookie = cookieHeader(verified);
    expect(reauthCookie).toContain("kisalora_admin_reauth=");
    adminCookie += `; ${reauthCookie}`;
  });

  afterAll(async () => { state.db = null; await setup?.close(); });

  it("restricts existing sessions, MCP and direct auth operations, then accepts exactly one appeal", async () => {
    const token = await createMcpToken(creator.id, { name: "Moderation token", scopes: ["read"] });
    setSession(creatorCookie);
    expect((await requireApiAccount()).id).toBe(creator.id);
    const denied = await banRoute(jsonRequest(`/api/v1/admin/accounts/${creator.id}/ban`, { body: { action: "ban", reason: banReason, durationDays: null } }), { params: Promise.resolve({ id: creator.id }) });
    expect(denied.status).toBe(403);
    setSession(adminCookie);
    const banned = await banRoute(jsonRequest(`/api/v1/admin/accounts/${creator.id}/ban`, { body: { action: "ban", reason: banReason, durationDays: null } }), { params: Promise.resolve({ id: creator.id }) });
    expect(banned.status).toBe(200);
    const ban = await getActiveAccountBan(creator.id);
    expect(ban?.reason).toBe(banReason);
    expect((await listAdminAccounts({ status: "banned" })).items.map((item) => item.id)).toEqual([creator.id]);
    await expect(changeAccountBan(admin.id, admin.id, { action: "ban", reason: banReason, durationDays: null })).rejects.toMatchObject({ status: 403 });
    setSession(creatorCookie);
    expect(await getAccount()).toBeNull();
    await expect(requireApiAccount()).rejects.toMatchObject({ status: 403, code: "ACCOUNT_BANNED" });
    await expect(authenticateMcpBearer(`Bearer ${token.token}`)).rejects.toMatchObject({ status: 403, code: "ACCOUNT_BANNED" });
    const directAuth = await authPost(jsonRequest("/api/auth/change-password", { body: { currentPassword: password, newPassword: "AnotherPassword123!" }, headers: { cookie: creatorCookie } }));
    expect(directAuth.status).toBe(403);
    const newCookie = await signIn(creator.email);
    setSession(newCookie);
    await expect(requireApiAccount()).rejects.toMatchObject({ code: "ACCOUNT_BANNED" });
    const result = await appealRoute(jsonRequest("/api/v1/account/ban-appeal", { body: { banId: ban!.id, message: "Please reconsider the account restriction." } }));
    expect(result.status).toBe(201);
    await expect(submitBanAppeal(creator.id, { banId: ban!.id, message: "Second appeal attempt" })).rejects.toMatchObject({ code: "APPEAL_ALREADY_SUBMITTED" });
    const [appeal] = (await listAdminBanAppeals()).items;
    expect(appeal.status).toBe("pending");
    setSession(adminCookie);
    const reviewed = await reviewRoute(jsonRequest(`/api/v1/admin/accounts/appeals/${appeal.id}`, { method: "PATCH", body: { decision: "accepted", note } }), { params: Promise.resolve({ appealId: appeal.id }) });
    expect(reviewed.status).toBe(200);
    expect(await getActiveAccountBan(creator.id)).toBeNull();
    await expect(reviewBanAppeal(admin.id, appeal.id, { decision: "rejected", note })).rejects.toMatchObject({ status: 409 });
    setSession(newCookie);
    expect((await requireApiAccount()).id).toBe(creator.id);
    expect((await authenticateMcpBearer(`Bearer ${token.token}`)).userId).toBe(creator.id);
  });

  it("expires temporary bans, preserves rejected appeals, and safely replaces expired bans", async () => {
    const first = await changeAccountBan(admin.id, creator.id, { action: "ban", durationDays: 1, reason: banReason });
    const appeal = await submitBanAppeal(creator.id, { banId: first.ban!.id, message: "Please review this temporary ban." });
    await reviewBanAppeal(admin.id, appeal.id, { decision: "rejected", note });
    expect(await getActiveAccountBan(creator.id)).not.toBeNull();
    const [old] = await setup.db.select().from(accountBans).where(eq(accountBans.id, first.ban!.id));
    expect(await getActiveAccountBan(creator.id, setup.db, old.expiresAt!)).toBeNull();
    const past = new Date(Date.now() - 60_000);
    await setup.db.update(accountBans).set({ createdAt: new Date(past.getTime() - 60_000), expiresAt: past }).where(eq(accountBans.id, old.id));
    const second = await changeAccountBan(admin.id, creator.id, { action: "ban", durationDays: null, reason: banReason });
    await expect(changeAccountBan(admin.id, creator.id, { action: "unban", banId: old.id, reason: note })).rejects.toMatchObject({ status: 409 });
    const secondAppeal = await submitBanAppeal(creator.id, { banId: second.ban!.id, message: "Please review this second restriction." });
    await changeAccountBan(admin.id, creator.id, { action: "unban", banId: second.ban!.id, reason: note });
    const [closed] = await setup.db.select().from(accountBanAppeals).where(eq(accountBanAppeals.id, secondAppeal.id));
    expect(closed.status).toBe("closed");
    expect(await getActiveAccountBan(creator.id)).toBeNull();
  });

  it("applies saved disposable-email policy immediately to email and Google account creation", async () => {
    setSession(adminCookie);
    expect(await getRegistrationPolicy()).toEqual({ blockDisposableEmails: true, allowedDomains: [] });
    const defaultPolicy = await getRegistrationPolicy();
    expect(isDisposableEmail("creator@SUB.MAILINATOR.COM", defaultPolicy)).toBe(true);
    expect(isDisposableEmail("creator@mailinator.com.example.test", defaultPolicy)).toBe(false);
    expect(isDisposableEmail("creator@gmail.com", defaultPolicy)).toBe(false);
    const email = `${randomUUID()}@mailinator.com`;
    const signup = () => authPost(jsonRequest("/api/auth/sign-up/email", { body: { name: "Temp user", email, password } }));
    const blocked = await signup();
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toMatchObject({ code: "DISPOSABLE_EMAIL_FORBIDDEN" });
    expect(await setup.db.select().from(user).where(eq(user.email, email))).toEqual([]);
    const context = await getAuth().$context;
    const google = context.socialProviders.find((provider) => provider.id === "google")!;
    const googleEmail = `${randomUUID()}@mailinator.com`;
    google.options = { ...google.options, verifyIdToken: async () => true };
    google.getUserInfoFromIdToken = async () => ({ user: { name: "Google Temp", email: googleEmail, emailVerified: true }, data: { sub: "mock-google-sub" } });
    const social = () => authPost(jsonRequest("/api/auth/sign-in/social", { body: { provider: "google", idToken: { token: "mock-id-token" } } }));
    expect((await social()).status).toBe(400);
    expect(await setup.db.select().from(user).where(eq(user.email, googleEmail))).toEqual([]);
    const save = (blockDisposableEmails: boolean, allowedDomains: string[] = []) => policyRoute(jsonRequest("/api/v1/admin/accounts/registration-policy", { method: "PATCH", body: { blockDisposableEmails, allowedDomains } }));
    expect((await save(false)).status).toBe(200);
    expect((await signup()).status).toBe(200);
    expect((await social()).status).toBe(200);
    expect((await save(true)).status).toBe(200);
    expect((await social()).status).toBe(200);
    expect((await save(true, ["MAILINATOR.COM"])).status).toBe(200);
    const allowed = await authPost(jsonRequest("/api/auth/sign-up/email", { body: { name: "Allowed Temp", email: `${randomUUID()}@mailinator.com`, password } }));
    expect(allowed.status).toBe(200);
    const logs = await setup.db.select().from(auditLogs).where(eq(auditLogs.action, "account.registration_policy.updated"));
    expect(logs).toHaveLength(3);
  });

  it("IT1-09: skips inactive-mode remote subscriptions on permanent ban and releases queued render storage placeholder", async () => {
    const [target] = await setup.db
      .insert(user)
      .values({
        name: "Ban Cleanup User",
        email: `ban-cleanup-${randomUUID()}@example.test`,
        role: "user",
        emailVerified: true,
      })
      .returning();
    const [proj] = await setup.db
      .insert(universes)
      .values({
        ownerUserId: target!.id,
        name: "Ban Cleanup Universe",
        projectLanguage: "en",
      })
      .returning();
    const [starter] = await setup.db
      .select()
      .from(plans)
      .where(eq(plans.code, "starter"))
      .limit(1);

    const subId = `sub_old_test_${randomUUID().slice(0, 12)}`;
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: target!.id,
      planId: starter!.id,
      billingInterval: "month",
      paymentMode: "test",
      periodStart: new Date(Date.now() - 86_400_000),
      periodEnd: new Date(Date.now() + 29 * 86_400_000),
      providerSubscriptionId: subId,
      providerStatus: "active",
      cancelAtPeriodEnd: false,
    });

    const [placeholder] = await setup.db
      .insert(storedImages)
      .values({
        ownerUserId: target!.id,
        universeId: proj!.id,
        assetType: "video",
        renderSource: "render",
        bytes: 50_000_000,
      })
      .returning();
    const [job] = await setup.db
      .insert(renderJobs)
      .values({
        ownerUserId: target!.id,
        universeId: proj!.id,
        outputAssetId: placeholder!.id,
        idempotencyKey: `ban-render-${randomUUID()}`,
        status: "QUEUED",
        manifest: {
          schemaVersion: 2,
          storyId: randomUUID(),
          revision: 1,
          width: 1280,
          height: 720,
          durationMs: 3000,
          range: { startMs: 0, endMs: 3000 },
          composition: emptyComposition(),
        },
      })
      .returning();

    const prevMode = process.env.PAYMENT_PROVIDER_MODE;
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    try {
      await changeAccountBan(admin.id, target!.id, {
        action: "ban",
        durationDays: null,
        reason: "Permanent ban cleanup verification",
      });
    } finally {
      if (prevMode === undefined) vi.unstubAllEnvs();
      else vi.stubEnv("PAYMENT_PROVIDER_MODE", prevMode);
    }

    const reviews = await setup.db
      .select()
      .from(billingReviews)
      .where(eq(billingReviews.ownerUserId, target!.id));
    expect(reviews).toHaveLength(0);

    const [jobAfter] = await setup.db.select().from(renderJobs).where(eq(renderJobs.id, job!.id));
    expect(jobAfter?.status).toBe("FAILED");
    expect(jobAfter?.errorCode).toBe("ACCOUNT_BANNED");

    const [assetAfter] = await setup.db.select().from(storedImages).where(eq(storedImages.id, placeholder!.id));
    expect(assetAfter?.bytes).toBe(1);
  });
});
