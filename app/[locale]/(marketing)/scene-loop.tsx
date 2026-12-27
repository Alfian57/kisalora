"use client";

import Image, { type StaticImageData } from "next/image";
import { useEffect, useRef, useState } from "react";
import styles from "./film-landing.module.css";

type SceneLoopProps = {
  src: string;
  desktopSrc?: string;
  autoplayQuery?: string;
  poster?: string;
  posterImage?: StaticImageData;
  posterSizes?: string;
  className?: string;
  active?: boolean;
  onAutoplayLoadingChange?: (pending: boolean) => void;
  playbackControl?: boolean;
  locale?: string;
};

export function SceneLoop({
  src, desktopSrc, poster, posterImage, posterSizes, className, active = true, onAutoplayLoadingChange, playbackControl = false, locale = "en",
  autoplayQuery = "(prefers-reduced-motion: no-preference)",
}: SceneLoopProps) {
  const video = useRef<HTMLVideoElement>(null);
  const manual = useRef<"play" | "pause" | null>(null);
  const [state, setState] = useState<"poster" | "playing" | "paused">("poster");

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
      if (visible && !document.hidden && (manual.current === "play" || (manual.current !== "pause" && motion.matches))) {
        if (clip.paused && clip.readyState < clip.HAVE_CURRENT_DATA) {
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

  return (
    <>
      {posterImage && (
        <Image
          alt=""
          className={className ? `${styles.scenePoster} ${className}` : styles.scenePoster}
          fill
          sizes={posterSizes ?? "(max-width: 48rem) 100vw, 80vw"}
          src={posterImage}
        />
      )}
      <video
        aria-hidden="true"
        className={className ? `${styles.sceneVideo} ${className}` : styles.sceneVideo}
        data-has-poster-image={posterImage ? "true" : undefined}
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
        poster={posterImage ? undefined : poster}
        style={!posterImage && poster ? { backgroundImage: `url("${poster}")` } : undefined}
        preload="none"
        ref={video}
        src={desktopSrc ? undefined : src}
      >
        {desktopSrc && <>
          <source media="(min-width: 64rem)" src={desktopSrc} type="video/mp4" />
          <source src={src} type="video/mp4" />
        </>}
      </video>
      {playbackControl && <button type="button" className={styles.playbackControl}
        onClick={() => {
          const clip = video.current;
          if (!clip) return;
          if (clip.paused) { manual.current = "play"; void clip.play().catch(() => setState("poster")); }
          else { manual.current = "pause"; clip.pause(); }
        }}>{state === "playing" ? (locale === "id" ? "Jeda" : "Pause") : (locale === "id" ? "Putar" : "Play")}</button>}
    </>
  );
}
