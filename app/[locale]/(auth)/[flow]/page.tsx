import type { Metadata } from "next";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageLoading } from "@/app/loading-state";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { Icon } from "@/app/studio-icon";
import { homePath, routing } from "@/i18n/routing";
import { getAuthConfig } from "@/lib/config";
import { resolvePostAuthDestination } from "@/lib/auth/post-auth-destination";
import { getVerificationPage } from "@/lib/auth/verification-flow";
import { getVerifiedSessionAccount } from "@/lib/auth/session";
import { getAccountBanContext } from "@/modules/account/moderation";
import logo from "@/public/brand/kisalora-studio-icon.png";
import { AuthAmbientPanel } from "./auth-ambient-panel";
import { AuthFeedback } from "./auth-feedback";
import { AuthForm } from "./auth-form";
import { VerificationForm } from "./verification-form";
import { BanAppealForm } from "./ban-appeal-form";
import styles from "./auth.module.css";
import { authFlows, isAuthFlow, type AuthFlow } from "./flows";
import chrome from "../../(studio)/studio/chrome/studio.module.css";

const languages = { en: "English", id: "Bahasa Indonesia" };

export function generateStaticParams() {
  return authFlows.map((flow) => ({ flow }));
}

export async function generateMetadata({ params }: PageProps<"/[locale]/[flow]">): Promise<Metadata> {
  const { flow } = await params;
  if (!isAuthFlow(flow)) notFound();
  const t = await getTranslations("auth");
  return {
    title: t(`pages.${flow}.title`),
    description: t(`pages.${flow}.description`),
    robots: { index: false, follow: false },
  };
}

async function LoginFields({ flow }: { flow: Exclude<AuthFlow, "account-banned"> }) {
  await connection();
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  if (flow === "verify-email") {
    const pending = await getVerificationPage();
    return pending
      ? <VerificationForm copy={messages.auth.verification} locale={locale} {...pending} />
      : <AuthFeedback tone="error">{messages.auth.verification.contextExpired}</AuthFeedback>;
  }
  const authCfg = getAuthConfig();
  const google = Boolean(authCfg.googleClientId && authCfg.googleClientSecret);
  return <AuthForm copy={messages.auth} flow={flow} google={google} locale={locale} />;
}

