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
import { buildAlternates, buildPublicRobots, buildSocialMetadata, getSiteOrigin } from "@/lib/seo";
import { DEFAULT_PROJECT_THUMBNAIL_URL } from "@/modules/asset/defaults";
import { publicPortfolioEntry } from "@/modules/portfolio/service";
import { StudioHubEmpty } from "../../../../(studio)/studio/hub/studio-hub-ui";
import { CreatorPageShell } from "../creator-shell";
import { CreatorIconLink, CreatorStatusIcon } from "../creator-tooltip-icon";
import { PortfolioFeedback } from "../portfolio-feedback";
import { ShareToolkit } from "../share-toolkit";
import { ShowcaseMediaViewer } from "../showcase-media-viewer";
import css from "../creator-portfolio.module.css";

export const instant = false;

const knownCategories = new Set([
  "general",
  "short_film",
  "animation",
  "trailer_ad",
  "worldbuilding",
  "music_video",
]);

const loadEntry = cache(async (slug: string, projectSlug: string, viewerId?: string) =>
  publicPortfolioEntry(slug, projectSlug, viewerId),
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
}: PageProps<"/[locale]/creators/[slug]/[projectSlug]">): Promise<Metadata> {
  const { locale, slug, projectSlug } = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const data = await loadEntry(slug, projectSlug, undefined);
  if (!data) return { title: "Kisalora", robots: { index: false, follow: false } };

  const path = `/creators/${data.profile.slug}/${data.entry.slug}`;
  const title = `${data.entry.title} — ${data.profile.displayName}`;
  const description = data.entry.preview.slice(0, 180);

  return {
    title,
    description,
    alternates: buildAlternates(safeLocale, path),
    robots: buildPublicRobots(),
    ...buildSocialMetadata({
      locale: safeLocale,
      path,
      title: `${title} · Kisalora`,
      description,
      variant: "creator",
      type: "website",
      ogTitle: data.entry.title,
      ogSubtitle: description,
      username: data.profile.slug,
    }),
  };
}

