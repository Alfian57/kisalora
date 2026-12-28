import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import { routing } from "@/i18n/routing";
import { getAccount } from "@/lib/auth/session";
import { formatAppDateTime } from "@/lib/time/jakarta";
import {
  JsonLd,
  SEO_COPY,
  buildAlternates,
  buildPublicRobots,
  buildSocialMetadata,
  getSiteOrigin,
} from "@/lib/seo";
import { publicPortfolio } from "@/modules/portfolio/service";
import chrome from "../../../(studio)/studio/chrome/studio.module.css";
import { LandingHeader } from "../../landing-header";
import { PublicFooter } from "../../site-information";
import { PortfolioFeedback } from "./portfolio-feedback";
import { ShareToolkit } from "./share-toolkit";
import css from "./creator-portfolio.module.css";

export const instant = false;

const loadPublicPortfolio = cache(async (slug: string, viewerId: string | undefined) =>
  publicPortfolio(slug, viewerId),
);

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/creators/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const data = await loadPublicPortfolio(slug, undefined);

  if (!data) {
    return {
      title: SEO_COPY[safeLocale].creatorFallbackTitle,
      robots: { index: false, follow: false },
    };
  }

  const description =
    data.profile.bio.trim() ||
    SEO_COPY[safeLocale].creatorFallbackDescription(
      data.profile.displayName,
      data.entries.length,
    );
  const path = `/creators/${data.profile.slug}`;
  const socialTitle = `${data.profile.displayName} · Kisalora`;

  return {
    title: data.profile.displayName,
    description,
    alternates: buildAlternates(safeLocale, path),
    robots: buildPublicRobots(),
    ...buildSocialMetadata({
      locale: safeLocale,
      path,
      title: socialTitle,
      description,
      variant: "creator",
      type: "profile",
      ogTitle: data.profile.displayName,
      ogSubtitle: description,
      username: data.profile.slug,
    }),
  };
}

