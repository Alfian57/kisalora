import type { Metadata } from "next";
import { Suspense } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { ProjectHub } from "@/app/[locale]/(studio)/studio/hub/project-hub";
import { StudioRoot, type StudioAccount } from "@/app/[locale]/(studio)/studio/chrome/studio-root";
import studioStyles from "@/app/[locale]/(studio)/studio/chrome/studio.module.css";
import { ForcedPasswordChangeDialog } from "./forced-password-change-dialog";
import styles from "./password-change.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("passwordChange");
  return { title: `${t("title")} · Kisalora`, robots: { index: false } };
}

export default function PasswordChangePage() {
  return (
    <Suspense fallback={<PasswordChangeLoading />}>
      <PasswordChangeContent />
    </Suspense>
  );
}

async function PasswordChangeContent() {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAuthenticatedAccount(locale);
  if (!account.mustChangePassword) redirect(`/${locale}/studio`);
  const studioAccount: StudioAccount = {
    name: account.name, plan: "", credits: 0, mock: false,
    projects: 0, projectLimit: 1, storage: 0, storageLimit: 1, restricted: true,
  };

  return (
    <div className={studioStyles.studio} data-studio="">
      <NextIntlClientProvider locale={locale} messages={{ studio: messages.studio, hub: messages.hub, dialogs: messages.dialogs }}>
        <StudioRoot account={studioAccount} modal={<ForcedPasswordChangeDialog copy={messages.passwordChange} locale={locale} />}>
          <ProjectHub projects={[]} folders={[]} resume={null} total={0} nextCursor={null}
            counts={{ all: 0, favorites: 0, shared: 0, archived: 0, trash: 0 }} view="all" />
        </StudioRoot>
      </NextIntlClientProvider>
    </div>
  );
}

function PasswordChangeLoading() {
  return (
    <main aria-busy="true" className={styles.loadingPage}>
      <section aria-label="Loading / Memuat" className={styles.loading} role="status">
        <span aria-hidden="true" />
      </section>
    </main>
  );
}
