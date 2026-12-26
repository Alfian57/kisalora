"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { PageLoading } from "@/app/loading-state";
import heroPoster from "@/public/marketing/elara-observatory-poster.webp";
import styles from "./landing.module.css";
import { SceneLoop } from "./scene-loop";

const loadingDelayMs = 200;
const restoreHeroAfterMs = 2200;

export function HeroVideo({ loadingLabel }: {
  loadingLabel: string;
}) {
  const [pending, setPending] = useState(false);
  const [showLoading, setShowLoading] = useState(false);

  const updateLoading = useCallback((waiting: boolean) => {
    setPending(waiting);
    if (!waiting) setShowLoading(false);
  }, []);

  useEffect(() => {
    if (!pending) return;

    const reveal = window.setTimeout(() => setShowLoading(true), loadingDelayMs);
    // The film is decorative. Restore access to the still and the hero actions on a slow connection.
    const dismiss = window.setTimeout(() => setShowLoading(false), restoreHeroAfterMs);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(dismiss);
    };
  }, [pending]);

  return (
    <>
      <div className={styles.heroArt}>
        <Image
          alt=""
          className={styles.heroPoster}
          fetchPriority="high"
          fill
          priority
          sizes="100vw"
          src={heroPoster}
        />
        <SceneLoop
          autoplayQuery="(aspect-ratio > 3/4) and (prefers-reduced-motion: no-preference)"
          desktopSrc="/marketing/elara-observatory-desktop.mp4"
          src="/marketing/elara-observatory-loop.mp4"
          onAutoplayLoadingChange={updateLoading}
        />
      </div>
      {pending && showLoading && <PageLoading label={loadingLabel} />}
    </>
  );
}
