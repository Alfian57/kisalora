import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { homePath, routing } from "@/i18n/routing";
import logo from "@/public/brand/kisalora-logo-approved.png";
import styles from "./landing.module.css";

const languages = { en: "English", id: "Bahasa Indonesia" };

export async function LandingHeader({ path = "" }: { path?: "" | `/${string}` }) {
  const t = await getTranslations("navigation");
  const locale = await getLocale();

  const sectionLinks = (
    <>
      <a href={`${homePath(locale)}#workflow`}>{t("workflow")}</a>
      <a href={`${homePath(locale)}#example`}>{t("example")}</a>
      <a href={`/${locale}/pricing`}>{t("pricing")}</a>
      <a href={`/${locale}/sign-in`}>{t("signIn")}</a>
    </>
  );

  return (
    <header className={styles.header} id="top">
      <div className={styles.headerInner}>
        <a className={styles.brand} href={homePath(locale)}>
          <Image
            alt="Kisalora"
            className={styles.brandImage}
            sizes="(max-width: 760px) 134px, 188px"
            src={logo}
          />
        </a>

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

          <details className={styles.mobileMenu}>
            <summary>{t("menu")}</summary>
            <nav aria-label={t("primary")} className={styles.mobileNav}>
              {sectionLinks}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
