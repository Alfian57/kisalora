import { getLocale, getMessages } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { LandingHeader } from "./landing-header";

export const informationPages = ["about", "support", "privacy", "terms", "acceptable-use"] as const;
type InformationPage = (typeof informationPages)[number];

export async function PublicFooter() {
  const [locale, { publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  return <footer className={styles.bar}>
    <nav className={styles.barInner} aria-label={publicInfo.footer}>
      <a className={styles.brand} href={`/${locale}`}>Kisalora</a>
      <div className={styles.navigation}>
        {informationPages.map((page) => <a key={page} href={`/${locale}/${page}`}>{publicInfo.pages[page].title}</a>)}
      </div>
    </nav>
  </footer>;
}

export async function Information({ page }: { page: InformationPage }) {
  const [locale, { publicInfo }] = await Promise.all([getLocale(), getMessages()]);
  const { title, paragraphs } = publicInfo.pages[page];
  const isPolicy = page === "privacy" || page === "terms" || page === "acceptable-use";
  return <>
    <LandingHeader path={`/${page}`} />
    <main className={styles.content}>
      <article className={`${styles.panel} ${styles.narrow}`}>
        <h1 className={styles.title}>{title}</h1>
        {isPolicy && <p className={styles.intro}>{publicInfo.draft}</p>}
        {paragraphs.map((paragraph) => <p className={styles.cardText} key={paragraph}>{paragraph}</p>)}
        {page === "support" && <div className={styles.actions}>
          <a className={styles.secondary} href={`/${locale}/forgot-password`}>{publicInfo.reset}</a>
          <a className={styles.secondary} href={`/${locale}/studio/settings`}>{publicInfo.settings}</a>
        </div>}
      </article>
    </main>
    <PublicFooter />
  </>;
}
