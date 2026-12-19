import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { homePath, routing } from "@/i18n/routing";
import logo from "@/public/brand/kisalora-logo-approved.png";
import styles from "./landing.module.css";

const languages = { en: "English", id: "Bahasa Indonesia" };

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
      <a href={`${sectionBase}#pricing`}>{t("pricing")}</a>
      <a href={`${home}/sign-in`}>{t("signIn")}</a>
    </>
  );

  return (
    <header className={landing ? `${styles.header} ${styles.landingHeader}` : styles.header} id="top">
      <div className={styles.headerInner}>
        {!landing && (
          <a className={styles.brand} href={home}>
            <Image
              alt="Kisalora"
              className={styles.brandImage}
              sizes="(max-width: 760px) 134px, 188px"
              src={logo}
            />
          </a>
        )}

        <nav aria-label={t("primary")} className={styles.desktopNav}>
          {sectionLinks}
        </nav>

        <div className={styles.headerActions}>
          <nav aria-label={t("language")} className={styles.localeNav}>
            {routing.locales.map((language) => (
              <a
                aria-current={locale === language ? "page" : undefined}
                aria-label={languages[language]}
                href={`${homePath(language)}${path}`}
                hrefLang={language}
                key={language}
                lang={language}
              >
                {language.toUpperCase()}
              </a>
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
