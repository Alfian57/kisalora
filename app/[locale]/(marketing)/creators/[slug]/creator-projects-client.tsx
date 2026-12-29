"use client";

import Link from "next/link";
import { useState } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import dialogStyles from "@/app/dialog.module.css";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import styles from "@/app/workspace.module.css";
import { DEFAULT_PROJECT_THUMBNAIL_URL } from "@/modules/asset/defaults";
import { StudioHubEmpty } from "../../../(studio)/studio/hub/studio-hub-ui";
import { ShareToolkit } from "./share-toolkit";
import css from "./creator-portfolio.module.css";

export type CreatorProjectItem = {
  slug: string;
  title: string;
  preview: string;
  categoryLabel: string;
  tags: string[];
  viewCount: number;
  viewsLabel: string;
  updatedLabel: string;
  coverUrl: string | null;
  showcaseVideoUrl: string | null;
  galleryUrls: string[];
  mediaSummary: string;
  ownerUniverseId: string | null;
};

export type CreatorProjectsCopy = {
  projectsTitle: string;
  quickPreview: string;
  openFullShowcase: string;
  manageProjectPreview: string;
  copyShareLink: string;
  shareLinkCopied: string;
  shareProject: string;
  videoIncluded: string;
  galleryTitle: string;
  aboutProject: string;
  showcaseDetails: string;
  categoryLabel: string;
  viewsHeader: string;
  mediaLabel: string;
  updatedLabel: string;
  visibilityLabel: string;
  publicVisibility: string;
  noShowcaseMediaTitle: string;
  noShowcaseMediaBody: string;
  addShowcaseMedia: string;
  noPublishedProjects: string;
  closeLabel: string;
};

