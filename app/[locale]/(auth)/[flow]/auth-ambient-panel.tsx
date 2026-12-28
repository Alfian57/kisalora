"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import previewPoster from "@/public/marketing/landing/auth-elara-window.webp";
import styles from "./auth.module.css";

const desktopQuery = "(min-width: 54rem)";
const motionQuery = "(prefers-reduced-motion: no-preference)";
const previewVideo = "/marketing/landing/auth-elara-window.mp4";

export function AuthAmbientPanel({ children, copy }: {
  children: ReactNode;
  copy: { title: string; description: string };
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;

    const desktop = window.matchMedia(desktopQuery);
    const motion = window.matchMedia(motionQuery);

    const syncPlayback = () => {
      if (!document.hidden && desktop.matches && motion.matches) {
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

  return (
    <figure className={styles.art}>
      <Image
        alt=""
        className={styles.artPoster}
        fetchPriority="high"
        fill
        priority
        sizes="(max-width: 54rem) 100vw, 50vw"
        src={previewPoster}
      />
      <figcaption className={styles.artCaption}>
        {children}
        <p className={styles.artHeadline}>{copy.title}</p>
        <p className={styles.artDescription}>{copy.description}</p>
      </figcaption>
      <video
        aria-hidden="true"
        className={styles.artVideo}
        hidden={unavailable}
        loop
        muted
        onError={() => setUnavailable(true)}
        playsInline
        preload="none"
        ref={video}
        src={previewVideo}
      />
    </figure>
  );
}
