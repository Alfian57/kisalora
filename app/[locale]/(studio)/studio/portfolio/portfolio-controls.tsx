"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { UserAvatar } from "@/app/user-avatar";
import type { Locale } from "@/i18n/routing";
import { formatAppDate } from "@/lib/time/jakarta";
import { notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { PortfolioProfileForm } from "./portfolio-profile";
import type { Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";

type OwnPortfolioEntry = {
  id: string;
  universeId: string;
  slug: string;
  title: string;
  preview: string;
  published: boolean;
  coverUrl: string | null;
  showcaseVideoUrl: string | null;
  viewCount: number;
  universeName: string;
  updatedAt: string;
};

type CommunityCardItem = {
  id: string;
  slug: string;
  title: string;
  preview: string;
  coverUrl?: string | null;
  hasShowcaseVideo?: boolean;
  viewCount?: number;
  updatedAt: string;
  creatorSlug: string;
  creatorDisplayName: string;
  creatorAvatarUrl?: string | null;
};

type CommunityPage = {
  items: CommunityCardItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function visiblePages(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set<number>([1, total, current - 1, current, current + 1].filter((n) => n >= 1 && n <= total));
  const sorted = [...pages].sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const value = sorted[index];
    if (index > 0 && value - sorted[index - 1] > 1) result.push("ellipsis");
    result.push(value);
  }
  return result;
}

export function PortfolioWorkspace({ profile: initialProfile, myEntries = [], community, copy, locale }: {
  profile: (Profile & { avatarUrl?: string | null }) | null;
  myEntries?: OwnPortfolioEntry[];
  community: CommunityPage;
  copy: typeof messages.portfolio;
  locale: Locale;
}) {
  const pt = useTranslations("portfolio");
  const [profile, setProfile] = useState(initialProfile);
  const base = `/${locale}/studio/portfolio`;

  function pageHref(pageNumber: number) {
    return pageNumber <= 1 ? `${base}#community-portfolios` : `${base}?page=${pageNumber}#community-portfolios`;
  }

  async function copyPublicLink(path: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      notifySuccess(copy.shareLinkCopied);
    } catch {
      // Ignore clipboard failures
    }
  }

  return (
    <div className={layout.page}>
      <header className={layout.hero}>
        <h1 className={styles.title}>{copy.settingsTitle}</h1>
        <p className={layout.heroDesc}>{copy.settingsDescription}</p>
      </header>

      <section className={layout.profileCard} data-public={Boolean(profile?.isPublic)} aria-labelledby="portfolio-profile">
        <PortfolioProfileForm copy={copy} locale={locale} profile={profile} onSaved={setProfile} />
      </section>

      {profile && myEntries.length > 0 && (
        <section className={layout.projectsSection} aria-labelledby="my-portfolio-entries">
          <header className={layout.sectionHeading}>
            <div className={layout.sectionTitleGroup}>
              <div className={layout.sectionTitleRow}>
                <h2 className={layout.sectionTitle} id="my-portfolio-entries">{copy.myPublishedProjects}</h2>
                <span className={layout.countBadge}>{myEntries.length}</span>
              </div>
            </div>
          </header>
          <div className={layout.cards}>
            {myEntries.map((entry) => {
              const publicPath = `/${locale}/creators/${profile.slug}/${entry.slug}`;
              return (
                <article key={entry.id} className={layout.communityCard}>
                  <div className={layout.communityBody}>
                    <h3 className={layout.projectName}>
                      <Link href={`/${locale}/studio/universes/${entry.universeId}/settings`}>{entry.title}</Link>
                    </h3>
                    <p className={layout.previewText}>{entry.preview}</p>
                    <small style={{ opacity: 0.78 }}>
                      {entry.published ? copy.publishedBadge : copy.draftBadge} · {pt("viewsCount", { count: entry.viewCount })}
                    </small>
                  </div>
                  <footer className={layout.cardFooter}>
                    {entry.published && profile.isPublic && (
                      <>
                        <button type="button" className={styles.secondary} onClick={() => void copyPublicLink(publicPath)}>
                          <Icon name="link" size={13} />{copy.copyShareLink}
                        </button>
                        <Link href={publicPath} className={layout.viewLink}>
                          {copy.openShowcase}<Icon name="arrowRight" size={14} />
                        </Link>
                      </>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className={layout.projectsSection} id="community-portfolios" aria-labelledby="community-portfolios-heading">
        <header className={layout.sectionHeading}>
          <div className={layout.sectionTitleGroup}>
            <div className={layout.sectionTitleRow}>
              <h2 className={layout.sectionTitle} id="community-portfolios-heading">{copy.communityShowcaseTitle}</h2>
              <span className={layout.countBadge}>{community.total}</span>
            </div>
            <p className={layout.sectionDesc}>{copy.communityShowcaseDescription}</p>
          </div>
        </header>

        {community.items.length ? (
          <div className={layout.cards}>
            {community.items.map((item) => {
              const creatorHref = `/${locale}/creators/${item.creatorSlug}`;
              return (
                <article key={item.id} className={layout.communityCard}>
                  <header className={layout.creatorRow}>
                    <UserAvatar name={item.creatorDisplayName} avatarUrl={item.creatorAvatarUrl} size={34} className={layout.creatorAvatar} />
                    <div className={layout.creatorMeta}>
                      <Link href={creatorHref} className={layout.creatorName}>{item.creatorDisplayName}</Link>
                      <span className={layout.creatorHandle}>/creators/{item.creatorSlug}</span>
                    </div>
                    <time className={layout.updatedDate} dateTime={item.updatedAt}>
                      {formatAppDate(item.updatedAt, locale)}
                    </time>
                  </header>

                  <div className={layout.communityBody}>
                    {item.coverUrl && (
                      <Link href={`/${locale}/creators/${item.creatorSlug}/${item.slug}`} style={{ display: "block", marginBottom: "0.5rem" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={item.coverUrl} alt={item.title} style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: "8px" }} />
                      </Link>
                    )}
                    <h3 className={layout.projectName}>
                      <Link href={`/${locale}/creators/${item.creatorSlug}/${item.slug}`}>{item.title}</Link>
                    </h3>
                    <p className={layout.previewText}>{item.preview}</p>
                  </div>

                  <footer className={layout.cardFooter}>
                    <Link href={creatorHref} className={layout.viewLink}>
                      {copy.viewCreatorPortfolio}
                      <Icon name="arrowRight" size={14} />
                    </Link>
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <div className={layout.empty}>
            <span className={layout.emptyIcon} aria-hidden="true">
              <Icon name="globe" size={22} />
            </span>
            <h3 className={layout.emptyTitle}>{copy.communityShowcaseEmptyTitle}</h3>
            <p className={layout.emptyText}>{copy.communityShowcaseEmptyBody}</p>
          </div>
        )}

        {community.totalPages > 1 && (
          <nav className={layout.pagination} aria-label={copy.projectPages}>
            <span className={layout.pageSummary}>
              {pt("pageIndicator", { page: community.page, totalPages: community.totalPages })}
            </span>
            <div className={layout.pageButtons}>
              {community.page > 1 ? (
                <Link className={layout.pageBtn} href={pageHref(community.page - 1)}>
                  <Icon name="chevronLeft" size={14} />{copy.previousPage}
                </Link>
              ) : (
                <span className={`${layout.pageBtn} ${layout.pageBtnDisabled}`} aria-disabled="true">
                  <Icon name="chevronLeft" size={14} />{copy.previousPage}
                </span>
              )}

              {visiblePages(community.page, community.totalPages).map((entry, index) => (
                entry === "ellipsis" ? (
                  <span key={`ellipsis-${index}`} className={layout.pageEllipsis} aria-hidden="true">…</span>
                ) : (
                  <Link
                    key={entry}
                    href={pageHref(entry)}
                    className={layout.pageNum}
                    aria-current={entry === community.page ? "page" : undefined}
                  >
                    {entry}
                  </Link>
                )
              ))}

              {community.page < community.totalPages ? (
                <Link className={layout.pageBtn} href={pageHref(community.page + 1)}>
                  {copy.nextPage}<Icon name="chevronRight" size={14} />
                </Link>
              ) : (
                <span className={`${layout.pageBtn} ${layout.pageBtnDisabled}`} aria-disabled="true">
                  {copy.nextPage}<Icon name="chevronRight" size={14} />
                </span>
              )}
            </div>
          </nav>
        )}
      </section>
    </div>
  );
}
