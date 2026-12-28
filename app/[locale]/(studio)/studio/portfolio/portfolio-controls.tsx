"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { UserAvatar } from "@/app/user-avatar";
import type { Locale } from "@/i18n/routing";
import { formatAppDate } from "@/lib/time/jakarta";
import styles from "@/app/workspace.module.css";
import { DEFAULT_PROJECT_THUMBNAIL_URL } from "@/modules/asset/defaults";
import type messages from "@/messages/en.json";
import { ShareToolkit } from "../../../(marketing)/creators/[slug]/share-toolkit";
import { PortfolioProfileForm } from "./portfolio-profile";
import type { Profile } from "./portfolio-data";
import layout from "./portfolio.module.css";
import hub from "../hub/studio-hub-ui.module.css";
import { StudioHubHeader, StudioHubEmpty } from "../hub/studio-hub-ui";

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

export function PortfolioWorkspace({ profile: initialProfile, myEntries = [], community, copy, locale, tab }: {
  profile: (Profile & { avatarUrl?: string | null }) | null;
  myEntries?: OwnPortfolioEntry[];
  community: CommunityPage;
  copy: typeof messages.portfolio;
  locale: Locale;
  tab: "community" | "mine";
}) {
  const pt = useTranslations("portfolio");
  const [profile, setProfile] = useState(initialProfile);
  const base = `/${locale}/studio/portfolio`;

  function pageHref(pageNumber: number) {
    return pageNumber <= 1 ? `${base}#community-portfolios` : `${base}?page=${pageNumber}#community-portfolios`;
  }

  return (
    <div className={layout.page}>
      <StudioHubHeader title={copy.settingsTitle} description={copy.settingsDescription} />

      <section className={layout.profileCard} data-public={Boolean(profile?.isPublic)} aria-labelledby="portfolio-profile">
        <PortfolioProfileForm
          copy={copy}
          locale={locale}
          profile={profile}
          publishedCount={myEntries.filter((entry) => entry.published).length}
          totalViews={myEntries.reduce((sum, entry) => sum + entry.viewCount, 0)}
          onSaved={setProfile}
        />
      </section>

      <nav className={hub.filterTabs} aria-label={copy.settingsTitle}>
        <Link className={hub.filterTab} href={base} aria-current={tab === "community" ? "page" : undefined}>
          {copy.communityShowcaseTitle}
        </Link>
        <Link className={hub.filterTab} href={`${base}?tab=mine`} aria-current={tab === "mine" ? "page" : undefined}>
          {copy.myPublishedProjects}
        </Link>
      </nav>

      {tab === "mine" ? (
        <section className={layout.projectsSection} aria-label={copy.myPublishedProjects}>
          {profile && myEntries.length > 0 ? (
            <div className={layout.cards}>
              {myEntries.map((entry) => {
                const publicPath = `/${locale}/creators/${profile.slug}/${entry.slug}`;
                const isLive = entry.published && profile.isPublic;
                return (
                  <article key={entry.id} className={layout.communityCard}>
                    <header className={layout.entryHeader}>
                      <h3 className={layout.projectName}>
                        <Link href={`/${locale}/studio/universes/${entry.universeId}/settings`}>{entry.title}</Link>
                      </h3>
                      {isLive && (
                        <div className={layout.entryCardActions}>
                          <ShareToolkit
                            compact
                            url={publicPath}
                            title={`${entry.title} · ${profile.displayName}`}
                            copyLabel={copy.copyShareLink}
                            copiedLabel={copy.shareLinkCopied}
                            shareLabel={copy.shareProject}
                          />
                          <Tooltip content={copy.openShowcase} side="top">
                            <Link
                              aria-label={`${copy.openShowcase}: ${entry.title}`}
                              className={layout.iconBtnCompact}
                              href={publicPath}
                            >
                              <Icon name="eye" size={15} />
                            </Link>
                          </Tooltip>
                        </div>
                      )}
                    </header>

                    <Link
                      className={layout.cover}
                      aria-label={entry.title}
                      href={isLive ? publicPath : `/${locale}/studio/universes/${entry.universeId}/settings`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={entry.coverUrl ?? DEFAULT_PROJECT_THUMBNAIL_URL} alt={entry.title} />
                    </Link>

                    <div className={layout.communityBody}>
                      <p className={layout.previewText}>{entry.preview}</p>
                      <div className={layout.entryMeta}>
                        <span data-public={isLive}>
                          {entry.published ? (profile.isPublic ? copy.publishedBadge : copy.entryProfileHiddenStatus) : copy.draftBadge}
                        </span>
                        <span aria-hidden="true" className={layout.metaSep}>·</span>
                        <span>
                          <Icon name="eye" size={14} />
                          {pt("viewsCount", { count: entry.viewCount })}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <StudioHubEmpty
              icon="layers"
              title={copy.emptyOwnTitle}
              description={copy.emptyOwnBody}
              action={<Link className={styles.secondary} href={`/${locale}/studio`}>{copy.goToProjects}</Link>}
            />
          )}
        </section>
      ) : (
        <section className={layout.projectsSection} id="community-portfolios" aria-label={copy.communityShowcaseTitle}>
          {community.items.length ? (
            <div className={layout.cards}>
              {community.items.map((item) => {
                const creatorHref = `/${locale}/creators/${item.creatorSlug}`;
                return (
                  <article key={item.id} className={layout.communityCard}>
                    <header className={layout.creatorRow}>
                      <UserAvatar name={item.creatorDisplayName} avatarUrl={item.creatorAvatarUrl} size={34} />
                      <div className={layout.creatorMeta}>
                        <Link href={creatorHref} className={layout.creatorName}>{item.creatorDisplayName}</Link>
                        <span className={layout.creatorHandle}>/creators/{item.creatorSlug}</span>
                      </div>
                      <time className={layout.updatedDate} dateTime={item.updatedAt}>
                        {formatAppDate(item.updatedAt, locale)}
                      </time>
                    </header>

                    <Link className={layout.cover} aria-label={item.title} href={`/${locale}/creators/${item.creatorSlug}/${item.slug}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.coverUrl ?? DEFAULT_PROJECT_THUMBNAIL_URL} alt={item.title} />
                    </Link>
                    <div className={layout.communityBody}>
                      <h3 className={layout.projectName}>
                        <Link href={`/${locale}/creators/${item.creatorSlug}/${item.slug}`}>{item.title}</Link>
                      </h3>
                      <p className={layout.previewText}>{item.preview}</p>
                    </div>

                    <footer className={layout.cardFooter}>
                      <Link href={creatorHref} className={layout.viewLink}>
                        {copy.viewCreatorPortfolio}
                      </Link>
                    </footer>
                  </article>
                );
              })}
            </div>
          ) : (
            <StudioHubEmpty
              icon="globe"
              headingLevel={3}
              title={copy.communityShowcaseEmptyTitle}
              description={copy.communityShowcaseEmptyBody}
            />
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
      )}
    </div>
  );
}
