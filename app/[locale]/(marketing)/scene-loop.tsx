"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./film-landing.module.css";

type SceneLoopProps = {
  src: string;
  desktopSrc?: string;
  autoplayQuery?: string;
  poster?: string;
  playLabel: string;
  pauseLabel: string;
  className?: string;
  active?: boolean;
  onAutoplayLoadingChange?: (pending: boolean) => void;
};

export function SceneLoop({
  src, desktopSrc, poster, playLabel, pauseLabel, className, active = true, onAutoplayLoadingChange,
  autoplayQuery = "(prefers-reduced-motion: no-preference)",
}: SceneLoopProps) {
  const video = useRef<HTMLVideoElement>(null);
  const preference = useRef<boolean | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<"poster" | "playing" | "paused">("poster");
  const playing = state === "playing";

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;
    if (!active) {
      clip.pause();
      onAutoplayLoadingChange?.(false);
      return;
    }

    const motion = window.matchMedia(autoplayQuery);
    let visible = false;
    const syncPlayback = () => {
      if (visible && !document.hidden && (preference.current ?? motion.matches)) {
        if (preference.current === null && clip.paused && clip.readyState < clip.HAVE_CURRENT_DATA) {
          onAutoplayLoadingChange?.(true);
        }
        void clip.play().catch(() => {
          setState("poster");
          onAutoplayLoadingChange?.(false);
        });
      } else {
        clip.pause();
        onAutoplayLoadingChange?.(false);
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.4;
      setReady(true);
      syncPlayback();
    }, { threshold: 0.4 });

    observer.observe(clip);
    motion.addEventListener("change", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
    };
  }, [active, autoplayQuery, onAutoplayLoadingChange]);

  function togglePlayback() {
    const clip = video.current;
    if (!clip) return;

    onAutoplayLoadingChange?.(false);
    preference.current = clip.paused;
    if (clip.paused) void clip.play().catch(() => setState("poster"));
    else clip.pause();
  }

  return (
    <>
      <video
        aria-hidden="true"
        className={className ? `${styles.sceneVideo} ${className}` : styles.sceneVideo}
        data-state={state}
        loop
        muted
        onError={() => onAutoplayLoadingChange?.(false)}
        onPause={() => {
          setState((previous) => previous === "poster" ? previous : "paused");
          onAutoplayLoadingChange?.(false);
        }}
        onPlaying={() => {
          setState("playing");
          onAutoplayLoadingChange?.(false);
        }}
        playsInline
        poster={poster}
        style={poster ? { backgroundImage: `url("${poster}")` } : undefined}
        preload="none"
        ref={video}
        src={desktopSrc ? undefined : src}
      >
        {desktopSrc && <>
          <source media="(min-width: 64rem)" src={desktopSrc} type="video/mp4" />
          <source src={src} type="video/mp4" />
        </>}
      </video>
      <button
        aria-label={playing ? pauseLabel : playLabel}
        className={styles.playback}
        data-playing={playing}
        disabled={!ready || !active}
        onClick={togglePlayback}
        type="button"
      />
    </>
  );
}
