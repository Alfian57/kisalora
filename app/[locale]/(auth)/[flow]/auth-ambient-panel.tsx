"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./auth.module.css";

type AuthPanelCopy = {
  kicker: string;
  title: string;
  description: string;
};

const desktopQuery = "(min-width: 54.01rem)";
const motionQuery = "(prefers-reduced-motion: no-preference)";

export function AuthAmbientPanel({
  copy,
  playLabel,
  pauseLabel,
}: {
  copy: AuthPanelCopy;
  playLabel: string;
  pauseLabel: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const preference = useRef<boolean | null>(null);
  const [state, setState] = useState<"poster" | "playing" | "paused">("poster");
  const playing = state === "playing";

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;

    const desktop = window.matchMedia(desktopQuery);
    const motion = window.matchMedia(motionQuery);

    const syncPlayback = () => {
      if (desktop.matches && !document.hidden && (preference.current ?? motion.matches)) {
        void clip.play().catch(() => setState("poster"));
      } else {
        clip.pause();
      }
    };

    syncPlayback();
    desktop.addEventListener("change", syncPlayback);
    motion.addEventListener("change", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    return () => {
      desktop.removeEventListener("change", syncPlayback);
      motion.removeEventListener("change", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
    };
  }, []);

  function togglePlayback() {
    const clip = video.current;
    if (!clip) return;

    preference.current = clip.paused;
    if (clip.paused) void clip.play().catch(() => setState("poster"));
    else clip.pause();
  }

  return (
    <aside className={styles.art}>
      <video
        aria-hidden="true"
        className={styles.artVideo}
        data-state={state}
        loop
        muted
        onPause={() => setState((previous) => (previous === "poster" ? previous : "paused"))}
        onPlaying={() => setState("playing")}
        playsInline
        poster="/marketing/landing/auth-elara-window.webp"
        preload="none"
        ref={video}
        src="/marketing/landing/auth-elara-window.mp4"
      />
      <div className={styles.artScrim} aria-hidden="true" />
      <div className={styles.artContent}>
        <div className={styles.artBottom}>
          <div className={styles.artCopy}>
            <p className={styles.artKicker}>{copy.kicker}</p>
            <p className={styles.artTitle}>{copy.title}</p>
            <p className={styles.artDescription}>{copy.description}</p>
          </div>
          <button
            aria-label={playing ? pauseLabel : playLabel}
            className={styles.artToggle}
            data-playing={playing}
            onClick={togglePlayback}
            type="button"
          />
        </div>
      </div>
    </aside>
  );
}
