import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import styles from "@/app/workspace.module.css";
import { routing } from "@/i18n/routing";
import { getAccount } from "@/lib/auth/session";
import { formatAppDate, formatAppDateTime } from "@/lib/time/jakarta";
import {
  JsonLd,
  SEO_COPY,
  buildAlternates,
  buildPublicRobots,
  buildSocialMetadata,
  getSiteOrigin,
} from "@/lib/seo";
import { publicPortfolio } from "@/modules/portfolio/service";
import { StudioHubEmpty } from "../../../(studio)/studio/hub/studio-hub-ui";
import { CreatorProjectsClient, type CreatorProjectItem } from "./creator-projects-client";
import { CreatorPageShell } from "./creator-shell";
import { CreatorProfileTabs } from "./creator-tabs-client";
import { CreatorIconLink, CreatorInfoTooltip, CreatorStatusIcon } from "./creator-tooltip-icon";
import { PortfolioFeedback } from "./portfolio-feedback";
import { ShareToolkit } from "./share-toolkit";
import css from "./creator-portfolio.module.css";

export const instant = false;

const knownCategories = new Set([
  "general",
  "short_film",
  "animation",
  "trailer_ad",
  "worldbuilding",
  "music_video",
]);

const loadPublicPortfolio = cache(async (slug: string, viewerId: string | undefined) =>
  publicPortfolio(slug, viewerId),
);