export function CreatorProjectsClient({
  profileSlug,
  profileName,
  origin,
  locale,
  isOwner,
  entries,
  copy,
}: {
  profileSlug: string;
  profileName: string;
  origin: string;
  locale: string;
  isOwner: boolean;
  entries: CreatorProjectItem[];
  copy: CreatorProjectsCopy;
}) {
  const { params, pushLocal } = useBrowseUrl();
  const pagedEntries = useClientPagination(entries, 12, "page");
  const [selectedMediaState, setSelectedMediaState] = useState<{ slug: string; index: number }>({
    slug: "",
    index: 0,
  });

  const activeSlug = params.get("project");
  const activeEntry = activeSlug ? entries.find((item) => item.slug === activeSlug) ?? null : null;
  const activeMediaIndex = activeEntry && selectedMediaState.slug === activeEntry.slug
    ? selectedMediaState.index
    : 0;

  function openPreview(slug: string) {
    setSelectedMediaState({ slug, index: 0 });
    pushLocal({ project: slug });
  }

  function closePreview() {
    pushLocal({ project: null });
  }

  if (entries.length === 0) {
    return (
      <StudioHubEmpty
        headingLevel={3}
        icon="layers"
        title={copy.noPublishedProjects}
      />
    );
  }

  const dialogMediaItems = activeEntry
    ? [
        ...(activeEntry.showcaseVideoUrl
          ? [{ kind: "video" as const, url: activeEntry.showcaseVideoUrl, poster: activeEntry.coverUrl }]
          : activeEntry.coverUrl
            ? [{ kind: "image" as const, url: activeEntry.coverUrl, poster: null }]
            : []),
        ...activeEntry.galleryUrls
          .filter((url) => url !== activeEntry.coverUrl)
          .map((url) => ({ kind: "image" as const, url, poster: null })),
      ]
    : [];
  const currentDialogMedia = dialogMediaItems[activeMediaIndex] ?? dialogMediaItems[0] ?? null;
  const activeShowcaseHref = activeEntry ? `/${locale}/creators/${profileSlug}/${activeEntry.slug}` : "";
  const activeShareUrl = activeEntry ? `${origin}${activeShowcaseHref}` : "";
  const activeManageHref = activeEntry?.ownerUniverseId
    ? `/${locale}/studio/universes/${activeEntry.ownerUniverseId}/settings`
    : `/${locale}/studio/portfolio?tab=mine`;

  return (
    <>
      <div className={css.projectGrid}>
        {pagedEntries.items.map((entry) => {
          const showcaseHref = `/${locale}/creators/${profileSlug}/${entry.slug}`;
          return (
            <article
              className={css.projectCard}
              id={`project-${entry.slug}`}
              key={entry.slug}
            >
              <button
                type="button"
                className={css.projectCoverBtn}
                aria-label={`${copy.quickPreview}: ${entry.title}`}
                onClick={() => openPreview(entry.slug)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={entry.coverUrl ?? DEFAULT_PROJECT_THUMBNAIL_URL} alt={entry.title} />
              </button>

              <div className={css.projectBody}>
                <div className={css.cardMetaLine}>
                  <span className={css.showcaseCategory}>{entry.categoryLabel}</span>
                  <span aria-hidden="true" className={css.metaSep}>·</span>
                  <span className={css.statText}>{entry.updatedLabel}</span>
                </div>
                <h3 className={css.projectTitle}>
                  <button
                    type="button"
                    className={css.projectTitleBtn}
                    onClick={() => openPreview(entry.slug)}
                  >
                    {entry.title}
                  </button>
                </h3>
                <p className={css.projectPreview}>{entry.preview}</p>
              </div>

              <footer className={css.projectFooter}>
                <div className={css.projectMeta}>
                  <span className={css.projectMetaItem}>
                    <Icon name="eye" size={14} />
                    <span>{entry.viewsLabel}</span>
                  </span>
                  {entry.showcaseVideoUrl && (
                    <Tooltip content={copy.videoIncluded} side="top">
                      <span className={css.projectMetaItem} aria-label={copy.videoIncluded} tabIndex={0}>
                        <Icon name="film" size={14} />
                      </span>
                    </Tooltip>
                  )}
                </div>

                <div className={css.cardIconActions}>
                  <Tooltip content={copy.quickPreview} side="top">
                    <button
                      type="button"
                      className={css.iconBtnCompact}
                      aria-label={`${copy.quickPreview}: ${entry.title}`}
                      onClick={() => openPreview(entry.slug)}
                    >
                      <Icon name="expand" size={15} />
                    </button>
                  </Tooltip>
                  <ShareToolkit
                    compact
                    url={`${origin}${showcaseHref}`}
                    title={`${entry.title} · ${profileName}`}
                    copyLabel={copy.copyShareLink}
                    copiedLabel={copy.shareLinkCopied}
                    shareLabel={copy.shareProject}
                  />
                  <Tooltip content={copy.openFullShowcase} side="top">
                    <Link
                      className={css.iconBtnCompact}
                      aria-label={`${copy.openFullShowcase}: ${entry.title}`}
                      href={showcaseHref}
                    >
                      <Icon name="eye" size={15} />
                    </Link>
                  </Tooltip>
                </div>
              </footer>
            </article>
          );
        })}
      </div>

      <StudioPagination
        local
        paramName="page"
        page={pagedEntries.pagination.page}
        totalPages={pagedEntries.pagination.totalPages}
        total={pagedEntries.pagination.total}
        pageSize={pagedEntries.pagination.pageSize}
        itemCount={pagedEntries.items.length}
      />

      <StudioActionDialog
        open={Boolean(activeEntry)}
        size="xl"
        title={activeEntry?.title ?? copy.projectsTitle}
        description={activeEntry ? (
          <span className={css.profileMetaRow}>
            <span className={css.showcaseCategory}>{activeEntry.categoryLabel}</span>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span>{activeEntry.viewsLabel}</span>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span>{activeEntry.updatedLabel}</span>
          </span>
        ) : undefined}
        headerAction={activeEntry ? (
          <div className={css.dialogHeaderActions}>
            <ShareToolkit
              url={activeShareUrl}
              title={`${activeEntry.title} · ${profileName}`}
              copyLabel={copy.copyShareLink}
              copiedLabel={copy.shareLinkCopied}
              shareLabel={copy.shareProject}
              tooltipSide="bottom"
            />
            <Tooltip content={copy.openFullShowcase} side="bottom">
              <Link className={css.iconBtn} aria-label={copy.openFullShowcase} href={activeShowcaseHref}>
                <Icon name="expand" size={16} />
              </Link>
            </Tooltip>
            {isOwner && (
              <Tooltip content={copy.manageProjectPreview} side="bottom">
                <Link className={css.iconBtn} aria-label={copy.manageProjectPreview} href={activeManageHref}>
                  <Icon name="edit" size={16} />
                </Link>
              </Tooltip>
            )}
            <Tooltip content={copy.closeLabel} side="bottom">
              <button
                type="button"
                className={css.iconBtn}
                aria-label={copy.closeLabel}
                onClick={closePreview}
              >
                <Icon name="close" size={16} />
              </button>
            </Tooltip>
          </div>
        ) : undefined}
        onClose={closePreview}
      >
        {activeEntry && (
          <div className={css.previewDialogBody}>
            {currentDialogMedia ? (
              <div className={css.dialogMediaBlock}>
                <div className={css.mediaStage}>
                  {currentDialogMedia.kind === "video" ? (
                    <video
                      key={currentDialogMedia.url}
                      controls
                      preload="metadata"
                      poster={currentDialogMedia.poster ?? undefined}
                      src={currentDialogMedia.url}
                      className={css.dialogVideo}
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={currentDialogMedia.url}
                      alt={activeEntry.title}
                      className={css.dialogImage}
                    />
                  )}
                </div>

                {dialogMediaItems.length > 1 && (
                  <div className={css.thumbStrip} role="tablist" aria-label={copy.galleryTitle}>
                    {dialogMediaItems.map((media, idx) => (
                      <button
                        key={media.url}
                        type="button"
                        role="tab"
                        aria-selected={idx === activeMediaIndex}
                        className={css.thumbBtn}
                        data-active={idx === activeMediaIndex || undefined}
                        onClick={() => setSelectedMediaState({ slug: activeEntry.slug, index: idx })}
                      >
                        {media.kind === "video" ? (
                          media.poster ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={media.poster} alt={`${activeEntry.title} video`} />
                          ) : (
                            <span className={css.thumbFallback}>
                              <Icon name="film" size={18} />
                            </span>
                          )
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={media.url} alt={`${activeEntry.title} #${idx + 1}`} />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <StudioHubEmpty
                headingLevel={3}
                icon="image"
                title={copy.noShowcaseMediaTitle}
                description={copy.noShowcaseMediaBody}
                action={isOwner ? (
                  <Link className={styles.secondary} href={activeManageHref}>
                    {copy.addShowcaseMedia}
                  </Link>
                ) : undefined}
              />
            )}

            <div className={css.dialogDetailsGrid}>
              <div className={css.dialogAbout}>
                <h3>{copy.aboutProject}</h3>
                <p className={css.showcaseNarrative}>{activeEntry.preview}</p>
                {activeEntry.tags.length > 0 && (
                  <div className={css.tagList}>
                    {activeEntry.tags.map((tag) => (
                      <span className={css.tagItem} key={tag}>#{tag}</span>
                    ))}
                  </div>
                )}
              </div>

              <div className={css.dialogMetaCard}>
                <h3>{copy.showcaseDetails}</h3>
                <dl className={css.infoList}>
                  <div className={css.infoRow}>
                    <dt>{copy.categoryLabel}</dt>
                    <dd>{activeEntry.categoryLabel}</dd>
                  </div>
                  <div className={css.infoRow}>
                    <dt>{copy.viewsHeader}</dt>
                    <dd>{activeEntry.viewsLabel}</dd>
                  </div>
                  <div className={css.infoRow}>
                    <dt>{copy.mediaLabel}</dt>
                    <dd>{activeEntry.mediaSummary}</dd>
                  </div>
                  <div className={css.infoRow}>
                    <dt>{copy.updatedLabel}</dt>
                    <dd>{activeEntry.updatedLabel}</dd>
                  </div>
                  <div className={css.infoRow}>
                    <dt>{copy.visibilityLabel}</dt>
                    <dd className={css.visibilityPublic}>{copy.publicVisibility}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className={dialogStyles.actions}>
              <Link className={styles.secondary} href={activeShowcaseHref}>
                {copy.openFullShowcase}
              </Link>
              {isOwner && (
                <Link className={styles.secondary} href={activeManageHref}>
                  {copy.manageProjectPreview}
                </Link>
              )}
              <button type="button" className={styles.primary} onClick={closePreview}>
                {copy.closeLabel}
              </button>
            </div>
          </div>
        )}
      </StudioActionDialog>
    </>
  );
}
