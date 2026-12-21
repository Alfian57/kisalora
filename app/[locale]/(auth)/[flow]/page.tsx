import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { homePath, routing } from "@/i18n/routing";
import { getVerificationPage } from "@/lib/auth/verification-flow";
import { AuthAmbientPanel } from "./auth-ambient-panel";
import { AuthForm } from "./auth-form";
import { VerificationForm } from "./verification-form";
import styles from "./auth.module.css";
import { authFlows, isAuthFlow, type AuthFlow } from "./flows";

const languages = { en: "English", id: "Bahasa Indonesia" };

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
  if (flow === "verify-email") {
    const pending = await getVerificationPage();
    return pending
      ? <VerificationForm copy={messages.auth.verification} locale={locale} {...pending} />
      : <p className={styles.error} role="alert">{messages.auth.verification.contextExpired}</p>;
  }
  const google = Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
  return <AuthForm copy={messages.auth} flow={flow} google={google} locale={locale} />;
}

async function AuthPageContent({ params, searchParams }: PageProps<"/[locale]/[flow]">) {
  const [{ flow }, query] = await Promise.all([params, searchParams]);
  if (!isAuthFlow(flow)) notFound();
  const [locale, { auth, hero, navigation, publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  const home = homePath(locale);
  const { title, description } = auth.pages[flow];
  const localeSwitchQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const entry of Array.isArray(value) ? value : value ? [value] : []) {
      localeSwitchQuery.append(key, key === "callbackURL" && entry.startsWith(`${home}/`)
        ? `/${locale === "en" ? "id" : "en"}${entry.slice(home.length)}` : entry);
    }
  }
  const localeSwitchSuffix = localeSwitchQuery.size ? `?${localeSwitchQuery.toString()}` : "";

  return (
    <div className={styles.page}>
      <AuthAmbientPanel
        copy={auth.panel}
        pauseLabel={hero.pauseVideo}
        playLabel={hero.playVideo}
      />
      <div className={styles.pane}>
        <header className={styles.header}>
          <a className={styles.brand} href={home}>Kisalora</a>
          <nav aria-label={navigation.language} className={styles.languages}>
            {routing.locales.map((language) => language === locale ? (
              <span aria-current="page" key={language} lang={language}>
                <span aria-hidden="true">{language.toUpperCase()}</span>
                <span className="sr-only">{languages[language]}</span>
              </span>
            ) : (
              <a
                aria-label={languages[language]}
                href={`${homePath(language)}/${flow}${localeSwitchSuffix}`}
                hrefLang={language}
                key={language}
                lang={language}
              >
                {language.toUpperCase()}
              </a>
            ))}
          </nav>
        </header>
        <main className={styles.content}>
          <div className={styles.formArea}>
            <header className={styles.intro}>
              <h1 className={styles.title}>{title}</h1>
              <p>{description}</p>
            </header>
            <Suspense fallback={<p className={styles.loading} role="status">{auth.loading}</p>}>
              <LoginFields flow={flow} />
            </Suspense>
            <div className={styles.links}>
              {flow === "sign-in" ? (
                <p>{auth.noAccount} <a href={`${home}/sign-up`}>{auth.pages["sign-up"].title}</a></p>
              ) : flow === "sign-up" ? (
                <p>{auth.haveAccount} <a href={`${home}/sign-in`}>{auth.pages["sign-in"].title}</a></p>
              ) : (
                <>
                  <a href={`${home}/sign-in`}>{auth.backToSignIn}</a>
                  {flow === "reset-password" && (
                    <a href={`${home}/forgot-password`}>{auth.requestResetLink}</a>
                  )}
                </>
              )}
            </div>
          </div>
        </main>
        <footer className={styles.footer}>
          <a href={`${home}/support`}>{publicInfo.pages.support.title}</a>
          <a href={`${home}/privacy`}>{publicInfo.pages.privacy.title}</a>
        </footer>
      </div>
    </div>
  );
}

export default async function AuthPage(props: PageProps<"/[locale]/[flow]">) {
  const t = await getTranslations("auth");
  return <Suspense fallback={<main className={styles.page}><p className={styles.loading} role="status">{t("loading")}</p></main>}>
    <AuthPageContent {...props} />
  </Suspense>;
}