export default async function CreatorPortfolioPage({
  params,
}: PageProps<"/[locale]/creators/[slug]">) {
  const [{ slug }, t, navT, locale, account] = await Promise.all([
    params,
    getTranslations("portfolio"),
    getTranslations("navigation"),
    getLocale(),
    getAccount(),
  ]);
  const data = await loadPublicPortfolio(slug, account?.id);
  if (!data) notFound();

  const canInteract = Boolean(
    account && account.role !== "admin" && !account.mustChangePassword && !data.isOwner,
  );
  const signInHref = `/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/creators/${slug}`)}`;
  const origin = getSiteOrigin();
  const homeUrl = `${origin}/${locale}`;
  const profileUrl = `${homeUrl}/creators/${data.profile.slug}`;
  const inLanguage = locale === "id" ? "id-ID" : "en-US";
  const description =
    data.profile.bio.trim() ||
    SEO_COPY[locale].creatorFallbackDescription(
      data.profile.displayName,
      data.entries.length,
    );
  const structuredData: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "@id": `${profileUrl}#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: SEO_COPY[locale].breadcrumbHome,
            item: homeUrl,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: data.profile.displayName,
            item: profileUrl,
          },
        ],
      },
      {
        "@type": "ProfilePage",
        "@id": `${profileUrl}#profilepage`,
        url: profileUrl,
        name: `${data.profile.displayName} · Kisalora`,
        description,
        inLanguage,
        isPartOf: { "@id": `${origin}/#website` },
        breadcrumb: { "@id": `${profileUrl}#breadcrumb` },
        mainEntity: { "@id": `${profileUrl}#person` },
        hasPart: data.entries.map((entry) => ({
          "@type": "CreativeWork",
          name: entry.title,
          description: entry.preview,
          url: `${profileUrl}#project-${entry.slug}`,
          creator: { "@id": `${profileUrl}#person` },
        })),
      },
      {
        "@type": "Person",
        "@id": `${profileUrl}#person`,
        name: data.profile.displayName,
        alternateName: data.profile.slug,
        url: profileUrl,
        description,
        mainEntityOfPage: { "@id": `${profileUrl}#profilepage` },
      },
    ],
  };

  return (
    <>
      <JsonLd data={structuredData} />
      <a className={css.skipLink} href="#main-content">
        {navT("skipToContent")}
      </a>
      <LandingHeader path={`/creators/${slug}`} />
      <div className={`${chrome.studio} ${css.shell}`} data-studio="">
        <main className={css.page} id="main-content" tabIndex={-1}>
          <div className={css.topBar}>
            <Link
              className={css.backLink}
              href={data.isOwner ? `/${locale}/studio/portfolio` : `/${locale}`}
            >
              <Icon name="chevronLeft" size={16} />
              {data.isOwner ? t("backToPortfolio") : "Kisalora"}
            </Link>
          </div>

          <header className={css.profileBanner}>
            <div className={css.profileIdentity}>
              <UserAvatar
                name={data.profile.displayName}
                avatarUrl={data.profile.avatarUrl}
                size={56}
                className={css.avatar}
              />
              <div className={css.profileCopy}>
                <div className={css.profileMetaRow}>
                  <span className={css.eyebrow}>
                    <span aria-hidden="true" className={css.kickerDot} />
                    {t("publicLabel")}
                  </span>
                  <span aria-hidden="true" className={css.metaSep}>·</span>
                  <span className={css.slugText}>/creators/{data.profile.slug}</span>
                  <span aria-hidden="true" className={css.metaSep}>·</span>
                  <span className={css.statText}>
                    {t("publishedProjectsCount", { count: data.entries.length })}
                  </span>
                </div>
                <h1 className={css.displayName}>{data.profile.displayName}</h1>
                {data.profile.bio && <p className={css.bio}>{data.profile.bio}</p>}
              </div>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
              <ShareToolkit
                url={profileUrl}
                title={`${data.profile.displayName} · Kisalora`}
                copyLabel={t("copyShareLink")}
                copiedLabel={t("shareLinkCopied")}
                shareLabel={t("shareProject")}
              />
              {data.isOwner && (
                <Link className={css.editBtn} href={`/${locale}/studio/portfolio`}>
                  <Icon name="edit" size={14} />
                  {t("editProfile")}
                </Link>
              )}
            </div>
          </header>

          {data.isOwner && (
            <div className={css.ownerNotice} role="status">
              <Icon name="info" size={15} />
              <span>{t("ownerPortfolioNotice")}</span>
            </div>
          )}

          <section className={css.section} aria-labelledby="portfolio-projects">
            <div className={css.sectionHeader}>
              <h2 id="portfolio-projects">{t("projectsTitle")}</h2>
              <span aria-hidden="true" className={css.metaSep}>·</span>
              <span className={css.sectionCount}>{data.entries.length}</span>
            </div>

            {data.entries.length ? (
              <div className={css.projectGrid}>
                {data.entries.map((entry) => (
                  <article
                    className={css.projectCard}
                    id={`project-${entry.slug}`}
                    key={entry.slug}
                  >
                    {entry.coverUrl && (
                      <Link href={`/${locale}/creators/${data.profile.slug}/${entry.slug}`} style={{ display: "block", marginBottom: "0.65rem" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={entry.coverUrl}
                          alt={entry.title}
                          style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: "10px" }}
                        />
                      </Link>
                    )}
                    <h3 className={css.projectTitle}>
                      <Link href={`/${locale}/creators/${data.profile.slug}/${entry.slug}`} style={{ color: "inherit", textDecoration: "none" }}>
                        {entry.title}
                      </Link>
                    </h3>
                    <p className={css.projectPreview}>{entry.preview}</p>
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginTop: "0.5rem", fontSize: "0.78rem", opacity: 0.85 }}>
                      {entry.showcaseVideoUrl && <span><Icon name="film" size={12} /> {t("videoIncluded")}</span>}
                      <span>{t("viewsCount", { count: entry.viewCount })}</span>
                      <Link href={`/${locale}/creators/${data.profile.slug}/${entry.slug}`} style={{ marginLeft: "auto", color: "#DFBE78", fontWeight: 600 }}>
                        {t("openShowcase")} →
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className={css.empty}>
                <span className={css.emptyIcon} aria-hidden="true">
                  <Icon name="folder" size={22} />
                </span>
                <p className={css.emptyText}>{t("noPublishedProjects")}</p>
              </div>
            )}

            <p className={css.privacyNote}>
              <Icon name="lock" size={14} />
              <span>{t("publicMediaNotice")}</span>
            </p>
          </section>

          <section className={css.section} aria-labelledby="portfolio-comments">
            <div className={css.sectionHeader}>
              <h2 id="portfolio-comments">{t("communityTitle")}</h2>
              <span aria-hidden="true" className={css.metaSep}>·</span>
              <span className={css.sectionCount}>{data.comments.length}</span>
            </div>

            {data.comments.length ? (
              <div className={css.commentList}>
                {data.comments.map((comment, index) => (
                  <article
                    className={css.commentCard}
                    key={`${comment.createdAt.toISOString()}-${index}`}
                  >
                    <div className={css.commentAuthor}>
                      <UserAvatar
                        name={comment.authorName}
                        avatarUrl={comment.authorAvatarUrl}
                        size={26}
                      />
                      <strong className={css.commentAuthorName}>
                        {comment.authorName}
                      </strong>
                    </div>
                    <p className={css.commentBody}>{comment.body}</p>
                    <time
                      className={css.commentTime}
                      dateTime={comment.createdAt.toISOString()}
                    >
                      {formatAppDateTime(comment.createdAt, locale === "id" ? "id" : "en")}
                    </time>
                  </article>
                ))}
              </div>
            ) : (
              <div className={`${css.empty} ${css.emptyCompact}`}>
                <p className={css.emptyText}>{t("noComments")}</p>
              </div>
            )}

            {canInteract ? (
              <PortfolioFeedback
                copy={{
                  commentSent: t("commentSent"),
                  reportSent: t("reportSent"),
                  failed: t("failed"),
                  leaveComment: t("leaveComment"),
                  comment: t("comment"),
                  commentPlaceholder: t("commentPlaceholder"),
                  working: t("working"),
                  sendComment: t("sendComment"),
                  reportTitle: t("reportTitle"),
                  reason: t("reason"),
                  spam: t("spam"),
                  copyright: t("copyright"),
                  harassment: t("harassment"),
                  privacyReason: t("privacyReason"),
                  other: t("other"),
                  details: t("details"),
                  detailsPlaceholder: t("detailsPlaceholder"),
                  sendReport: t("sendReport"),
                }}
                slug={slug}
              />
            ) : !data.isOwner && !account ? (
              <div className={`${css.empty} ${css.emptyCompact}`}>
                <Link className={css.editBtn} href={signInHref}>
                  {locale === "id" ? "Masuk untuk berkomentar" : "Sign in to comment"}
                </Link>
              </div>
            ) : null}
          </section>
        </main>
      </div>
      <PublicFooter />
    </>
  );
}
