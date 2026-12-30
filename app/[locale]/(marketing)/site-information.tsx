import type { Metadata } from "next";
import { getLocale, getMessages } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { homePath } from "@/i18n/routing";
import { buildAlternates, buildPublicRobots, buildSocialMetadata, type OgVariant } from "@/lib/seo";
import {
  AboutContent,
  InformationStructuredData,
  PolicyContent,
  SupportContent,
} from "./information-content";
import informationStyles from "./site-information.module.css";
import { LandingHeader } from "./landing-header";
import landingStyles from "./landing.module.css";

export const informationPages = ["about", "support", "privacy", "terms", "refund-policy", "acceptable-use"] as const;
export type InformationPage = (typeof informationPages)[number];

export async function PublicFooter({
  landing = false,
  currentPage,
}: { landing?: boolean; currentPage?: InformationPage } = {}) {
  const [locale, { publicInfo, navigation }] = await Promise.all([getLocale(), getMessages()]);
  const home = homePath(locale);
  const marketing = landing || currentPage !== undefined;
  return <footer className={marketing ? landingStyles.landingFooter : styles.bar}>
    <nav className={marketing ? landingStyles.footerInner : styles.barInner} aria-label={publicInfo.footer}>
      <a className={styles.brand} href={home}>Kisalora</a>
      <div className={marketing ? landingStyles.footerLinks : styles.navigation}>
        {marketing && <a href={landing ? "#pricing" : `${home}#pricing`}>{navigation.pricing}</a>}
        {informationPages.map((page) => (
          <a aria-current={currentPage === page ? "page" : undefined} key={page} href={`${home}/${page}`}>
            {publicInfo.pages[page].title}
          </a>
        ))}
      </div>
    </nav>
  </footer>;
}

export async function informationMetadata(page: InformationPage): Promise<Metadata> {
  const [locale, { publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  const { title, introduction } = publicInfo.pages[page];
  const path = `/${page}`;
  const socialTitle = page === "about" ? title : `${title} · Kisalora`;
  const variant: OgVariant =
    page === "about" ? "about" : page === "support" ? "support" : "legal";

  return {
    title: page === "about" ? { absolute: title } : title,
    description: introduction,
    alternates: buildAlternates(locale, path),
    robots: buildPublicRobots(),
    ...buildSocialMetadata({
      locale,
      path,
      title: socialTitle,
      description: introduction,
      variant,
      ogTitle: title,
    }),
  };
}

export async function Information({ page }: { page: InformationPage }) {
  const [locale, { navigation, publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  const home = homePath(locale);
  return (
    <div className={`${landingStyles.landingShell} ${informationStyles.shell}`}>
      <InformationStructuredData copy={publicInfo} locale={locale} page={page} />
      <a className={landingStyles.skipLink} href="#main-content">{navigation.skipToContent}</a>
      <LandingHeader path={`/${page}`} />
      <main id="main-content" tabIndex={-1}>
        {page === "about" ? (
          <AboutContent copy={publicInfo.pages.about} home={home} />
        ) : page === "support" ? (
          <SupportContent copy={publicInfo.pages.support} home={home} />
        ) : (
          <PolicyContent page={page} copy={publicInfo} home={home} />
        )}
      </main>
      <PublicFooter currentPage={page} />
    </div>
  );
}
