import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { homePath, routing } from "@/i18n/routing";
import styles from "@/app/workspace.module.css";
import { AuthForm } from "./auth-form";
import { authFlows, isAuthFlow, type AuthFlow } from "./flows";

export function generateStaticParams() {
  return authFlows.map((flow) => ({ flow }));
}

export async function generateMetadata({ params }: PageProps<"/[locale]/[flow]">): Promise<Metadata> {
  const { flow } = await params;
  if (!isAuthFlow(flow)) notFound();
  const t = await getTranslations("auth");
  return { title: `${t(`pages.${flow}.title`)} · Kisalora`, robots: { index: false } };
}

async function LoginFields({ flow }: { flow: AuthFlow }) {
  await connection();
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const google = Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
  return <AuthForm copy={messages.auth} flow={flow} google={google} locale={locale} />;
}

async function AuthPageContent({ params }: PageProps<"/[locale]/[flow]">) {
  const { flow } = await params;
  if (!isAuthFlow(flow)) notFound();
  const [locale, t] = await Promise.all([getLocale(), getTranslations("auth")]);
  const alternate = routing.locales.find((value) => value !== locale);

  return (
    <div className={styles.page}>
      <header className={styles.bar}>
        <nav className={styles.barInner}>
          <a className={styles.brand} href={homePath(locale)}>Kisalora</a>
          {alternate && <a href={`/${alternate}/${flow}`} hrefLang={alternate}>{alternate.toUpperCase()}</a>}
        </nav>
      </header>
      <main className={styles.content}>
        <div className={`${styles.panel} ${styles.narrow}`}>
          <h1 className={styles.title}>{t(`pages.${flow}.title`)}</h1>
          <p className={styles.intro}>{t(`pages.${flow}.description`)}</p>
          <Suspense fallback={<p role="status">{t("loading")}</p>}>
            <LoginFields flow={flow} />
          </Suspense>
          <div className={styles.links}>
            {flow !== "sign-in" && <a href={`/${locale}/sign-in`}>{t("pages.sign-in.title")}</a>}
            {flow === "sign-in" && <a href={`/${locale}/sign-up`}>{t("pages.sign-up.title")}</a>}
            {(flow === "sign-in" || flow === "reset-password") && (
              <a href={`/${locale}/forgot-password`}>{t("pages.forgot-password.title")}</a>
            )}
            {flow === "sign-in" && <a href={`/${locale}/verify-email`}>{t("resend")}</a>}
          </div>
        </div>
      </main>
    </div>
  );
}

export default async function AuthPage(props: PageProps<"/[locale]/[flow]">) {
  const t = await getTranslations("auth");
  return <Suspense fallback={<main className={styles.content}><p role="status">{t("loading")}</p></main>}>
    <AuthPageContent {...props} />
  </Suspense>;
}
