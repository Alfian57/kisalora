"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Tooltip } from "@/app/studio-tooltip";
import type messages from "@/messages/en.json";
import study from "@/public/marketing/landing/elara-study.webp";
import edit from "@/public/marketing/landing/archive-edit.webp";
import productionFrame from "@/public/marketing/landing/v02.webp";
import styles from "./film-landing.module.css";
import { SceneLoop } from "./scene-loop";

const pinQuery =
  "(min-height: 34rem) and (prefers-reduced-motion: no-preference), " +
  "(min-width: 37rem) and (min-height: 22rem) and (prefers-reduced-motion: no-preference)";

type ProductionProps = {
  copy: typeof messages.landing.production;
};

export function ProductionRail({ copy }: ProductionProps) {
  const runway = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const last = copy.steps.length - 1;

  useEffect(() => {
    const run = runway.current;
    const frame = stage.current;
    if (!run || !frame || !last) return;

    const match = window.matchMedia(pinQuery);
    let tick = 0;
    const sync = () => {
      tick = 0;
      if (!match.matches) {
        setActive(null);
        return;
      }
      const travel = run.offsetHeight - frame.offsetHeight;
      const position = travel > 0 ? -run.getBoundingClientRect().top / travel : 0;
      setActive(Math.round(Math.min(1, Math.max(0, position)) * last));
    };

    const schedule = () => {
      if (!tick) tick = requestAnimationFrame(sync);
    };

    const resize = new ResizeObserver(schedule);
    resize.observe(run);
    resize.observe(frame);
    schedule();
    match.addEventListener("change", schedule);
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      resize.disconnect();
      match.removeEventListener("change", schedule);
      window.removeEventListener("scroll", schedule);
      cancelAnimationFrame(tick);
    };
  }, [last]);

  function selectPhase(index: number) {
    const run = runway.current;
    const frame = stage.current;
    if (!run || !frame || !last) return;
    const travel = run.offsetHeight - frame.offsetHeight;
    window.scrollBy({ top: run.getBoundingClientRect().top + travel * index / last, behavior: "instant" });
  }

  return (
    <section aria-labelledby="workflow-title" className={styles.production} id="workflow">
      <div
        ref={runway}
        className={styles.productionRunway}
        data-pinned={active !== null || undefined}
        style={active === null ? undefined : { height: `calc(100dvh + ${70 * last}svh)` }}
      >
        <div className={styles.productionStage} ref={stage}>
          <header className={styles.productionLead}>
            <p className={styles.label}>{copy.label}</p>
            <h2 id="workflow-title">{copy.title}</h2>
            <p className={styles.introCopy}>{copy.description}</p>
            {active !== null && (
              <div className={styles.phaseChoices}>
                {copy.steps.map(({ phase }, index) => (
                  <Tooltip key={phase} content={phase} side="top">
                    <button
                      type="button"
                      aria-label={`0${index + 1} — ${phase}`}
                      aria-current={index === active ? "step" : undefined}
                      onClick={() => selectPhase(index)}
                    >
                      0{index + 1}
                    </button>
                  </Tooltip>
                ))}
              </div>
            )}
          </header>
          <ol className={styles.productionSteps} role="list">
            {copy.steps.map(({ phase, title, description }, index) => {
              const visible = active === null || index === active;
              return (
                <li key={phase} inert={!visible} data-before={active !== null && index < active}>
                  <div className={styles.productionFrame}>
                    {index === 1 ? (
                      <SceneLoop
                        active={visible}
                        src="/marketing/landing/v02.mp4"
                        posterImage={productionFrame}
                        posterSizes="(max-width: 48rem) 100vw, 80vw"
                      />
                    ) : (
                      <Image alt="" fill sizes="(max-width: 48rem) 100vw, 80vw" src={index === 0 ? study : edit} />
                    )}
                  </div>
                  <div className={styles.productionStepCopy}>
                    <p className={styles.label}>{phase}</p>
                    <h3>{title}</h3>
                    <p>{description}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
