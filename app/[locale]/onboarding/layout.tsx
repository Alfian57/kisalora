import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";
import { AppShellSkeleton } from "@/app/studio-skeletons";
import { ForcedPasswordChangeDialog } from "@/app/password-change/forced-password-change-dialog";
import { requireAuthenticatedAccount } from "@/lib/auth/session";
import styles from "../(studio)/studio/chrome/studio.module.css";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: { absolute: "Kisalora Onboarding" },
  description: "Choose your creative goal and starter universe in Kisalora.",
};

export const instant = false;

async function OnboardingGate({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const account = await requireAuthenticatedAccount(locale);
  if (account.role === "admin") redirect(`/${locale}/admin`);
  if (account.mustChangePassword) {
    return (
      <main style={{ padding: "2rem 1.25rem", minHeight: "100dvh" }}>
        <ForcedPasswordChangeDialog copy={messages.passwordChange} />
      </main>
    );
  }
  return <main style={{ padding: "2rem 1.25rem", minHeight: "100dvh" }}>{children}</main>;
}

export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const { studio, passwordChange, onboardingPage } = messages;
  return (
    <div className={styles.studio} data-studio="">
      <NextIntlClientProvider locale={locale} messages={{ studio, passwordChange, onboardingPage }}>
        <Suspense fallback={<AppShellSkeleton label={studio.loading} variant="minimal" />}>
          <OnboardingGate>{children}</OnboardingGate>
        </Suspense>
      </NextIntlClientProvider>
    </div>
  );
}
