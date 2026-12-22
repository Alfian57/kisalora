import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";
import { getAccount } from "@/lib/auth/session";
import { publicPortfolio } from "@/modules/portfolio/service";
import styles from "@/app/workspace.module.css";
import { PublicFooter } from "../../site-information";
import { LandingHeader } from "../../landing-header";
import { PortfolioFeedback } from "./portfolio-feedback";

type CreatorData = NonNullable<Awaited<ReturnType<typeof publicPortfolio>>>;

export async function generateMetadata({ params }: PageProps<"/[locale]/creators/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const data = await publicPortfolio(slug);
  if (!data) return { title: "Creator portfolio" };
  return { title: `${data.profile.displayName} · Kisalora`, description: data.profile.bio };
}

async function CreatorPortfolioContent({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const [{ slug }, t, account, locale] = await Promise.all([params, getTranslations("portfolio"), getAccount(), getLocale()]);
  const data: CreatorData | null = await publicPortfolio(slug);
  if (!data) notFound();
  return <>
    <LandingHeader />
    <main className={styles.content}>
      <header className={`${styles.panel} ${styles.narrow}`}>
        <p className={styles.breadcrumb}>{t("publicLabel")}</p>
        <h1 className={styles.title}>{data.profile.displayName}</h1>
        {data.profile.bio && <p className={styles.intro}>{data.profile.bio}</p>}
      </header>
      <section className={styles.section} aria-labelledby="portfolio-projects">
        <h2 className={styles.cardTitle} id="portfolio-projects">{t("projectsTitle")}</h2>
        {data.entries.length ? <div className={styles.grid}>{data.entries.map((entry) => <article className={styles.panel} key={entry.slug}>
          <h3 className={styles.cardTitle}>{entry.title}</h3>
          <p className={styles.cardText}>{entry.preview}</p>
        </article>)}</div> : <p className={styles.cardText}>{t("noPublishedProjects")}</p>}
        <p className={styles.cardText}>{t("publicMediaNotice")}</p>
      </section>
      <section className={styles.section} aria-labelledby="portfolio-comments">
        <h2 className={styles.cardTitle} id="portfolio-comments">{t("communityTitle")}</h2>
        {data.comments.length ? <div className={styles.grid}>{data.comments.map((comment, index) => <article className={styles.panel} key={`${comment.createdAt.toISOString()}-${index}`}>
          <p className={styles.cardText}>{comment.body}</p>
        </article>)}</div> : <p className={styles.cardText}>{t("noComments")}</p>}
        <PortfolioFeedback copy={{
          commentSent: t("commentSent"), reportSent: t("reportSent"), failed: t("failed"), signInToParticipate: t("signInToParticipate"),
          leaveComment: t("leaveComment"), comment: t("comment"), commentPlaceholder: t("commentPlaceholder"),
          working: t("working"), sendComment: t("sendComment"),
          reportTitle: t("reportTitle"), reason: t("reason"), spam: t("spam"), copyright: t("copyright"),
          harassment: t("harassment"), privacyReason: t("privacyReason"), other: t("other"), details: t("details"),
          detailsPlaceholder: t("detailsPlaceholder"), sendReport: t("sendReport"),
        }} signedIn={Boolean(account)} signInHref={`/${locale}/sign-in`} slug={slug} />
      </section>
    </main>
    <PublicFooter />
  </>;
}

export default async function CreatorPortfolioPage({ params }: PageProps<"/[locale]/creators/[slug]">) {
  const t = await getTranslations("portfolio");
  return <Suspense fallback={<PageLoading label={t("loading")} />}>
    <CreatorPortfolioContent params={params} />
  </Suspense>;
}
