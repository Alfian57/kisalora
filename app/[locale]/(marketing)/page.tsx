import type { Metadata } from "next";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import portal from "@/public/marketing/hero-forest-portal.webp";
import { LandingHeader } from "./landing-header";
import styles from "./landing.module.css";
import { WorldExample } from "./world-example";

const workflowSteps = ["world", "character", "scene"] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");

  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function LandingPage() {
  const t = await getTranslations();
  const locale = await getLocale();

  return (
    <>
      <a className={styles.skipLink} href="#main-content">
        {t("navigation.skipToContent")}
      </a>
      <LandingHeader />

      <main id="main-content" tabIndex={-1}>
        <section aria-labelledby="hero-title" className={styles.hero}>
          <div className={styles.heroContent}>
            <p className={styles.eyebrow}>{t("hero.preview")}</p>
            <h1 id="hero-title">{t("hero.title")}</h1>
            <p className={styles.heroDescription}>{t("hero.description")}</p>
            <div className={styles.heroActions}>
              <a className={styles.primaryAction} href={`/${locale}/sign-up`}>
                {t("hero.start")} <span aria-hidden="true">→</span>
              </a>
              <a className={styles.secondaryAction} href="#example">
                {t("hero.example")}
              </a>
            </div>
          </div>

          <div className={styles.heroArt}>
            <Image
              alt=""
              className={styles.heroImage}
              fill
              preload
              sizes="100vw"
              src={portal}
            />
          </div>
        </section>

        <section aria-labelledby="workflow-title" className={styles.workflow} id="workflow">
          <div className={styles.container}>
            <h2 className={styles.sectionTitle} id="workflow-title">
              {t("workflow.title")}
            </h2>
            <ol className={styles.steps} role="list">
              {workflowSteps.map((step) => (
                <li key={step}>
                  <h3>{t(`workflow.${step}.title`)}</h3>
                  <p>{t(`workflow.${step}.description`)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <WorldExample />
      </main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <small>Kisalora</small>
          <a href="#top">
            {t("navigation.backToTop")} <span aria-hidden="true">↑</span>
          </a>
        </div>
      </footer>
    </>
  );
}
