import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { AppShellSkeleton } from "@/app/studio-skeletons";
import { ForcedPasswordChangeDialog } from "@/app/password-change/forced-password-change-dialog";
import { accountCanChangePassword, requireAdminAccount } from "@/lib/auth/session";
import { userAvatarUrl } from "@/modules/asset/avatar";
import chrome from "../../(studio)/studio/chrome/studio.module.css";
import { AdminShell } from "./admin-shell";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: { absolute: "Kisalora Admin" },
  description: "Kisalora internal administration console for accounts, plans, AI models, billing reviews, and moderation.",
};
export const instant = false;

async function AdminWorkspace({ children }: { children: ReactNode }) {
  const [locale, { admin, dialogs, hub, passwordChange, portfolio, studio, templates }] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAdminAccount(locale);
  const restricted = account.mustChangePassword;
  const canChangePassword = !restricted && await accountCanChangePassword(account.id);
  const modal = restricted ? <ForcedPasswordChangeDialog copy={passwordChange} /> : undefined;
  return <NextIntlClientProvider locale={locale} messages={{ admin, dialogs, hub, passwordChange,
    portfolio: { moderationTitle: portfolio.moderationTitle }, studio, templates }}>
    <AdminShell name={restricted ? admin.title : account.name} avatarUrl={restricted ? null : userAvatarUrl(account.id, account.image)} canChangePassword={canChangePassword} modal={modal}>
      {children}
    </AdminShell>
  </NextIntlClientProvider>;
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const { admin } = await getMessages();
  return <div className={chrome.studio} data-studio="" data-admin-workspace="">
    <Suspense fallback={<AppShellSkeleton label={admin.loading} variant="admin" />}>
      <AdminWorkspace>{children}</AdminWorkspace>
    </Suspense>
  </div>;
}
