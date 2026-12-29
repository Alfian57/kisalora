"use client";

import styles from "./landing.module.css";
import { SceneLoop } from "./scene-loop";

export function HeroVideo() {
  return (
    <div className={styles.heroArt}>
      <picture>
        <source media="(max-aspect-ratio: 3/4)" srcSet="/marketing/landing/observatory-portrait.webp" />
        <img alt="" className={styles.heroPoster} fetchPriority="high" src="/marketing/elara-observatory-poster.webp" />
      </picture>
      <SceneLoop
        autoplayQuery="(aspect-ratio > 3/4) and (prefers-reduced-motion: no-preference)"
        desktopSrc="/marketing/elara-observatory-desktop.mp4"
        src="/marketing/elara-observatory-loop.mp4"
      />
    </div>
  );
}
