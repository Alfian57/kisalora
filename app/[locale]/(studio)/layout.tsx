import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { PageLoading } from "@/app/loading-state";
import { eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { accountCanChangePassword, requireAuthenticatedAccount } from "@/lib/auth/session";
import { createLogger } from "@/lib/logger";
import { readUsage } from "@/modules/credit/usage";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { getStudioSidebarData, type StudioSidebarData } from "@/modules/universe/hub";
import { ensureWelcomeSampleProject } from "@/modules/universe/onboarding";
import { ForcedPasswordChangeDialog } from "@/app/password-change/forced-password-change-dialog";
import { StudioRoot, type StudioAccount } from "./studio/chrome/studio-root";
import styles from "./studio/chrome/studio.module.css";

const log = createLogger("studio");

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: { absolute: "Kisalora Studio" },
  description: "Kisalora creative universe studio for developing characters, worlds, storyboards, and AI film sequences.",
};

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
    const emptySidebar: StudioSidebarData = {
      folders: [],
      counts: { all: 0, favorites: 0, shared: 0, archived: 0, templates: 0 },
    };
    return <StudioRoot account={restrictedAccount} sidebar={emptySidebar}
      modal={<ForcedPasswordChangeDialog copy={messages.passwordChange} />}>
      {children}
    </StudioRoot>;
  }
  const db = getDatabase();
  const [userRow] = await db
    .select({
      tourState: user.tourState,
      onboardingCompletedAt: user.onboardingCompletedAt,
      sampleProjectSeededAt: user.sampleProjectSeededAt,
    })
    .from(user)
    .where(eq(user.id, account.id))
    .limit(1);

  if (userRow?.onboardingCompletedAt && !userRow.sampleProjectSeededAt) {
    await ensureWelcomeSampleProject(account.id, locale).catch((err) => {
      log.warn("Auto-seeding welcome sample project failed", {
        error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
      });
    });
  }

  const [usage, canChangePassword, sidebar] = await Promise.all([
    readUsage(db, account.id),
    accountCanChangePassword(account.id),
    getStudioSidebarData(account.id),
  ]);
  return <StudioRoot account={{
    name: account.name, avatarUrl: userAvatarUrl(account.id, account.image),
    canChangePassword, plan: usage.plan, credits: usage.available, mock: usage.mock,
    projects: usage.projectCount, projectLimit: usage.projectLimit,
    storage: usage.storageBytes + usage.reservedStorageBytes, storageLimit: usage.storageLimitBytes,
    tourState: userRow?.tourState ?? {},
  }} sidebar={sidebar}>{children}</StudioRoot>;
}

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const { studio, dialogs, hub, creative, production, editor, assets, generation,
    storyEditor, dialogue, characterKit, world, renderExport, passwordChange, portfolio,
    relationships, persona, templates, places, worldDetails, analytics, aiStudio, tickets,
    universeUx, templateLibrary, teams, lipSync, trailer } = messages;
  return (
    <div className={styles.studio} data-studio="">
      <NextIntlClientProvider locale={locale} messages={{ studio, dialogs, hub, creative, production, editor,
        assets, generation, storyEditor, dialogue, characterKit, world, renderExport, passwordChange, portfolio,
        relationships, persona, templates, places, worldDetails, analytics, aiStudio, tickets, universeUx,
        templateLibrary, teams, lipSync, trailer }}>
        <Suspense fallback={<PageLoading label={studio.loading} />}>
          <AccountWorkspace>{children}</AccountWorkspace>
        </Suspense>
      </NextIntlClientProvider>
    </div>
  );
}
