"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import styles from "./auth.module.css";

const desktopQuery = "(min-width: 54rem)";
const motionQuery = "(prefers-reduced-motion: no-preference)";

export function AuthAmbientPanel({
  playLabel,
  pauseLabel,
}: {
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
    <div className={styles.art}>
      <video
        aria-hidden="true"
        className={styles.artVideo}
        data-state={state}
        loop
        muted
        onError={() => setState("poster")}
        onPause={() => setState((previous) => (previous === "poster" ? previous : "paused"))}
        onPlaying={() => setState("playing")}
        playsInline
        preload="none"
        ref={video}
        src="/marketing/landing/auth-elara-window.mp4"
      />
      <button aria-label={playing ? pauseLabel : playLabel} className={styles.artToggle} onClick={togglePlayback} type="button">
        <Icon name={playing ? "pause" : "play"} size={16} />
      </button>
    </div>
  );
}
