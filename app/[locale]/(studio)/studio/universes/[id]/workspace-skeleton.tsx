import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import css from "./production.module.css";

export function CreativeWorkspaceSkeleton({ label }: { label: string }) {
  return <ContentSkeleton className={css.loadingWorkspace} label={label}>
    <header className={css.loadingTools}>
      <SkeletonBlock className={css.loadingHeading} />
      <SkeletonBlock className={css.loadingAction} />
    </header>
    <div className={css.loadingColumns}>
      <aside className={css.loadingBrowser}>
        <SkeletonBlock className={css.loadingSearch} />
        {Array.from({ length: 7 }, (_, index) => <SkeletonBlock className={css.loadingItem} key={index} />)}
      </aside>
      <main className={css.loadingStage}>
        <SkeletonBlock className={css.loadingPortrait} />
        <SkeletonBlock className={css.loadingTitle} />
        <SkeletonBlock className={css.loadingText} />
        <SkeletonBlock className={css.loadingTextShort} />
        <div className={css.loadingFields}>
          {Array.from({ length: 4 }, (_, index) => <SkeletonBlock className={css.loadingField} key={index} />)}
        </div>
      </main>
      <aside className={css.loadingInspector}>
        <SkeletonBlock className={css.loadingInspectorTitle} />
        {Array.from({ length: 5 }, (_, index) => <SkeletonBlock className={css.loadingField} key={index} />)}
        <SkeletonBlock className={css.loadingSave} />
      </aside>
    </div>
  </ContentSkeleton>;
}
