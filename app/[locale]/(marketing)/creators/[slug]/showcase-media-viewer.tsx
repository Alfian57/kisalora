"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Tooltip } from "@/app/studio-tooltip";
import styles from "@/app/workspace.module.css";
import { StudioHubEmpty } from "../../../(studio)/studio/hub/studio-hub-ui";
import css from "./creator-portfolio.module.css";

export function ShowcaseMediaViewer({
  title,
  coverUrl,
  showcaseVideoUrl,
  galleryUrls,
  isOwner,
  manageHref,
  copy,
}: {
  title: string;
  coverUrl: string | null;
  showcaseVideoUrl: string | null;
  galleryUrls: string[];
  isOwner: boolean;
  manageHref: string;
  copy: {
    videoIncluded: string;
    galleryTitle: string;
    noShowcaseMediaTitle: string;
    noShowcaseMediaBody: string;
    addShowcaseMedia: string;
    viewImage: string;
    previousImage: string;
    nextImage: string;
    closeLabel: string;
  };
}) {
  const lightboxImages = [
    ...(!showcaseVideoUrl && coverUrl ? [coverUrl] : []),
    ...galleryUrls.filter((url) => showcaseVideoUrl || url !== coverUrl),
  ];
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const currentImage = lightboxIndex !== null ? lightboxImages[lightboxIndex] ?? null : null;

  useEffect(() => {
    if (lightboxIndex === null || lightboxImages.length <= 1) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setLightboxIndex((prev) => (prev === null ? null : (prev - 1 + lightboxImages.length) % lightboxImages.length));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % lightboxImages.length));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIndex, lightboxImages.length]);

  function openImageByUrl(url: string) {
    const idx = lightboxImages.indexOf(url);
    if (idx >= 0) setLightboxIndex(idx);
  }

  return (
    <>
      {showcaseVideoUrl ? (
        <section className={css.section} aria-label={copy.videoIncluded}>
          <div className={css.mediaStage}>
            <video
              controls
              preload="metadata"
              poster={coverUrl ?? undefined}
              src={showcaseVideoUrl}
              className={css.showcaseVideo}
            />
          </div>
        </section>
      ) : coverUrl ? (
        <section className={css.section} aria-label={title}>
          <div className={css.mediaStageInteractive}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={coverUrl}
              alt={title}
              className={css.showcaseCover}
              onClick={() => openImageByUrl(coverUrl)}
            />
            <Tooltip content={copy.viewImage} side="left">
              <button
                type="button"
                className={css.mediaExpandBtn}
                aria-label={copy.viewImage}
                onClick={() => openImageByUrl(coverUrl)}
              >
                <Icon name="expand" size={16} />
              </button>
            </Tooltip>
          </div>
        </section>
      ) : (
        <section className={css.section} aria-label={copy.noShowcaseMediaTitle}>
          <StudioHubEmpty
            headingLevel={2}
            icon="image"
            title={copy.noShowcaseMediaTitle}
            description={copy.noShowcaseMediaBody}
            action={isOwner ? (
              <Link className={styles.secondary} href={manageHref}>
                {copy.addShowcaseMedia}
              </Link>
            ) : undefined}
          />
        </section>
      )}

      {galleryUrls.length > 0 && (
        <section className={css.section} aria-labelledby="showcase-gallery">
          <div className={css.sectionHeader}>
            <h2 id="showcase-gallery">{copy.galleryTitle}</h2>
            <span aria-hidden="true" className={css.metaSep}>·</span>
            <span className={css.sectionCount}>{galleryUrls.length}</span>
          </div>
          <div className={css.galleryGrid}>
            {galleryUrls.map((imgUrl, idx) => (
              <button
                key={imgUrl}
                type="button"
                className={css.galleryItem}
                aria-label={`${copy.viewImage} #${idx + 1}`}
                onClick={() => openImageByUrl(imgUrl)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imgUrl} alt={`${title} #${idx + 1}`} />
              </button>
            ))}
          </div>
        </section>
      )}

      <StudioActionDialog
        open={currentImage !== null}
        size="xl"
        title={title}
        description={lightboxIndex !== null ? `${lightboxIndex + 1} / ${lightboxImages.length}` : undefined}
        headerAction={
          <div className={css.dialogHeaderActions}>
            {lightboxImages.length > 1 && (
              <>
                <Tooltip content={copy.previousImage} side="bottom">
                  <button
                    type="button"
                    className={css.iconBtn}
                    aria-label={copy.previousImage}
                    onClick={() => setLightboxIndex((prev) => (prev === null ? null : (prev - 1 + lightboxImages.length) % lightboxImages.length))}
                  >
                    <Icon name="chevronLeft" size={16} />
                  </button>
                </Tooltip>
                <Tooltip content={copy.nextImage} side="bottom">
                  <button
                    type="button"
                    className={css.iconBtn}
                    aria-label={copy.nextImage}
                    onClick={() => setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % lightboxImages.length))}
                  >
                    <Icon name="chevronRight" size={16} />
                  </button>
                </Tooltip>
              </>
            )}
            <Tooltip content={copy.closeLabel} side="bottom">
              <button
                type="button"
                className={css.iconBtn}
                aria-label={copy.closeLabel}
                onClick={() => setLightboxIndex(null)}
              >
                <Icon name="close" size={16} />
              </button>
            </Tooltip>
          </div>
        }
        onClose={() => setLightboxIndex(null)}
      >
        {currentImage && (
          <div className={css.lightboxBody}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={currentImage} alt={title} className={css.lightboxImage} />
          </div>
        )}
      </StudioActionDialog>
    </>
  );
}
