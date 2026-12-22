import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoadingState } from "@/app/loading-state";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { homePath } from "@/i18n/routing";
import { activePlanCatalog } from "@/modules/plans/service";
import { FilmSequence } from "./film-sequence";
import { HeroVideo } from "./hero-video";
import { LandingHeader } from "./landing-header";
import { FilmOpening, FilmOutro, LandingFaq, PricingSection } from "./landing-sections";
import styles from "./landing.module.css";
import { ProductionRail } from "./production-rail";
import { PublicFooter } from "./site-information";
import { SubscriptionComparison } from "./subscription-comparison";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");

  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function LandingPage() {
  const [locale, t, { landing }] = await Promise.all([getLocale(), getTranslations(), getMessages()]);
  const signUp = `${homePath(locale)}/sign-up`;

  return (
    <div className={styles.landingShell}>
      <a className={styles.skipLink} href="#main-content">
        {t("navigation.skipToContent")}
      </a>
      <LandingHeader landing />

      <main id="main-content" tabIndex={-1}>
        <section aria-labelledby="hero-title" className={styles.heroBand}>
          <div className={styles.hero}>
            <div className={styles.heroContent}>
              <h1 className={styles.wordmark} id="hero-title">Kisalora</h1>
              <div className={styles.heroDetails}>
                <p className={styles.heroDescription}>{t("hero.description")}</p>
                <a className={styles.heroAction} href={signUp}>
                  <span>{t("hero.start")}</span>
                  <span className={styles.arrow} aria-hidden="true">→</span>
                </a>
              </div>
            </div>
            <HeroVideo loadingLabel={t("hero.loadingVideo")} playLabel={t("hero.playVideo")} pauseLabel={t("hero.pauseVideo")} />
          </div>
        </section>

        <FilmOpening />
        <FilmSequence copy={landing.film} playLabel={t("landing.film.play")} pauseLabel={t("landing.film.pause")} />
        <ProductionRail
          copy={landing.production}
          playLabel={t("hero.playVideo")}
          pauseLabel={t("hero.pauseVideo")}
        />
        <Suspense fallback={<LoadingState className={styles.planLoading} label={t("pricing.loading")} />}>
          <DynamicPlanSections />
        </Suspense>
        <LandingFaq />
        <FilmOutro />
      </main>

      <PublicFooter landing />
    </div>
  );
}

async function DynamicPlanSections() {
  await connection();
  const catalog = await activePlanCatalog();
  return <>
    <SubscriptionComparison catalog={catalog} />
    <PricingSection catalog={catalog} />
  </>;
}
