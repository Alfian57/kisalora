"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import chrome from "@/app/[locale]/(studio)/studio/chrome/studio.module.css";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import styles from "./loading-state.module.css";

export function LoadingState({ label, variant = "section", className }: {
  label: string;
  variant?: "section" | "screen";
  className?: string;
}) {
  return (
    <div className={[chrome.palette, styles.surface, className].filter(Boolean).join(" ")} data-loading-variant={variant}>
      {variant === "screen" && <Image src={emblem} alt="" width={48} height={48} loading="eager" />}
      <p className={styles.status} role="status">{label}</p>
      <progress aria-label={label} className="sr-only" />
      <div className={styles.track} aria-hidden="true" />
    </div>
  );
}

export function PageLoading({ label }: { label: string }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const layer = dialog.current;
    if (!layer) return;

    // Upgrade the visible server fallback to the browser top layer once it hydrates.
    if (layer.open) layer.close();
    layer.showModal();
    return () => layer.close();
  }, []);

  return (
    <dialog aria-label={label} className={styles.dialog} open ref={dialog} onCancel={(event) => event.preventDefault()}>
      <LoadingState label={label} variant="screen" />
    </dialog>
  );
}
