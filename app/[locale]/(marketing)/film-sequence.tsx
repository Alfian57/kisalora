"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type messages from "@/messages/en.json";
import pendant from "@/public/demo/elara-amber-pendant.webp";
import approach from "@/public/demo/elara-library-approach.webp";
import library from "@/public/demo/verdant-archive-location.webp";
import styles from "./film-landing.module.css";

const shots = [
  { id: "s01", frame: library, number: "01" },
  { id: "s02", frame: approach, number: "02" },
  { id: "s03", frame: pendant, number: "03" },
] as const;

const motionQuery = "(prefers-reduced-motion: reduce)";
const compactQuery = "(max-width: 48rem)";

function subscribeToMotion(onChange: () => void) {
  const preference = window.matchMedia(motionQuery);
  preference.addEventListener("change", onChange);
  return () => preference.removeEventListener("change", onChange);
}

export function FilmSequence({
  copy,
  playLabel,
  pauseLabel,
}: {
  copy: typeof messages.landing.film;
  playLabel: string;
  pauseLabel: string;
}) {
  const [active, setActive] = useState(0);
  const [inView, setInView] = useState(false);
  const [playback, setPlayback] = useState<boolean | null>(null);
  const [displayedClip, setDisplayedClip] = useState<string | null>(null);
  const [playingClip, setPlayingClip] = useState<string | null>(null);
  const reducedMotion = useSyncExternalStore(
    subscribeToMotion,
    () => window.matchMedia(motionQuery).matches,
    () => true,
  );

  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const steps = useRef<(HTMLLIElement | null)[]>([]);
  const shot = shots[active];
  const src = `/marketing/films/${shot.id}.mp4`;
  const playing = playingClip === src;
  const shouldPlay = inView && (playback ?? !reducedMotion);

  useEffect(() => {
    const monitor = stage.current;
    if (!monitor) return;
    let visible = false;
    const syncVisibility = () => setInView(visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.25;
      syncVisibility();
    }, {
      threshold: 0.25,
    });
    observer.observe(monitor);
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const compact = window.matchMedia(compactQuery);
    let frame = 0;

    function readScroll() {
      frame = 0;
      const marker = window.innerHeight * (compact.matches ? 0.72 : 0.54);
      let index = 0;
      for (const [step, row] of steps.current.entries()) {
        if (row && row.getBoundingClientRect().top <= marker) index = step;
      }
      setActive(index);
    }

    function scheduleRead() {
      if (!frame) frame = window.requestAnimationFrame(readScroll);
    }

    readScroll();
    window.addEventListener("scroll", scheduleRead, { passive: true });
    window.addEventListener("resize", scheduleRead);
    return () => {
      window.removeEventListener("scroll", scheduleRead);
      window.removeEventListener("resize", scheduleRead);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const clip = video.current;
    if (!clip) return;
    if (shouldPlay) void clip.play().catch(() => {});
    else clip.pause();
  }, [src, shouldPlay]);

  function togglePlayback() {
    const clip = video.current;
    if (!clip) return;
    setPlayback(clip.paused);
    if (clip.paused) void clip.play().catch(() => {});
    else clip.pause();
  }

  return (
    <section aria-labelledby="film-title" className={styles.filmSection} id="example">
      <div className={styles.container}>
        <div className={styles.sequence}>
          <div className={styles.filmStage}>
            <header className={styles.filmIntro}>
              <p className={styles.label}>{copy.kicker}</p>
              <h2 className={styles.display} id="film-title">{copy.title}</h2>
              <p className={styles.introCopy}>{copy.description}</p>
            </header>
            <div className={styles.monitor} ref={stage}>
              <div className={styles.monitorFrame}>
                {shots.map(({ id, frame }) => (
                  <Image
                    alt=""
                    className={styles.monitorStill}
                    data-visible={shot.id === id}
                    fill
                    key={id}
                    sizes="(max-width: 48rem) 92vw, (max-width: 96rem) 61vw, 960px"
                    src={frame}
                  />
                ))}
                <video
                  aria-hidden="true"
                  className={styles.monitorVideo}
                  data-visible={displayedClip === src}
                  key={src}
                  loop
                  muted
                  onPause={() => setPlayingClip((current) => current === src ? null : current)}
                  onPlay={() => setPlayingClip(src)}
                  onPlaying={() => setDisplayedClip(src)}
                  playsInline
                  preload="none"
                  ref={video}
                  src={src}
                />
                <div className={styles.clipProgress} aria-hidden="true">
                  {shots.map(({ number }, index) => (
                    <span key={number} data-current={index === active}>{number}</span>
                  ))}
                </div>
                <button
                  aria-label={playing ? pauseLabel : playLabel}
                  className={styles.playback}
                  data-playing={playing}
                  onClick={togglePlayback}
                  type="button"
                />
              </div>
            </div>
          </div>

          <ol className={styles.shotList} role="list">
            {shots.map(({ id, number }, index) => (
              <li
                aria-current={index === active ? "step" : undefined}
                className={styles.shot}
                id={`film-${id}`}
                key={id}
                ref={(row) => { steps.current[index] = row; }}
              >
                <div className={styles.shotNote}>
                  <p className={styles.label}>{number} <span aria-hidden="true">/</span> {copy.shots[id].framing}</p>
                  <h3>{copy.shots[id].title}</h3>
                  <p className={styles.shotDescription}>{copy.shots[id].description}</p>
                  <p className={styles.shotReference}>{copy.shots[id].reference}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
