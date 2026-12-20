import type { Metadata } from "next";
import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import dialogs from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { StudioHeader } from "@/app/[locale]/(studio)/studio/studio-header";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { PasswordChangeForm } from "./password-change-form";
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

  return (
    <main className={styles.page}>
      <div aria-hidden="true" className={styles.backdrop} inert>
        <StudioHeader copy={messages.studio} locale={locale}>
          <a href={`/${locale}/studio/jobs`}>{messages.generation.jobs}</a>
          <a href={`/${locale}/studio/billing`}>{messages.billing.title}</a>
          <a href={`/${locale}/studio/portfolio`}>{messages.portfolio.settingsTitle}</a>
        </StudioHeader>
        <div className={workspace.content}>
          <p className={workspace.title}>{messages.studio.title}</p>
          <p className={workspace.intro}>{messages.studio.description}</p>
          <span className={workspace.primary}>{messages.studio.new}</span>
          <div className={workspace.grid}>
            <div className={styles.previewCard}><span /><span /></div>
            <div className={styles.previewCard}><span /><span /></div>
            <div className={styles.previewCard}><span /><span /></div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className={`${dialogs.veil} ${styles.veil}`} />
      <section aria-describedby="password-change-description" aria-labelledby="password-change-title" aria-modal="true"
        className={`${dialogs.surface} ${styles.dialog}`} role="dialog">
        <header className={dialogs.heading}>
          <h1 className={dialogs.title} id="password-change-title">{messages.passwordChange.title}</h1>
          <p className={dialogs.description} id="password-change-description">{messages.passwordChange.description}</p>
        </header>
        <PasswordChangeForm copy={messages.passwordChange} locale={locale} />
      </section>
    </main>
  );
}

function PasswordChangeLoading() {
  return (
    <main aria-busy="true" className={styles.page}>
      <section aria-label="Loading / Memuat" className={`${dialogs.surface} ${styles.dialog} ${styles.loading}`} role="status">
        <span aria-hidden="true" />
      </section>
    </main>
  );
}
