import type { ReactNode } from "react";
import styles from "./content-skeleton.module.css";

export function ContentSkeleton({ label, className, children }: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div aria-busy="true" aria-label={label} className={[styles.region, className].filter(Boolean).join(" ")} role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={styles.shapes}>{children}</div>
    </div>
  );
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <span className={[styles.block, className].filter(Boolean).join(" ")} />;
}
