import poster from "@/public/marketing/elara-observatory-poster.webp";
import styles from "./landing.module.css";
import { SceneLoop } from "./scene-loop";

export function HeroVideo({ playLabel, pauseLabel }: { playLabel: string; pauseLabel: string }) {
  return (
    <div className={styles.heroArt}>
      <SceneLoop
        autoplayQuery="(aspect-ratio > 3/4) and (prefers-reduced-motion: no-preference)"
        desktopSrc="/marketing/elara-observatory-desktop.mp4"
        src="/marketing/elara-observatory-loop.mp4"
        poster={poster.src}
        playLabel={playLabel}
        pauseLabel={pauseLabel}
      />
    </div>
  );
}
