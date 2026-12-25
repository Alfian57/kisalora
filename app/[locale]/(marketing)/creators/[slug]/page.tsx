import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { PageLoading } from "@/app/loading-state";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import { getAccount } from "@/lib/auth/session";
import { publicPortfolio } from "@/modules/portfolio/service";
import { LandingHeader } from "../../landing-header";
import { PortfolioFeedback } from "./portfolio-feedback";
import css from "./creator-portfolio.module.css";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[locale]/creators/[slug]">): Promise<Metadata> {
  const [account, { slug }] = await Promise.all([getAccount(), params]);
  const data = await publicPortfolio(slug, account?.id);
  if (!data) return { title: "Creator portfolio · Kisalora", robots: { index: false } };
  return { title: `${data.profile.displayName} · Kisalora`, description: data.profile.bio, robots: { index: false } };
}

async function CreatorPortfolioContent({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const [{ slug }, t, locale, format, account] = await Promise.all([
    params,
    getTranslations("portfolio"),
    getLocale(),
    getFormatter(),
    getAccount(),
  ]);
  const data = await publicPortfolio(slug, account?.id);
  if (!data) notFound();
  const canInteract = Boolean(account && account.role !== "admin" && !account.mustChangePassword && !data.isOwner);
  const signInHref = `/${locale}/sign-in?callbackURL=${encodeURIComponent(`/${locale}/creators/${slug}`)}`;

  return (
    <>
      <LandingHeader path={`/creators/${slug}`} />
      <main className={css.page}>
        <div className={css.topBar}>
          <Link className={css.backLink} href={data.isOwner ? `/${locale}/studio/portfolio` : `/${locale}`}>
            <Icon name="chevronLeft" size={16} />{data.isOwner ? t("backToPortfolio") : "Kisalora"}
          </Link>
        </div>

      <header className={css.profileBanner}>
        <div className={css.profileIdentity}>
          <UserAvatar name={data.profile.displayName} avatarUrl={data.profile.avatarUrl} size={56} className={css.avatar} />
          <div className={css.profileCopy}>
            <div className={css.profileMetaRow}>
              <span className={css.eyebrow}>
                <Icon name="globe" size={13} />{t("publicLabel")}
              </span>
              <span className={css.slugPill}>/creators/{data.profile.slug}</span>
              <span className={css.statPill}>{t("publishedProjectsCount", { count: data.entries.length })}</span>
            </div>
            <h1 className={css.displayName}>{data.profile.displayName}</h1>
            {data.profile.bio && <p className={css.bio}>{data.profile.bio}</p>}
          </div>
        </div>
        {data.isOwner && (
          <Link className={css.editBtn} href={`/${locale}/studio/portfolio`}>
            <Icon name="edit" size={14} />{t("editProfile")}
          </Link>
        )}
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
          <span className={css.countBadge}>{data.entries.length}</span>
        </div>

        {data.entries.length ? (
          <div className={css.projectGrid}>
            {data.entries.map((entry) => (
              <article className={css.projectCard} key={entry.slug}>
                <h3 className={css.projectTitle}>{entry.title}</h3>
                <p className={css.projectPreview}>{entry.preview}</p>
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
          <span className={css.countBadge}>{data.comments.length}</span>
        </div>

        {data.comments.length ? (
          <div className={css.commentList}>
            {data.comments.map((comment, index) => (
              <article className={css.commentCard} key={`${comment.createdAt.toISOString()}-${index}`}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <UserAvatar name={comment.authorName} avatarUrl={comment.authorAvatarUrl} size={26} />
                  <strong style={{ fontSize: 13 }}>{comment.authorName}</strong>
                </div>
                <p className={css.commentBody}>{comment.body}</p>
                <time className={css.commentTime} dateTime={comment.createdAt.toISOString()}>
                  {format.dateTime(comment.createdAt, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })}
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
    </>
  );
}

export default async function CreatorPortfolioPage({ params }: PageProps<"/[locale]/creators/[slug]">) {
  const t = await getTranslations("portfolio");
  return (
    <Suspense fallback={<PageLoading label={t("loading")} />}>
      <CreatorPortfolioContent params={params} />
    </Suspense>
  );
}
