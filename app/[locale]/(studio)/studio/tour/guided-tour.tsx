"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { TourId } from "@/modules/universe/tours";
import { tourSteps, tourTitles, type TourStep } from "./tour-steps";
import css from "./guided-tour.module.css";

type Rect = { top: number; left: number; width: number; height: number };
type CardPos = { top: number; left: number };

function isVisibleElement(selector: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? el : null;
}

function clampVal(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function computeCardPosition(rect: Rect | null, cardW: number, cardH: number): CardPos {
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const margin = 12;
  const gap = 14;

  if (!rect) {
    return {
      top: Math.max(24, (viewportH - cardH) / 2),
      left: Math.max(margin, (viewportW - cardW) / 2),
    };
  }

  // Narrow left-edge elements (e.g., sidebar nav buttons): place card to the right
  if (rect.left < 140 && rect.width < 220 && viewportW - (rect.left + rect.width) >= cardW + gap + margin) {
    return {
      left: rect.left + rect.width + gap,
      top: clampVal(rect.top - 10, margin, Math.max(margin, viewportH - cardH - margin)),
    };
  }

  // Right-side panels or right-edge buttons: place card to the left if room allows
  if (rect.left > viewportW * 0.5 && rect.left >= cardW + gap + margin) {
    return {
      left: rect.left - cardW - gap,
      top: clampVal(rect.top, margin, Math.max(margin, viewportH - cardH - margin)),
    };
  }

  // Room below the highlighted element
  if (rect.top + rect.height + gap + cardH + margin <= viewportH) {
    return {
      top: rect.top + rect.height + gap,
      left: clampVal(rect.left, margin, Math.max(margin, viewportW - cardW - margin)),
    };
  }

  // Room above the highlighted element
  if (rect.top - gap - cardH >= margin) {
    return {
      top: rect.top - cardH - gap,
      left: clampVal(rect.left, margin, Math.max(margin, viewportW - cardW - margin)),
    };
  }

  // Room to the right of a tall left panel
  if (viewportW - (rect.left + rect.width) >= cardW + gap + margin) {
    return {
      left: rect.left + rect.width + gap,
      top: clampVal(rect.top + 16, margin, Math.max(margin, viewportH - cardH - margin)),
    };
  }

  // Large center canvas / stage fallback: float neatly near bottom-right
  return {
    left: Math.max(margin, viewportW - cardW - 24),
    top: Math.max(margin, viewportH - cardH - 24),
  };
}

export function GuidedTour({
  tourId,
  autoStart,
  blocked = false,
  replaySignal = 0,
  onFinished,
}: {
  tourId: TourId;
  autoStart: boolean;
  blocked?: boolean;
  replaySignal?: number;
  onFinished?: (action: "completed" | "skipped") => void;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<CardPos>({ top: 80, left: 24 });
  const cardRef = useRef<HTMLDivElement>(null);
  const lastReplayRef = useRef(replaySignal);

  const persistStatus = useCallback(
    async (action: "completed" | "skipped") => {
      try {
        await fetch("/api/v1/me/tours", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tourId, action }),
        });
      } catch {
        // Non-fatal
      }
    },
    [tourId],
  );

  const launch = useCallback(() => {
    if (blocked || typeof document === "undefined") return;
    if (document.querySelector("dialog[open]")) return;
    const available = tourSteps[tourId].filter((step) => Boolean(isVisibleElement(step.selector)));
    if (!available.length) return;
    setSteps(available);
    setIndex(0);
    setOpen(true);
  }, [blocked, tourId]);

  useEffect(() => {
    if (!autoStart || blocked) return;
    let cancelled = false;
    let attempts = 0;
    let timer = 0;
    const tryLaunch = () => {
      if (cancelled) return;
      if (!document.querySelector("dialog[open]")) {
        const available = tourSteps[tourId].filter((step) => Boolean(isVisibleElement(step.selector)));
        if (available.length > 0) {
          setSteps(available);
          setIndex(0);
          setOpen(true);
          return;
        }
      }
      attempts += 1;
      if (attempts < 20) {
        timer = window.setTimeout(tryLaunch, 450);
      }
    };
    timer = window.setTimeout(tryLaunch, 550);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [autoStart, blocked, tourId]);

  useEffect(() => {
    if (replaySignal > lastReplayRef.current) {
      lastReplayRef.current = replaySignal;
      const timer = window.setTimeout(() => launch(), 0);
      return () => window.clearTimeout(timer);
    }
    lastReplayRef.current = replaySignal;
  }, [replaySignal, launch]);

  const activeStep = steps[index];

  const updateRect = useCallback(() => {
    if (!open || !activeStep) return;
    const el = isVisibleElement(activeStep.selector);
    const nextRect: Rect | null = el
      ? (() => {
          const r = el.getBoundingClientRect();
          return {
            top: Math.max(4, r.top - 5),
            left: Math.max(4, r.left - 5),
            width: Math.min(window.innerWidth - 8, r.width + 10),
            height: Math.min(window.innerHeight - 8, r.height + 10),
          };
        })()
      : null;
    const cardW = cardRef.current?.offsetWidth || 364;
    const cardH = cardRef.current?.offsetHeight || 220;
    setRect(nextRect);
    setCardPos(computeCardPosition(nextRect, cardW, cardH));
  }, [open, activeStep]);

  useEffect(() => {
    if (!open || !activeStep) return;
    const el = isVisibleElement(activeStep.selector);
    if (el) {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    }
    const raf = window.requestAnimationFrame(updateRect);
    const settleTimer = window.setTimeout(updateRect, 220);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateRect) : null;
    if (ro && el) ro.observe(el);
    if (ro && cardRef.current) ro.observe(cardRef.current);
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      ro?.disconnect();
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
    };
  }, [open, activeStep, updateRect]);

  const closeTour = useCallback(
    (action: "completed" | "skipped") => {
      setOpen(false);
      onFinished?.(action);
      void persistStatus(action);
    },
    [onFinished, persistStatus],
  );

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeTour("skipped");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (index < steps.length - 1) setIndex((i) => i + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (index > 0) setIndex((i) => i - 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, steps.length, closeTour]);

  if (!open || !activeStep) return null;

  const isFirst = index === 0;
  const isLast = index === steps.length - 1;
  const tourTitle = isId ? tourTitles[tourId].id : tourTitles[tourId].en;

  return (
    <div className={css.overlay} role="dialog" aria-modal="true" aria-labelledby="kisalora-tour-title" data-guided-tour={tourId}>
      {rect ? (
        <div
          className={css.highlight}
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          aria-hidden="true"
        />
      ) : (
        <div className={css.backdrop} aria-hidden="true" />
      )}
      <div ref={cardRef} className={css.card} style={{ top: cardPos.top, left: cardPos.left }}>
        <div className={css.cardHeader}>
          <div className={css.headerMeta}>
            <span className={css.tourTag}>{tourTitle}</span>
            <span className={css.counter}>
              {index + 1} / {steps.length}
            </span>
          </div>
          <Tooltip content={isId ? "Tutup" : "Close"} side="bottom">
            <button
              type="button"
              className={css.closeBtn}
              aria-label={isId ? "Tutup panduan" : "Close tour"}
              onClick={() => closeTour("skipped")}
            >
              <Icon name="close" size={14} />
            </button>
          </Tooltip>
        </div>

        <h3 id="kisalora-tour-title" className={css.title}>
          {isId ? activeStep.titleId : activeStep.titleEn}
        </h3>
        <p className={css.body}>{isId ? activeStep.bodyId : activeStep.bodyEn}</p>

        {steps.length > 1 && (
          <div className={css.dots} role="tablist" aria-label={tourTitle}>
            {steps.map((step, i) => (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={isId ? `Langkah ${i + 1}: ${step.titleId}` : `Step ${i + 1}: ${step.titleEn}`}
                className={i === index ? css.dotActive : css.dot}
                onClick={() => setIndex(i)}
              />
            ))}
          </div>
        )}

        <div className={css.actions}>
          <button type="button" className={css.skipBtn} onClick={() => closeTour("skipped")}>
            {isId ? "Lewati" : "Skip"}
          </button>
          <div className={css.navBtns}>
            <button
              type="button"
              className={css.btn}
              disabled={isFirst}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              {isId ? "Kembali" : "Back"}
            </button>
            {isLast ? (
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                onClick={() => closeTour("completed")}
              >
                {isId ? "Selesai" : "Finish"}
              </button>
            ) : (
              <button
                type="button"
                className={`${css.btn} ${css.btnPrimary}`}
                onClick={() => setIndex((i) => Math.min(steps.length - 1, i + 1))}
              >
                {isId ? "Lanjut" : "Next"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
