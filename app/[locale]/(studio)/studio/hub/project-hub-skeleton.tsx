import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import styles from "./hub.module.css";

export function ProjectHubSkeleton({ label }: { label: string }) {
  return <ContentSkeleton className={styles.loading} label={label}>
    <div className={styles.loadingSidebar}>
      <SkeletonBlock className={styles.loadingNav} />
      <SkeletonBlock className={styles.loadingNav} />
      <SkeletonBlock className={styles.loadingNav} />
      <SkeletonBlock className={styles.loadingNav} />
      <SkeletonBlock className={styles.loadingFolder} />
    </div>
    <main className={styles.loadingMain}>
      <SkeletonBlock className={styles.loadingHero} />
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
        {Array.from({ length: 6 }, (_, index) => <div className={styles.loadingCard} key={index}>
          <SkeletonBlock className={styles.loadingCover} />
          <SkeletonBlock className={styles.loadingLine} />
          <SkeletonBlock className={styles.loadingMeta} />
        </div>)}
      </div>
    </main>
  </ContentSkeleton>;
}
