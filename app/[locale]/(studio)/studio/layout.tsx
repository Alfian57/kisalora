import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { PageLoading } from "@/app/loading-state";
import { getDatabase } from "@/db/client";
import { accountCanChangePassword, requireAuthenticatedAccount } from "@/lib/auth/session";
import { readUsage } from "@/modules/credit/usage";
import { ForcedPasswordChangeDialog } from "@/app/password-change/forced-password-change-dialog";
import { StudioRoot, type StudioAccount } from "./chrome/studio-root";
import styles from "./chrome/studio.module.css";

export const metadata: Metadata = { robots: { index: false }, title: "Kisalora Studio" };

// Studio must read the request session before it can render a user's workspace.
// That request-bound lookup cannot be included in the instant navigation shell.
export const instant = false;

async function AccountWorkspace({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") redirect(`/${locale}/admin`);
  if (account.mustChangePassword) {
    const restrictedAccount: StudioAccount = {
      name: account.name, plan: "", credits: 0, mock: false,
      projects: 0, projectLimit: 1, storage: 0, storageLimit: 1, restricted: true,
    };
    return <StudioRoot account={restrictedAccount}
      modal={<ForcedPasswordChangeDialog copy={messages.passwordChange} />}>
      {children}
    </StudioRoot>;
  }
  const [usage, canChangePassword] = await Promise.all([readUsage(getDatabase(), account.id), accountCanChangePassword(account.id)]);
  return <StudioRoot account={{
    name: account.name, canChangePassword, plan: usage.plan, credits: usage.available, mock: usage.mock,
    projects: usage.projectCount, projectLimit: usage.projectLimit,
    storage: usage.storageBytes + usage.reservedStorageBytes, storageLimit: usage.storageLimitBytes,
  }}>{children}</StudioRoot>;
}

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const { studio, dialogs, hub, creative, production, editor, assets, generation,
    storyEditor, dialogue, characterKit, world, renderExport, passwordChange, relationships, persona, templates, places, worldDetails, analytics } = messages;
  return (
    <div className={styles.studio} data-studio="">
      <NextIntlClientProvider locale={locale} messages={{ studio, dialogs, hub, creative, production, editor,
        assets, generation, storyEditor, dialogue, characterKit, world, renderExport, passwordChange, relationships, persona, templates, places, worldDetails, analytics }}>
        <Suspense fallback={<PageLoading label={studio.loading} />}>
          <AccountWorkspace>{children}</AccountWorkspace>
        </Suspense>
      </NextIntlClientProvider>
    </div>
  );
}
