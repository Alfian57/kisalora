import { Suspense, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { BrowseUrlProvider } from "@/app/browse-url";
import { AppShellSkeleton, HubPageSkeleton } from "@/app/studio-skeletons";
import { getDatabase } from "@/db/client";
import type { Locale } from "@/i18n/routing";
import { accountCanChangePassword, type getAccount } from "@/lib/auth/session";
import { userAvatarUrl } from "@/modules/asset/avatar";
import { readUsage } from "@/modules/credit/usage";
import { getStudioSidebarData } from "@/modules/universe/hub";
import { StudioRoot, type StudioAccount } from "../../../(studio)/studio/chrome/studio-root";
import chrome from "../../../(studio)/studio/chrome/studio.module.css";
import { LandingHeader } from "../../landing-header";
import { PublicFooter } from "../../site-information";
import css from "./creator-portfolio.module.css";

export async function CreatorPageShell({
  locale,
  path,
  isOwner,
  account,
  children,
}: {
  locale: Locale;
  path: "" | `/${string}`;
  isOwner: boolean;
  account: Awaited<ReturnType<typeof getAccount>>;
  children: ReactNode;
}) {
  const [navT, messages] = await Promise.all([
    getTranslations("navigation"),
    getMessages(),
  ]);
  const useStudio = Boolean(
    isOwner && account && account.role !== "admin" && !account.mustChangePassword,
  );

  if (useStudio && account) {
    const [usage, canChangePassword, sidebar] = await Promise.all([
      readUsage(getDatabase(), account.id),
      accountCanChangePassword(account.id),
      getStudioSidebarData(account.id),
    ]);
    const studioAccount: StudioAccount = {
      name: account.name,
      avatarUrl: userAvatarUrl(account.id, account.image),
      canChangePassword,
      plan: usage.plan,
      credits: usage.available,
      mock: usage.mock,
      projects: usage.projectCount,
      projectLimit: usage.projectLimit,
      storage: usage.storageBytes + usage.reservedStorageBytes,
      storageLimit: usage.storageLimitBytes,
    };
    const studioMessages = {
      dialogs: messages.dialogs,
      hub: messages.hub,
      marketplace: messages.marketplace,
      passwordChange: messages.passwordChange,
      studio: messages.studio,
      teams: messages.teams,
    };

    return (
      <>
        <a className={css.skipLink} href="#main-content">
          {navT("skipToContent")}
        </a>
        <NextIntlClientProvider locale={locale} messages={studioMessages}>
          <div className={chrome.studio} data-studio="">
            <Suspense fallback={<AppShellSkeleton label={messages.studio.loading} variant="studio" />}>
              <StudioRoot account={studioAccount} sidebar={sidebar}>
                <div className={css.studioPage} id="main-content" tabIndex={-1}>
                  {children}
                </div>
              </StudioRoot>
            </Suspense>
          </div>
        </NextIntlClientProvider>
      </>
    );
  }

  return (
    <>
      <a className={css.skipLink} href="#main-content">
        {navT("skipToContent")}
      </a>
      <LandingHeader path={path} />
      <NextIntlClientProvider locale={locale} messages={{ dialogs: messages.dialogs }}>
        <div className={`${chrome.studio} ${css.publicShell}`} data-studio="">
          <Suspense fallback={<HubPageSkeleton label={messages.studio.loading} variant="profile" tabs={2} />}>
            <BrowseUrlProvider>
              <main className={css.publicPage} id="main-content" tabIndex={-1}>
                {children}
              </main>
            </BrowseUrlProvider>
          </Suspense>
        </div>
      </NextIntlClientProvider>
      <PublicFooter />
    </>
  );
}
