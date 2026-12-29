import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import styles from "./hub.module.css";

export function ProjectHubSkeleton({ label, showHero = true }: { label: string; showHero?: boolean }) {
  return (
    <ContentSkeleton className={styles.loading} label={label}>
      <div className={styles.loadingMain}>
        {showHero && <SkeletonBlock className={styles.loadingHero} />}
        <div className={styles.loadingHeading}>
          <SkeletonBlock className={styles.loadingTitle} />
          <SkeletonBlock className={styles.loadingAction} />
        </div>
        <div className={styles.loadingControls}>
          <SkeletonBlock className={styles.loadingSearch} />
          <SkeletonBlock className={styles.loadingControl} />
          <SkeletonBlock className={styles.loadingControl} />
        </div>
        <div className={styles.loadingGallery}>
          {Array.from({ length: 6 }, (_, index) => (
            <div className={styles.loadingCard} key={index}>
              <SkeletonBlock className={styles.loadingCover} />
              <SkeletonBlock className={styles.loadingLine} />
              <SkeletonBlock className={styles.loadingMeta} />
            </div>
          ))}
        </div>
      </div>
    </ContentSkeleton>
  );
}
