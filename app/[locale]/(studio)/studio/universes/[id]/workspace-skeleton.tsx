import { ContentSkeleton, SkeletonBlock } from "@/app/content-skeleton";
import css from "./production.module.css";

export function CreativeWorkspaceSkeleton({
  label,
  variant = "three-col",
}: {
  label: string;
  variant?: "three-col" | "two-col" | "canvas" | "assets";
}) {
  const columnsClass = variant === "two-col"
    ? css.loadingColumnsTwo
    : variant === "canvas"
      ? css.loadingColumnsCanvas
      : css.loadingColumns;

  return (
    <ContentSkeleton className={css.loadingWorkspace} label={label}>
      <header className={css.loadingTools}>
        <SkeletonBlock className={css.loadingHeading} />
        <SkeletonBlock className={css.loadingAction} />
      </header>
      <div className={columnsClass}>
        {variant !== "canvas" && (
          <div className={css.loadingBrowser}>
            <SkeletonBlock className={css.loadingSearch} />
            {Array.from({ length: 7 }, (_, index) => (
              <SkeletonBlock className={css.loadingItem} key={index} />
            ))}
          </div>
        )}
        <div className={css.loadingStage}>
          {variant === "assets" ? (
            <div className={css.loadingAssetGrid}>
              {Array.from({ length: 8 }, (_, index) => (
                <div className={css.loadingAssetCard} key={index}>
                  <SkeletonBlock className={css.loadingAssetThumb} />
                  <SkeletonBlock className={css.loadingText} />
                  <SkeletonBlock className={css.loadingTextShort} />
                </div>
              ))}
            </div>
          ) : variant === "canvas" ? (
            <SkeletonBlock className={css.loadingCanvas} />
          ) : (
            <>
              <SkeletonBlock className={css.loadingPortrait} />
              <SkeletonBlock className={css.loadingTitle} />
              <SkeletonBlock className={css.loadingText} />
              <SkeletonBlock className={css.loadingTextShort} />
              <div className={css.loadingFields}>
                {Array.from({ length: 4 }, (_, index) => (
                  <SkeletonBlock className={css.loadingField} key={index} />
                ))}
              </div>
            </>
          )}
        </div>
        {variant !== "two-col" && (
          <div className={css.loadingInspector}>
            <SkeletonBlock className={css.loadingInspectorTitle} />
            {Array.from({ length: 5 }, (_, index) => (
              <SkeletonBlock className={css.loadingField} key={index} />
            ))}
            <SkeletonBlock className={css.loadingSave} />
          </div>
        )}
      </div>
    </ContentSkeleton>
  );
}
