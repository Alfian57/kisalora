import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { homePath } from "@/i18n/routing";
import { activePlanCatalog } from "@/modules/plans/service";
import { FilmSequence } from "./film-sequence";
import { HeroVideo } from "./hero-video";
import { LandingHeader } from "./landing-header";
import { FilmOpening, FilmOutro, LandingFaq, PricingSection } from "./landing-sections";
import styles from "./landing.module.css";
import { McpSetupSection } from "./mcp-setup-section";
import { ProductionRail } from "./production-rail";
import { PublicFooter } from "./site-information";
import { SubscriptionComparison } from "./subscription-comparison";
import { SupportChatWidget } from "../support-chat-widget";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");

  return {
    title: t("title"),
    description: t("description"),
  };
}

export default async function LandingPage() {
  const [locale, t, { landing }] = await Promise.all([getLocale(), getTranslations(), getMessages()]);
  const home = homePath(locale);
  const signUp = `${home}/sign-up`;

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
            <HeroVideo loadingLabel={t("hero.loadingVideo")} />
          </div>
        </section>

        <FilmOpening />
        <FilmSequence copy={landing.film} />
        <ProductionRail copy={landing.production} />
        <McpSetupSection locale={locale} />
        <Suspense fallback={<ContentSkeleton className={`${styles.planLoading} ${styles.planSkeleton}`} label={t("pricing.loading")}>
          <SkeletonBlock className={styles.planSkeletonHeading} />
          <SkeletonBlock className={styles.planSkeletonIntro} />
          <div className={styles.planSkeletonCards}>
            {Array.from({ length: 4 }, (_, index) => <div className={styles.planSkeletonCard} key={index}>
              <SkeletonBlock className={styles.planSkeletonTitle} />
              <SkeletonBlock className={styles.planSkeletonPrice} />
              <SkeletonBlock className={styles.planSkeletonLine} />
              <SkeletonBlock className={styles.planSkeletonLine} />
              <SkeletonBlock className={styles.planSkeletonLineShort} />
              <SkeletonBlock className={styles.planSkeletonButton} />
            </div>)}
          </div>
          <SkeletonBlock className={styles.planSkeletonComparison} />
        </ContentSkeleton>}>
          <DynamicPlanSections />
        </Suspense>
        <LandingFaq />
        <FilmOutro />
      </main>

      <PublicFooter landing />
      <SupportChatWidget locale={locale} />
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