export default async function PublicPortfolioProjectPage({
  params,
}: PageProps<"/[locale]/creators/[slug]/[projectSlug]">) {
  const [{ slug, projectSlug }, t, dT, locale, account] = await Promise.all([
    params,
    getTranslations("portfolio"),
    getTranslations("dialogs"),
    getLocale(),
    getAccount(),
  ]);
  const data = await loadEntry(slug, projectSlug, account?.id);
  if (!data) notFound();

  const origin = getSiteOrigin();
  const creatorHref = `/${locale}/creators/${data.profile.slug}`;
  const shareUrl = `${origin}/${locale}/creators/${data.profile.slug}/${data.entry.slug}`;
  const signInHref = `/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/creators/${slug}/${projectSlug}`)}`;
  const canInteract = Boolean(
    account && account.role !== "admin" && !account.mustChangePassword && !data.isOwner,
  );
  const categoryLabel = knownCategories.has(data.entry.category)
    ? t(`categories.${data.entry.category}` as Parameters<typeof t>[0])
    : data.entry.category;
  const updatedLabel = formatAppDate(data.entry.updatedAt, locale === "id" ? "id" : "en");
  const viewsLabel = t("viewsCount", { count: data.entry.viewCount });
  const mediaSummary = summarizeMedia(data.entry, locale, t("textOnlyPreview"));
  const manageHref = data.ownerUniverseId
    ? `/${locale}/studio/universes/${data.ownerUniverseId}/settings`
    : `/${locale}/studio/portfolio?tab=mine`;

  return (
    <CreatorPageShell
      locale={locale}
      path={`/creators/${slug}/${projectSlug}`}
      isOwner={data.isOwner}
      account={account}
    >
      <div className={css.topBar}>
        <Link className={css.backLink} href={creatorHref}>
          <Icon name="chevronLeft" size={15} />
          <span>{data.profile.displayName}</span>
        </Link>
      </div>

      <header className={css.showcaseHeader}>
        <div className={css.showcaseCopy}>
          <div className={css.profileTitleRow}>
            <h1 className={css.displayName}>{data.entry.title}</h1>
            <CreatorStatusIcon
              icon="globe"
              label={t("publicVisibility")}
              tone="green"
            />
          </div>

          <div className={css.profileMetaRow}>
            <span className={css.showcaseCategory}>{categoryLabel}</span>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span className={css.statText}>{viewsLabel}</span>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span className={css.statText}>{updatedLabel}</span>
          </div>

          <div className={css.bylineRow}>
            <Link className={css.bylineLink} href={creatorHref}>
              <UserAvatar name={data.profile.displayName} avatarUrl={data.profile.avatarUrl} size={28} />
              <span>{data.profile.displayName}</span>
            </Link>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span className={css.slugText}>/creators/{data.profile.slug}</span>
          </div>
        </div>

        <div className={css.profileActions}>
          <ShareToolkit
            url={shareUrl}
            title={`${data.entry.title} · ${data.profile.displayName} on Kisalora`}
            copyLabel={t("copyShareLink")}
            copiedLabel={t("shareLinkCopied")}
            shareLabel={t("shareProject")}
          />
          {data.isOwner && (
            <CreatorIconLink
              href={manageHref}
              icon="edit"
              label={t("manageProjectPreview")}
            />
          )}
        </div>
      </header>

      <ShowcaseMediaViewer
        title={data.entry.title}
        coverUrl={data.entry.coverUrl}
        showcaseVideoUrl={data.entry.showcaseVideoUrl}
        galleryUrls={data.entry.galleryUrls}
        isOwner={data.isOwner}
        manageHref={manageHref}
        copy={{
          videoIncluded: t("videoIncluded"),
          galleryTitle: t("galleryTitle"),
          noShowcaseMediaTitle: t("noShowcaseMediaTitle"),
          noShowcaseMediaBody: t("noShowcaseMediaBody"),
          addShowcaseMedia: t("addShowcaseMedia"),
          viewImage: t("viewImage"),
          previousImage: t("previousImage"),
          nextImage: t("nextImage"),
          closeLabel: dT("close"),
        }}
      />

      <div className={css.showcaseBodyGrid}>
        <div className={css.showcaseMainCol}>
          <section className={css.panelCard} aria-labelledby="showcase-about">
            <h2 id="showcase-about">{t("aboutProject")}</h2>
            <p className={css.showcaseNarrative}>{data.entry.preview}</p>
            {data.entry.tags.length > 0 && (
              <div className={css.tagList}>
                {data.entry.tags.map((tag) => (
                  <span className={css.tagItem} key={tag}>#{tag}</span>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className={css.showcaseRail} aria-label={t("showcaseDetails")}>
          <section className={css.panelCard} aria-labelledby="showcase-details">
            <h2 id="showcase-details">{t("showcaseDetails")}</h2>
            <dl className={css.infoList}>
              <div className={css.infoRow}>
                <dt>{t("categoryLabel")}</dt>
                <dd>{categoryLabel}</dd>
              </div>
              <div className={css.infoRow}>
                <dt>{locale === "id" ? "Tayangan" : "Views"}</dt>
                <dd>{viewsLabel}</dd>
              </div>
              <div className={css.infoRow}>
                <dt>{t("mediaLabel")}</dt>
                <dd>{mediaSummary}</dd>
              </div>
              <div className={css.infoRow}>
                <dt>{t("updatedLabel")}</dt>
                <dd>{updatedLabel}</dd>
              </div>
              <div className={css.infoRow}>
                <dt>{t("visibilityLabel")}</dt>
                <dd className={css.visibilityPublic}>{t("publicVisibility")}</dd>
              </div>
            </dl>
          </section>

          <section className={css.creatorProfileCard} aria-labelledby="showcase-creator">
            <div className={css.creatorProfileHead}>
              <div className={css.creatorMiniHead}>
                <UserAvatar name={data.profile.displayName} avatarUrl={data.profile.avatarUrl} size={48} />
                <div className={css.creatorMiniCopy}>
                  <div className={css.profileTitleRow}>
                    <h2 id="showcase-creator" className={css.creatorMiniTitle}>
                      <Link className={css.creatorMiniName} href={creatorHref}>
                        {data.profile.displayName}
                      </Link>
                    </h2>
                    <CreatorStatusIcon
                      icon="globe"
                      label={t("profilePublicStatus")}
                      tone="green"
                    />
                  </div>
                  <div className={css.profileMetaRow}>
                    <span className={css.profileStatusText}>{t("profilePublicStatus")}</span>
                    <span aria-hidden="true" className={css.metaSep}>·</span>
                    <span className={css.slugText}>/creators/{data.profile.slug}</span>
                  </div>
                </div>
              </div>
              <CreatorIconLink
                href={creatorHref}
                icon="eye"
                label={t("viewCreatorPortfolio")}
              />
            </div>
            {data.profile.bio && <p className={css.creatorMiniBio}>{data.profile.bio}</p>}
          </section>
        </aside>
      </div>

      {data.otherEntries.length > 0 && (
        <section className={css.section} aria-labelledby="more-projects">
          <div className={css.sectionHeader}>
            <h2 id="more-projects">{t("moreByCreator", { name: data.profile.displayName })}</h2>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span className={css.sectionCount}>{data.otherEntries.length}</span>
          </div>
          <div className={css.projectGrid}>
            {data.otherEntries.map((item) => {
              const itemHref = `/${locale}/creators/${data.profile.slug}/${item.slug}`;
              const itemCategory = knownCategories.has(item.category)
                ? t(`categories.${item.category}` as Parameters<typeof t>[0])
                : item.category;
              return (
                <article className={css.projectCard} key={item.slug}>
                  <Link className={css.projectCoverLink} aria-label={item.title} href={itemHref}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.coverUrl ?? DEFAULT_PROJECT_THUMBNAIL_URL} alt={item.title} />
                  </Link>
                  <div className={css.projectBody}>
                    <div className={css.cardMetaLine}>
                      <span className={css.showcaseCategory}>{itemCategory}</span>
                      <span aria-hidden="true" className={css.metaSep}>·</span>
                      <span className={css.statText}>{formatAppDate(item.updatedAt, locale === "id" ? "id" : "en")}</span>
                    </div>
                    <h3 className={css.projectTitle}>
                      <Link href={itemHref}>{item.title}</Link>
                    </h3>
                    <p className={css.projectPreview}>{item.preview}</p>
                  </div>
                  <footer className={css.projectFooter}>
                    <div className={css.projectMeta}>
                      <span className={css.projectMetaItem}>
                        <Icon name="eye" size={14} />
                        <span>{t("viewsCount", { count: item.viewCount })}</span>
                      </span>
                    </div>
                    <Link className={css.textLink} href={itemHref}>
                      {t("openShowcase")}
                    </Link>
                  </footer>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className={css.section} aria-labelledby="showcase-comments">
        <div className={css.sectionHeader}>
          <h2 id="showcase-comments">{t("communityTitle")}</h2>
          <span aria-hidden="true" className={css.metaSep}>·</span>
          <span className={css.sectionCount}>{data.comments.length}</span>
        </div>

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
      </section>
    </CreatorPageShell>
  );
}
