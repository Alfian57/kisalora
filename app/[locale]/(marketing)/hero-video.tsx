"use client";

import { useEffect, useRef, useState } from "react";
import poster from "@/public/marketing/elara-observatory-poster.webp";
import styles from "./landing.module.css";

export function HeroVideo({ playLabel, pauseLabel }: { playLabel: string; pauseLabel: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const applyMotionPreference = () => {
      if (motion.matches) element.pause();
      else void element.play().catch(() => {});
    };

    applyMotionPreference();
    motion.addEventListener("change", applyMotionPreference);
    return () => motion.removeEventListener("change", applyMotionPreference);
  }, []);

  function togglePlayback() {
    const element = video.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => {});
    else element.pause();
  }

  return (
    <>
      <div className={styles.heroArt}>
        <video
          aria-hidden="true"
          className={styles.heroVideo}
          loop
          muted
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          playsInline
          poster={poster.src}
          preload="none"
          ref={video}
        >
          <source media="(min-width: 64rem)" src="/marketing/elara-observatory-desktop.mp4" type="video/mp4" />
          <source src="/marketing/elara-observatory-loop.mp4" type="video/mp4" />
        </video>
      </div>
      <button
        aria-label={playing ? pauseLabel : playLabel}
        className={styles.heroPlayback}
        data-playing={playing}
        onClick={togglePlayback}
        type="button"
      />
    </>
  );
}
