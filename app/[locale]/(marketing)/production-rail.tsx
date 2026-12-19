"use client";

import { useEffect, useRef, type FocusEvent, type ReactNode } from "react";
import styles from "./film-landing.module.css";

const pinQuery =
  "(min-height: 30rem) and (prefers-reduced-motion: no-preference), " +
  "(min-width: 30.01rem) and (min-height: 22rem) and (prefers-reduced-motion: no-preference)";
const clampProgress = (value: number) => Math.min(1, Math.max(0, value));

export function ProductionRail({
  children,
  heading,
  phaseCount,
}: {
  children: ReactNode;
  heading: ReactNode;
  phaseCount: number;
}) {
  const runway = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const travel = useRef(0);

  useEffect(() => {
    const run = runway.current;
    const frame = stage.current;
    const strip = viewport.current;
    if (!run || !frame || !strip) return;

    const match = window.matchMedia(pinQuery);
    let tick = 0;

    const syncScroll = () => {
      tick = 0;
      if (!travel.current) return;

      const progress = clampProgress(-run.getBoundingClientRect().top / travel.current);
      strip.scrollLeft = progress * (strip.scrollWidth - strip.clientWidth);
    };

    const scheduleScroll = () => {
      if (travel.current && !tick) tick = requestAnimationFrame(syncScroll);
    };

    const measure = () => {
      if (match.matches && phaseCount > 1) {
        run.dataset.pinned = "true";
        run.style.setProperty("--rail-travel", `${75 * (phaseCount - 1)}svh`);
        travel.current = Math.max(0, run.offsetHeight - frame.offsetHeight);
        scheduleScroll();
      } else {
        travel.current = 0;
        delete run.dataset.pinned;
        run.style.removeProperty("--rail-travel");
        strip.scrollLeft = 0;
      }
    };

    const resize = new ResizeObserver(measure);
    resize.observe(frame);
    resize.observe(strip);
    measure();
    match.addEventListener("change", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", scheduleScroll, { passive: true });

    return () => {
      resize.disconnect();
      cancelAnimationFrame(tick);
      match.removeEventListener("change", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", scheduleScroll);
    };
  }, [phaseCount]);

  function focusPhase(event: FocusEvent<HTMLDivElement>) {
    const run = runway.current;
    const panel = event.target.closest("li");
    const panels = viewport.current?.firstElementChild?.children;
    if (!run || !panel || !panels || !travel.current || !event.target.matches(":focus-visible")) return;

    const index = Array.from(panels).indexOf(panel);
    const top = run.getBoundingClientRect().top;
    const target = index / (phaseCount - 1) * travel.current;
    if (index >= 0 && Math.abs(top + target) > 1) {
      window.scrollBy({ top: top + target, behavior: "instant" });
    }
  }

  return (
    <div className={styles.productionRunway} ref={runway}>
      <div className={styles.productionStage} ref={stage}>
        {heading}
        <div className={styles.productionViewport} onFocusCapture={focusPhase} ref={viewport}>
          {children}
        </div>
      </div>
    </div>
  );
}
