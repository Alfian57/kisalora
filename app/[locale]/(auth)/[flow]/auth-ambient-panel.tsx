"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/app/studio-icon";
import styles from "./auth.module.css";

const desktopQuery = "(min-width: 54rem)";
const motionQuery = "(prefers-reduced-motion: no-preference)";
const previewVideo = "/marketing/landing/auth-elara-window.mp4";
const previewPoster = "/marketing/landing/auth-elara-window.webp";

export function AuthAmbientPanel({ children, copy }: {
  children: ReactNode;
  copy: { title: string; description: string; play: string; pause: string };
}) {
  const video = useRef<HTMLVideoElement>(null);
  const preference = useRef<boolean | null>(null);
  const [state, setState] = useState<"paused" | "playing" | "unavailable">("paused");
  const playing = state === "playing";

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;

    const desktop = window.matchMedia(desktopQuery);
    const motion = window.matchMedia(motionQuery);

    const syncPlayback = () => {
      if (!document.hidden && (preference.current ?? (desktop.matches && motion.matches))) {
        // The poster stays visible if the browser blocks autoplay.
        void clip.play().catch(() => {});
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
    if (clip.paused) void clip.play().catch(() => {});
    else clip.pause();
  }

  return (
    <figure className={styles.art}>
      <figcaption className={styles.artCaption}>
        {children}
        <p className={styles.artHeadline}>{copy.title}</p>
        <p className={styles.artDescription}>{copy.description}</p>
      </figcaption>
      <video
        aria-hidden="true"
        className={styles.artVideo}
        hidden={state === "unavailable"}
        loop
        muted
        onError={() => setState("unavailable")}
        onPause={() => setState((previous) => (previous === "unavailable" ? previous : "paused"))}
        onPlay={() => setState("playing")}
        playsInline
        poster={previewPoster}
        preload="none"
        ref={video}
        src={previewVideo}
      />
      {state !== "unavailable" && (
        <button aria-label={playing ? copy.pause : copy.play} className={styles.artToggle} onClick={togglePlayback} type="button">
          <Icon name={playing ? "pause" : "play"} size={18} />
        </button>
      )}
    </figure>
  );
}
