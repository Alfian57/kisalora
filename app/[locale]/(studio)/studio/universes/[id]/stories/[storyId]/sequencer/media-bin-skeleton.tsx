"use client";

import { useTranslations } from "next-intl";
import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import styles from "./editor.module.css";

export function MediaBinSkeleton() {
  const t = useTranslations("studio");
  return (
    <ContentSkeleton className={styles.loadingLibrary} label={t("loading")}>
      <SkeletonBlock className={styles.loadingLibraryTitle} />
      <div className={styles.loadingLibraryRow}>
        <SkeletonBlock className={styles.loadingLibrarySearch} />
        <SkeletonBlock className={styles.loadingLibraryAction} />
        <SkeletonBlock className={styles.loadingLibraryAction} />
      </div>
      <div className={styles.loadingLibraryTabs}>
        <SkeletonBlock className={styles.loadingLibraryFilter} />
        <SkeletonBlock className={styles.loadingLibraryFilter} />
        <SkeletonBlock className={styles.loadingLibraryFilter} />
        <SkeletonBlock className={styles.loadingLibraryFilter} />
        <span className={styles.spacer} />
        <SkeletonBlock className={styles.loadingLibraryFilter} />
      </div>
      <div className={styles.loadingMediaGrid}>
        {Array.from({ length: 8 }, (_, index) => (
          <div className={styles.loadingMediaCard} key={index}>
            <SkeletonBlock className={styles.loadingThumbnail} />
            <SkeletonBlock className={styles.loadingMediaName} />
          </div>
        ))}
      </div>
      <SkeletonBlock className={styles.loadingLibraryFooter} />
    </ContentSkeleton>
  );
}
