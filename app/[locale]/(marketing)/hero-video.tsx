"use client";

import { useCallback, useEffect, useState } from "react";
import { PageLoading } from "@/app/loading-state";
import styles from "./landing.module.css";
import { SceneLoop } from "./scene-loop";

const loadingDelayMs = 200;
const restoreHeroAfterMs = 2200;

export function HeroVideo({ loadingLabel, locale }: {
  locale: string;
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
        <picture>
          <source media="(max-aspect-ratio: 3/4)" srcSet="/marketing/landing/observatory-portrait.webp" />
          <img alt="" className={styles.heroPoster} fetchPriority="high" src="/marketing/elara-observatory-poster.webp" />
        </picture>
        <SceneLoop playbackControl locale={locale}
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
