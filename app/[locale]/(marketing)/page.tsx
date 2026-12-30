import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { Suspense } from "react";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { homePath } from "@/i18n/routing";
import { CacheTag } from "@/lib/cache/tags";
import {
  JsonLd,
  SEO_COPY,
  buildAlternates,
  buildPublicRobots,
  buildSocialMetadata,
  getSiteOrigin,
} from "@/lib/seo";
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
  const [locale, t] = await Promise.all([getLocale(), getTranslations("metadata")]);
  const title = t("title");
  const description = t("description");

  return {
    title: { absolute: title },
    description,
    alternates: buildAlternates(locale, ""),
    robots: buildPublicRobots(),
    ...buildSocialMetadata({
      locale,
      path: "",
      title,
      description,
      variant: "home",
    }),
  };
}

export default async function LandingPage() {
  const [locale, t, { landing }] = await Promise.all([getLocale(), getTranslations(), getMessages()]);
  const home = homePath(locale);
  const signUp = `${home}/sign-up`;
  const origin = getSiteOrigin();
  const seoCopy = SEO_COPY[locale];
  const inLanguage = locale === "id" ? "id-ID" : "en-US";
  const pageUrl = `${origin}${home}`;
  const structuredData: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "Kisalora",
        url: origin,
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "customer support",
          email: "support@kisalora.studio",
        },
        logo: {
          "@type": "ImageObject",
          url: `${origin}/brand/kisalora-icon-512.png`,
          width: 512,
          height: 512,
        },
      },
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        name: "Kisalora",
        url: pageUrl,
        inLanguage,
        publisher: { "@id": `${origin}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${origin}/#application`,
        name: "Kisalora",
        applicationCategory: "MultimediaApplication",
        operatingSystem: "Web",
        url: pageUrl,
        image: `${origin}/og?locale=${locale}&variant=home`,
        inLanguage: ["en", "id"],
        description: t("metadata.description"),
        publisher: { "@id": `${origin}/#organization` },
        offers: {
          "@type": "Offer",
          name: seoCopy.softwareOfferName,
          price: "0",
          priceCurrency: "USD",
          availability: "https://schema.org/InStock",
          url: `${origin}${signUp}`,
        },
        featureList: seoCopy.softwareFeatureList,
      },
      {
        "@type": "FAQPage",
        "@id": `${pageUrl}#faq`,
        url: `${pageUrl}#faq`,
        inLanguage,
        mainEntity: landing.faq.items.map(({ question, answer }) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: {
            "@type": "Answer",
            text: answer,
          },
        })),
      },
    ],
  };

  return (
    <div className={styles.landingShell}>
      <JsonLd data={structuredData} />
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

async function readRemotePlanCatalog() {
  "use cache: remote";
  cacheLife("catalog");
  cacheTag(CacheTag.plans);
  return activePlanCatalog();
}

async function DynamicPlanSections() {
  await connection();
  const catalog = await readRemotePlanCatalog();
  return <>
    <SubscriptionComparison catalog={catalog} />
    <PricingSection catalog={catalog} />
  </>;
}
