import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { requireAccount } from "@/lib/auth/session";
import styles from "@/app/workspace.module.css";
import { SignOut } from "./studio-actions";

export const metadata: Metadata = { robots: { index: false } };

async function AccountActions() {
  const [locale, t, generation, billing, portfolio] = await Promise.all([
    getLocale(), getTranslations("studio"), getTranslations("generation"), getTranslations("billing"), getTranslations("portfolio"),
  ]);
  await requireAccount(locale);
  return (
    <>
      <a href={`/${locale}/studio/jobs`}>{generation("jobs")}</a>
      <a href={`/${locale}/studio/billing`}>{billing("title")}</a>
      <a href={`/${locale}/studio/portfolio`}>{portfolio("settingsTitle")}</a>
      <SignOut destination={`/${locale}/sign-in`} failed={t("signOutFailed")} label={t("signOut")} />
    </>
  );
}

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("studio")]);
  return (
    <div className={styles.page}>
      <header className={styles.bar}>
        <div className={styles.barInner}>
          <a className={styles.brand} href={`/${locale}/studio`}>Kisalora</a>
          <nav aria-label={t("navigation")} className={styles.navigation}>
            <a href={`/${locale}/studio`}>{t("title")}</a>
            <a href={`/${locale}/studio/settings`}>{t("settings")}</a>
            <Suspense><AccountActions /></Suspense>
          </nav>
        </div>
      </header>
      <main className={styles.content}>
        <Suspense fallback={<p role="status">{t("loading")}</p>}>{children}</Suspense>
      </main>
    </div>
  );
}
