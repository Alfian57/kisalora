"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./film-landing.module.css";

export function SceneLoop({
  src,
  poster,
  playLabel,
  pauseLabel,
  className,
}: {
  src: string;
  poster: string;
  playLabel: string;
  pauseLabel: string;
  className?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const preference = useRef<boolean | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const syncPlayback = () => {
      if (visible && (preference.current ?? !motion.matches)) void clip.play().catch(() => {});
      else clip.pause();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.4;
      syncPlayback();
    }, { threshold: 0.4 });

    observer.observe(clip);
    motion.addEventListener("change", syncPlayback);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", syncPlayback);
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
    <>
      <video
        aria-hidden="true"
        className={className ? `${styles.sceneVideo} ${className}` : styles.sceneVideo}
        loop
        muted
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        playsInline
        poster={poster}
        preload="none"
        ref={video}
        src={src}
      />
      <button
        aria-label={playing ? pauseLabel : playLabel}
        className={styles.playback}
        data-playing={playing}
        onClick={togglePlayback}
        type="button"
      />
    </>
  );
}
