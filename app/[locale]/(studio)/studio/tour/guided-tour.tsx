"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import type { TourId } from "@/modules/universe/tours";
import { tourSteps, type TourStep } from "./tour-steps";
import css from "./guided-tour.module.css";

type Rect = { top: number; left: number; width: number; height: number };

function isVisibleElement(selector: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? el : null;
}

export function GuidedTour({
  tourId,
  autoStart,
  blocked = false,
  replaySignal = 0,
}: {
  tourId: TourId;
  autoStart: boolean;
  blocked?: boolean;
  replaySignal?: number;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);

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
        launch();
        return;
      }
      attempts += 1;
      if (attempts < 30) {
        timer = window.setTimeout(tryLaunch, 500);
      }
    };
    timer = window.setTimeout(tryLaunch, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [autoStart, blocked, launch]);

  useEffect(() => {
    if (replaySignal > 0) {
      const timer = window.setTimeout(() => launch(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [replaySignal, launch]);

  const activeStep = steps[index];

  const updateRect = useCallback(() => {
    if (!open || !activeStep) return;
    const el = isVisibleElement(activeStep.selector);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setRect({
      top: Math.max(4, r.top - 6),
      left: Math.max(4, r.left - 6),
      width: Math.min(window.innerWidth - 8, r.width + 12),
      height: Math.min(window.innerHeight - 8, r.height + 12),
    });
  }, [open, activeStep]);

  useEffect(() => {
    if (!open || !activeStep) return;
    const el = isVisibleElement(activeStep.selector);
    if (el) {
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    }
    const raf = window.requestAnimationFrame(updateRect);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateRect) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
    };
  }, [open, activeStep, updateRect]);

  const closeTour = useCallback(
    (action: "completed" | "skipped") => {
      setOpen(false);
      void persistStatus(action);
    },
    [persistStatus],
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
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardTop = rect
    ? rect.top + rect.height + 190 < viewportH
      ? rect.top + rect.height + 14
      : Math.max(16, rect.top - 196)
    : Math.max(24, viewportH / 2 - 90);
  const cardLeft = rect
    ? Math.max(12, Math.min(viewportW - 376, rect.left))
    : Math.max(12, viewportW / 2 - 180);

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
      <div className={css.card} style={{ top: cardTop, left: cardLeft }}>
        <span className={css.counter}>
          {isId ? `Langkah ${index + 1} dari ${steps.length}` : `Step ${index + 1} of ${steps.length}`}
        </span>
        <h3 id="kisalora-tour-title" className={css.title}>
          {isId ? activeStep.titleId : activeStep.titleEn}
        </h3>
        <p className={css.body}>{isId ? activeStep.bodyId : activeStep.bodyEn}</p>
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