function summarizeMedia(
  entry: { showcaseVideoUrl: string | null; coverUrl: string | null; galleryUrls: string[] },
  locale: string,
  textOnlyLabel: string,
) {
  const isId = locale === "id";
  const parts: string[] = [];
  if (entry.showcaseVideoUrl) parts.push("Video");
  if (entry.coverUrl) parts.push(isId ? "Sampul" : "Cover");
  if (entry.galleryUrls.length > 0) {
    parts.push(isId ? `${entry.galleryUrls.length} galeri` : `${entry.galleryUrls.length} gallery`);
  }
  return parts.length > 0 ? parts.join(" · ") : textOnlyLabel;
}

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
  const [{ slug }, t, dT, locale, account] = await Promise.all([
    params,
    getTranslations("portfolio"),
    getTranslations("dialogs"),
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
          url: `${profileUrl}/${entry.slug}`,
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

  const serializedEntries: CreatorProjectItem[] = data.entries.map((entry) => ({
    slug: entry.slug,
    title: entry.title,
    preview: entry.preview,
    categoryLabel: knownCategories.has(entry.category)
      ? t(`categories.${entry.category}` as Parameters<typeof t>[0])
      : entry.category,
    tags: entry.tags ?? [],
    viewCount: entry.viewCount,
    viewsLabel: t("viewsCount", { count: entry.viewCount }),
    updatedLabel: formatAppDate(entry.updatedAt, locale === "id" ? "id" : "en"),
    coverUrl: entry.coverUrl,
    showcaseVideoUrl: entry.showcaseVideoUrl,
    galleryUrls: entry.galleryUrls,
    mediaSummary: summarizeMedia(entry, locale, t("textOnlyPreview")),
    ownerUniverseId: entry.ownerUniverseId,
  }));
  const totalViews = data.entries.reduce((sum, entry) => sum + entry.viewCount, 0);

  return (
    <>
      <JsonLd data={structuredData} />
      <CreatorPageShell
        locale={locale}
        path={`/creators/${slug}`}
        isOwner={data.isOwner}
        account={account}
      >
        <div className={css.topBar}>
          <Link
            className={css.backLink}
            href={data.isOwner ? `/${locale}/studio/portfolio` : `/${locale}`}
          >
            <Icon name="chevronLeft" size={15} />
            <span>{data.isOwner ? t("backToPortfolio") : "Kisalora"}</span>
          </Link>
        </div>

        <header className={css.profileCard}>
          <div className={css.profileIdentity}>
            <UserAvatar
              name={data.profile.displayName}
              avatarUrl={data.profile.avatarUrl}
              size={64}
            />
            <div className={css.profileCopy}>
              <div className={css.profileTitleRow}>
                <h1 className={css.displayName}>{data.profile.displayName}</h1>
                <CreatorStatusIcon
                  icon="globe"
                  label={t("profilePublicStatus")}
                  tone="green"
                />
                {data.isOwner && (
                  <CreatorInfoTooltip
                    content={t("ownerPortfolioNotice")}
                    label={t("publicLabel")}
                  />
                )}
              </div>
              <div className={css.profileMetaRow}>
                <span className={css.profileStatusText}>{t("profilePublicStatus")}</span>
                <span aria-hidden="true" className={css.metaSep}>·</span>
                <span className={css.slugText}>/creators/{data.profile.slug}</span>
                <span aria-hidden="true" className={css.metaSep}>·</span>
                <span className={css.statText}>
                  {t("publishedProjectsCount", { count: data.entries.length })}
                </span>
                {totalViews > 0 && (
                  <>
                    <span aria-hidden="true" className={css.metaSep}>·</span>
                    <span className={css.statText}>
                      {t("viewsCount", { count: totalViews })}
                    </span>
                  </>
                )}
              </div>
              {data.profile.bio && <p className={css.bio}>{data.profile.bio}</p>}
            </div>
          </div>

          <div className={css.profileActions}>
            <ShareToolkit
              url={profileUrl}
              title={`${data.profile.displayName} · Kisalora`}
              copyLabel={t("copyShareLink")}
              copiedLabel={t("shareLinkCopied")}
              shareLabel={t("shareProject")}
            />
            {data.isOwner && (
              <>
                <CreatorIconLink
                  href={`/${locale}/studio/settings`}
                  icon="user"
                  label={t("editAvatar")}
                />
                <CreatorIconLink
                  href={`/${locale}/studio/portfolio`}
                  icon="edit"
                  label={t("editProfile")}
                />
              </>
            )}
          </div>
        </header>

        <CreatorProfileTabs
          projectsLabel={t("projectsTitle")}
          projectsCount={data.entries.length}
          projectsNotice={t("publicMediaNotice")}
          communityLabel={t("communityTitle")}
          communityCount={data.comments.length}
          tabListLabel={data.profile.displayName}
          projectsPanel={(
            <CreatorProjectsClient
              profileSlug={data.profile.slug}
              profileName={data.profile.displayName}
              origin={origin}
              locale={locale}
              isOwner={data.isOwner}
              entries={serializedEntries}
              copy={{
                projectsTitle: t("projectsTitle"),
                quickPreview: t("quickPreview"),
                openFullShowcase: t("openFullShowcase"),
                manageProjectPreview: t("manageProjectPreview"),
                copyShareLink: t("copyShareLink"),
                shareLinkCopied: t("shareLinkCopied"),
                shareProject: t("shareProject"),
                videoIncluded: t("videoIncluded"),
                galleryTitle: t("galleryTitle"),
                aboutProject: t("aboutProject"),
                showcaseDetails: t("showcaseDetails"),
                categoryLabel: t("categoryLabel"),
                viewsHeader: locale === "id" ? "Tayangan" : "Views",
                mediaLabel: t("mediaLabel"),
                updatedLabel: t("updatedLabel"),
                visibilityLabel: t("visibilityLabel"),
                publicVisibility: t("publicVisibility"),
                noShowcaseMediaTitle: t("noShowcaseMediaTitle"),
                noShowcaseMediaBody: t("noShowcaseMediaBody"),
                addShowcaseMedia: t("addShowcaseMedia"),
                noPublishedProjects: t("noPublishedProjects"),
                closeLabel: dT("close"),
              }}
            />
          )}
          communityPanel={(
            <>
              {data.comments.length > 0 ? (
                <>
                  <div className={css.commentList}>
                    {data.comments.map((comment, index) => (
                      <article
                        className={css.commentCard}
                        key={`${comment.createdAt.toISOString()}-${index}`}
                      >
                        <header className={css.commentHead}>
                          <div className={css.commentAuthor}>
                            <UserAvatar
                              name={comment.authorName}
                              avatarUrl={comment.authorAvatarUrl}
                              size={28}
                            />
                            <strong className={css.commentAuthorName}>
                              {comment.authorName}
                            </strong>
                          </div>
                          <time
                            className={css.commentTime}
                            dateTime={comment.createdAt.toISOString()}
                          >
                            {formatAppDateTime(comment.createdAt, locale === "id" ? "id" : "en")}
                          </time>
                        </header>
                        <p className={css.commentBody}>{comment.body}</p>
                      </article>
                    ))}
                  </div>
                  {!data.isOwner && !account && (
                    <div className={css.signInBar}>
                      <span>{t("signInToParticipate")}</span>
                      <Link className={styles.secondary} href={signInHref}>
                        {t("signInToComment")}
                      </Link>
                    </div>
                  )}
                </>
              ) : (
                <StudioHubEmpty
                  headingLevel={3}
                  icon="chat"
                  title={t("noComments")}
                  description={!data.isOwner && !account ? t("signInToParticipate") : undefined}
                  action={!data.isOwner && !account ? (
                    <Link className={styles.secondary} href={signInHref}>
                      {t("signInToComment")}
                    </Link>
                  ) : undefined}
                />
              )}

              {canInteract && (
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
              )}
            </>
          )}
        />
      </CreatorPageShell>
    </>
  );
}
