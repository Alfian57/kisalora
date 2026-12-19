import type { Metadata } from "next";
import { Suspense } from "react";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import { SignOut } from "@/app/[locale]/(studio)/studio/studio-actions";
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
      <section aria-labelledby="password-change-title" aria-modal="true" className={styles.dialog} role="dialog">
        <a className={styles.brand} href={`/${locale}`}>Kisalora</a>
        <p className={styles.kicker}>{messages.passwordChange.kicker}</p>
        <h1 className={styles.title} id="password-change-title">{messages.passwordChange.title}</h1>
        <p className={styles.description}>{messages.passwordChange.description}</p>
        <PasswordChangeForm copy={messages.passwordChange} locale={locale} />
        <footer className={styles.footer}>
          <SignOut
            destination={`/${locale}/sign-in`}
            failed={messages.studio.signOutFailed}
            label={messages.studio.signOut}
          />
        </footer>
      </section>
    </main>
  );
}

function PasswordChangeLoading() {
  return (
    <main aria-busy="true" className={styles.page}>
      <section aria-label="Loading / Memuat" className={`${styles.dialog} ${styles.loading}`} role="status">
        <span aria-hidden="true" />
      </section>
    </main>
  );
}
