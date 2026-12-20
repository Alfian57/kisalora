import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { requireAccount } from "@/lib/auth/session";
import styles from "@/app/workspace.module.css";
import { SignOut } from "./studio-actions";
import { StudioHeader } from "./studio-header";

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
  const [locale, { studio, dialogs }] = await Promise.all([getLocale(), getMessages()]);
  return (
    <div className={styles.page}>
      <StudioHeader copy={studio} locale={locale}>
        <Suspense><AccountActions /></Suspense>
      </StudioHeader>
      <main className={styles.content}>
        <Suspense fallback={<p role="status">{studio.loading}</p>}>
          <NextIntlClientProvider locale={locale} messages={{ dialogs }}>{children}</NextIntlClientProvider>
        </Suspense>
      </main>
    </div>
  );
}
