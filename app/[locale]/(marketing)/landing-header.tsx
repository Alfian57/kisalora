import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { Tooltip } from "@/app/studio-tooltip";
import { homePath, routing, type Locale } from "@/i18n/routing";
import { getAccount } from "@/lib/auth/session";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import logo from "@/public/brand/kisalora-wordmark-transparent.png";
import styles from "./landing.module.css";

const languages = { en: "English", id: "Bahasa Indonesia" };

function AccountAction({
  locale,
  signInLabel,
  studioLabel,
  adminLabel,
}: {
  locale: Locale;
  signInLabel: string;
  studioLabel: string;
  adminLabel: string;
}) {
  return (
    <Suspense fallback={<ContentSkeleton className={styles.accountLoading} label={signInLabel}>
      <SkeletonBlock className={styles.accountLoadingText} />
    </ContentSkeleton>}>
      <ResolvedAccountAction adminLabel={adminLabel} locale={locale} signInLabel={signInLabel} studioLabel={studioLabel} />
    </Suspense>
  );
}

async function ResolvedAccountAction({
  locale,
  signInLabel,
  studioLabel,
  adminLabel,
}: {
  locale: Locale;
  signInLabel: string;
  studioLabel: string;
  adminLabel: string;
}) {
  const account = await getAccount();
  const home = homePath(locale);
  const href = account ? `${home}/${account.role === "admin" ? "admin" : "studio"}` : `${home}/sign-in`;
  let label = signInLabel;
  if (account) label = account.role === "admin" ? adminLabel : studioLabel;

  return (
    <a href={href}>{label}</a>
  );
}

export async function LandingHeader({
  path = "",
  landing = false,
}: {
  path?: "" | `/${string}`;
  landing?: boolean;
}) {
  const t = await getTranslations("navigation");
  const locale = await getLocale();
  const home = homePath(locale);
  const sectionBase = landing ? "" : home;
  const signUp = `${home}/sign-up`;

  const sectionLinks = (
    <>
      {landing && <a href="#features">{t("features")}</a>}
      <a href={`${sectionBase}#workflow`}>{t("workflow")}</a>
      <a href={`${sectionBase}#example`}>{t("example")}</a>
      <a href={`${sectionBase}#mcp`}>{t("mcp")}</a>
      <a href={`${sectionBase}#pricing`}>{t("pricing")}</a>
      <AccountAction adminLabel={t("admin")} locale={locale} signInLabel={t("signIn")} studioLabel={t("openStudio")} />
    </>
  );

  return (
    <header className={landing ? `${styles.header} ${styles.landingHeader}` : styles.header} id="top">
      <div className={styles.headerInner}>
        <a className={styles.brand} href={home}>
          <Image
            alt="Kisalora"
            className={styles.brandImage}
            loading="eager"
            sizes={landing ? "40px" : "(max-width: 760px) 134px, 188px"}
            src={landing ? emblem : logo}
          />
        </a>

        <nav aria-label={t("primary")} className={styles.desktopNav}>
          {sectionLinks}
        </nav>

        <div className={styles.headerActions}>
          <nav aria-label={t("language")} className={styles.localeNav}>
            {routing.locales.map((language) => (
              <Tooltip key={language} content={languages[language]} side="bottom">
                <a
                  aria-current={locale === language ? "page" : undefined}
                  aria-label={`${language.toUpperCase()} — ${languages[language]}`}
                  href={`${homePath(language)}${path}`}
                  hrefLang={language}
                  lang={language}
                >
                  {language.toUpperCase()}
                </a>
              </Tooltip>
            ))}
          </nav>

          {/* The browser can toggle the native disclosure before hydration. */}
          <details className={styles.mobileMenu} suppressHydrationWarning>
            <summary>{t("menu")}</summary>
            <nav aria-label={t("primary")} className={styles.mobileNav}>
              {sectionLinks}
              {landing && <a href={signUp}>{t("start")}</a>}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
