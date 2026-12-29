import "server-only";
import { cache } from "react";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { account as authAccount } from "@/db/schema";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Locale } from "@/i18n/routing";
import { ApiError } from "@/lib/http";
import { getActiveAccountBan } from "@/modules/account/moderation";
import { getAuth } from "./server";

export const getVerifiedSessionAccount = cache(async () => {
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders, query: { disableCookieCache: true } });
  return session?.user.emailVerified ? session.user : null;
});

const getAccountAccess = cache(async () => {
  const account = await getVerifiedSessionAccount();
  const ban = account?.role === "user" ? await getActiveAccountBan(account.id) : null;
  return { account, ban };
});

export const getAccount = cache(async () => {
  const { account, ban } = await getAccountAccess();
  return ban ? null : account;
});

export async function requireAuthenticatedAccount(locale: Locale) {
  const { account, ban } = await getAccountAccess();
  if (ban) redirect(`/${locale}/account-banned`);
  if (!account) {
    const destination = (await headers()).get("x-kisalora-studio-destination");
    const valid = destination && (destination === `/${locale}/studio` || destination.startsWith(`/${locale}/studio/`) || destination.startsWith(`/${locale}/studio?`))
      && !destination.includes("\\");
    redirect(`/${locale}/sign-in${valid ? `?callbackURL=${encodeURIComponent(destination)}` : ""}`);
  }
  return account;
}

export async function requireAccount(locale: Locale) {
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") {
    redirect(`/${locale}/admin`);
  }
  if (account.mustChangePassword) {
    redirect(`/${locale}/studio`);
  }
  return account;
}

export async function requireApiAccount() {
  const { account, ban } = await getAccountAccess();
  if (!account) {
    throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  }
  if (account.mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
  }
  if (account.role === "admin") {
    throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  }
  if (ban) throw new ApiError(403, "ACCOUNT_BANNED", "errors.accountBanned");
  return account;
}

export async function requireAdminAccount(locale: Locale) {
  const account = await requireAuthenticatedAccount(locale);
  if (account.role !== "admin") redirect(`/${locale}/studio`);
  return account;
}

export async function requireApiAdminAccount() {
  const account = await getVerifiedSessionAccount();
  if (!account) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  if (account.mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
  }
  if (account.role !== "admin") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  return account;
}

export async function requireApiAppealAccount() {
  const account = await getVerifiedSessionAccount();
  if (!account) throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
  if (account.role !== "user") throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  if (account.mustChangePassword && !await getActiveAccountBan(account.id)) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "passwordChange.required");
  }
  return account;
}

export async function accountCanChangePassword(userId: string) {
  const [credential] = await getDatabase().select({ id: authAccount.id }).from(authAccount)
    .where(and(eq(authAccount.userId, userId), eq(authAccount.providerId, "credential"), isNotNull(authAccount.password)))
    .limit(1);
  return Boolean(credential);
}
