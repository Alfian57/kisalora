import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { readUsage } from "@/modules/credit/usage";
import { StudioRoot } from "./chrome/studio-root";
import styles from "./chrome/studio.module.css";

export const metadata: Metadata = { robots: { index: false }, title: "Kisalora Studio" };

// Studio must read the request session before it can render a user's workspace.
// That request-bound lookup cannot be included in the instant navigation shell.
export const instant = false;

async function AccountWorkspace({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const account = await requireAccount(locale);
  const usage = await readUsage(getDatabase(), account.id);
  return <StudioRoot account={{
    name: account.name, plan: usage.plan, credits: usage.available, mock: usage.mock,
    projects: usage.projectCount, projectLimit: usage.projectLimit,
    storage: usage.storageBytes + usage.reservedStorageBytes, storageLimit: usage.storageLimitBytes,
  }}>{children}</StudioRoot>;
}

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const { studio, dialogs, hub, creative, production, editor, assets, generation,
    storyEditor, dialogue, characterKit, world, renderExport } = messages;
  return (
    <div className={styles.studio} data-studio="">
      <NextIntlClientProvider locale={locale} messages={{ studio, dialogs, hub, creative, production, editor,
        assets, generation, storyEditor, dialogue, characterKit, world, renderExport }}>
        <Suspense fallback={<p className={styles.loading} role="status">{studio.loading}</p>}>
          <AccountWorkspace>{children}</AccountWorkspace>
        </Suspense>
      </NextIntlClientProvider>
    </div>
  );
}