async function AuthPageContent({ params, searchParams }: PageProps<"/[locale]/[flow]">) {
  const [{ flow }, query] = await Promise.all([params, searchParams]);
  if (!isAuthFlow(flow)) notFound();
  const [locale, { auth, dialogs, navigation, publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  const home = homePath(locale);
  const rawCallback = typeof query.callbackURL === "string" ? query.callbackURL : Array.isArray(query.callbackURL) ? query.callbackURL[0] : "";
  let banContext: Awaited<ReturnType<typeof getAccountBanContext>> = null;
  if (flow === "account-banned") {
    await connection();
    const account = await getVerifiedSessionAccount();
    if (!account) redirect(`${home}/sign-in`);
    if (account.role === "admin") redirect(`${home}/admin`);
    banContext = await getAccountBanContext(account.id, !rawCallback);
    if (banContext?.active && rawCallback) redirect(`${home}/account-banned`);
    if (!banContext) {
      const destination = await resolvePostAuthDestination({
        userId: account.id,
        role: account.role,
        mustChangePassword: account.mustChangePassword,
        locale,
        requestedCallback: rawCallback,
      });
      redirect(destination);
    }
  }
  const { title, description } = banContext && !banContext.active
    ? { title: auth.accountBan.restoredTitle, description: auth.accountBan.restoredDescription }
    : auth.pages[flow];
  const localeSwitchQuery = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const entry of Array.isArray(value) ? value : value ? [value] : []) {
      localeSwitchQuery.append(key, key === "callbackURL" && entry.startsWith(`${home}/`)
        ? `/${locale === "en" ? "id" : "en"}${entry.slice(home.length)}` : entry);
    }
  }
  const localeSwitchSuffix = localeSwitchQuery.size ? `?${localeSwitchQuery.toString()}` : "";
  const callbackSuffix = rawCallback ? `?${new URLSearchParams({ callbackURL: rawCallback }).toString()}` : "";

  return (
    <main className={`${chrome.studio} ${styles.page}`} data-flow={flow} data-studio="">
      <AuthAmbientPanel copy={auth.preview}>
        <a className={`${chrome.brand} ${styles.artBrand}`} href={home}>
          <Image alt="" src={logo} width={32} height={32} sizes="32px" />
          <span>Kisalora Studio</span>
        </a>
      </AuthAmbientPanel>
      <div className={styles.access} data-flow={flow}>
        <header className={styles.toolbar}>
          <nav aria-label={navigation.language} className={styles.languages}>
            <Icon name="globe" size={15} />
            {routing.locales.map((language) => language === locale ? (
              <span aria-current="page" key={language} lang={language}>
                <span aria-hidden="true">{language.toUpperCase()}</span>
                <span className="sr-only">{languages[language]}</span>
              </span>
            ) : (
              <a
                aria-label={`${language.toUpperCase()} — ${languages[language]}`}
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
        <section className={styles.formArea} data-flow={flow} aria-labelledby="auth-title">
          <header className={styles.intro}>
            <h1 className={styles.title} id="auth-title">{title}</h1>
            <p>{description}</p>
          </header>
          <Suspense fallback={<ContentSkeleton className={styles.formLoading} label={auth.loading}>
            <SkeletonBlock className={styles.loadingField} />
            <SkeletonBlock className={styles.loadingField} />
            <SkeletonBlock className={styles.loadingField} />
            <SkeletonBlock className={styles.loadingButton} />
            <SkeletonBlock className={styles.loadingDivider} />
          </ContentSkeleton>}>
            {flow === "account-banned"
              ? banContext && (
                  <BanAppealForm
                    key={banContext.ban.id}
                    {...banContext}
                    copy={auth.accountBan}
                    dialogCopy={{ cancel: dialogs.cancel, close: dialogs.close }}
                    locale={locale}
                  />
                )
              : <LoginFields flow={flow} />}
          </Suspense>
          {flow !== "account-banned" && <div className={styles.links}>
            {flow === "sign-in" ? (
              <p>{auth.noAccount} <a href={`${home}/sign-up${callbackSuffix}`}>{auth.pages["sign-up"].title}</a></p>
            ) : flow === "sign-up" ? (
              <p>{auth.haveAccount} <a href={`${home}/sign-in${callbackSuffix}`}>{auth.pages["sign-in"].title}</a></p>
            ) : (
              <>
                <a href={`${home}/sign-in${callbackSuffix}`}>{auth.backToSignIn}</a>
                {flow === "reset-password" && (
                  <a href={`${home}/forgot-password`}>{auth.requestResetLink}</a>
                )}
              </>
            )}
          </div>}
          {(flow === "sign-in" || flow === "sign-up") && (
            <nav aria-label={publicInfo.relatedPolicies} className={styles.legalLinks}>
              <a href={`${home}/terms`}>{publicInfo.pages.terms.title}</a>
              <span aria-hidden="true">·</span>
              <a href={`${home}/privacy`}>{publicInfo.pages.privacy.title}</a>
              <span aria-hidden="true">·</span>
              <a href={`${home}/refund-policy`}>{publicInfo.pages["refund-policy"].title}</a>
              <span aria-hidden="true">·</span>
              <a href={`${home}/acceptable-use`}>{publicInfo.pages["acceptable-use"].title}</a>
            </nav>
          )}
        </section>
      </div>
    </main>
  );
}

export default async function AuthPage(props: PageProps<"/[locale]/[flow]">) {
  const t = await getTranslations("auth");
  return <Suspense fallback={<PageLoading label={t("loading")} />}>
    <AuthPageContent {...props} />
  </Suspense>;
}
