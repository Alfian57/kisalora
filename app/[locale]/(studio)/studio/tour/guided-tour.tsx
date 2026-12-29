"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import type { TourId } from "@/modules/universe/tours";
import { tourSteps, tourTitles, type TourPlacement, type TourStep } from "./tour-steps";
import css from "./guided-tour.module.css";

type Rect = { top: number; left: number; width: number; height: number; radius: number };
type CardPos = { top: number; left: number };

function clampVal(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function findVisibleElement(selector: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const matches = document.querySelectorAll<HTMLElement>(selector);
  for (const el of matches) {
    if (el.closest("dialog:not([open])")) continue;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    return el;
  }
  return null;
}

function scrollTargetIntoView(el: HTMLElement) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const header = document.querySelector<HTMLElement>("header[data-project]");
  const stickyTop = header && !el.closest("header[data-project]")
    ? Math.max(0, header.getBoundingClientRect().bottom)
    : 0;

  const r = el.getBoundingClientRect();
  const fullyVisible = r.top >= stickyTop + 8 && r.bottom <= vh - 8 && r.left >= 4 && r.right <= vw - 4;
  if (!fullyVisible) {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
  }

  // Ensure target is not tucked beneath the sticky top workspace bar
  const after = el.getBoundingClientRect();
  if (stickyTop > 0 && after.top < stickyTop + 8 && after.height < vh - stickyTop - 24) {
    const delta = after.top - (stickyTop + 16);
    if (window.scrollY > 0 || delta < 0) {
      window.scrollBy({ top: delta, behavior: "auto" });
    }
  }
}

function computeClippedRect(el: HTMLElement): Rect | null {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const raw = el.getBoundingClientRect();
  if (raw.width < 2 || raw.height < 2) return null;

  let left = raw.left;
  let top = raw.top;
  let right = raw.right;
  let bottom = raw.bottom;

  let clippedLeft = false;
  let clippedTop = false;
  let clippedRight = false;
  let clippedBottom = false;

  // Intersect with every clipping/scrollable ancestor so highlight never bleeds past pane headers or splitters
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const st = window.getComputedStyle(parent);
    const clipX = st.overflowX === "hidden" || st.overflowX === "clip" || st.overflowX === "auto" || st.overflowX === "scroll";
    const clipY = st.overflowY === "hidden" || st.overflowY === "clip" || st.overflowY === "auto" || st.overflowY === "scroll";
    if (clipX || clipY) {
      const pr = parent.getBoundingClientRect();
      if (clipX) {
        if (pr.left > left) { left = pr.left; clippedLeft = true; }
        if (pr.right < right) { right = pr.right; clippedRight = true; }
      }
      if (clipY) {
        if (pr.top > top) { top = pr.top; clippedTop = true; }
        if (pr.bottom < bottom) { bottom = pr.bottom; clippedBottom = true; }
      }
    }
    parent = parent.parentElement;
  }

  // Clamp to visible viewport
  if (left < 0) { left = 0; clippedLeft = true; }
  if (top < 0) { top = 0; clippedTop = true; }
  if (right > vw) { right = vw; clippedRight = true; }
  if (bottom > vh) { bottom = vh; clippedBottom = true; }

  const visibleW = right - left;
  const visibleH = bottom - top;
  if (visibleW < 4 || visibleH < 4) return null;

  // Use crisp 0px inset for large structural panels/panes and subtle 4px breathing room for compact controls
  const isLargeRegion = visibleW >= 420 || visibleH >= 240;
  const basePad = isLargeRegion ? 0 : 4;
  const margin = 4;

  const padL = clippedLeft ? 0 : basePad;
  const padT = clippedTop ? 0 : basePad;
  const padR = clippedRight ? 0 : basePad;
  const padB = clippedBottom ? 0 : basePad;

  const finalLeft = clampVal(left - padL, margin, vw - margin);
  const finalTop = clampVal(top - padT, margin, vh - margin);
  const finalRight = clampVal(right + padR, finalLeft, vw - margin);
  const finalBottom = clampVal(bottom + padB, finalTop, vh - margin);

  const computedRadius = Number.parseFloat(window.getComputedStyle(el).borderRadius || "0");
  const radius = Number.isFinite(computedRadius) && computedRadius > 0
    ? clampVal(Math.round(computedRadius + (basePad > 0 ? 2 : 0)), 4, 16)
    : isLargeRegion ? 6 : 10;

  return {
    top: Math.round(finalTop),
    left: Math.round(finalLeft),
    width: Math.max(0, Math.round(finalRight - finalLeft)),
    height: Math.max(0, Math.round(finalBottom - finalTop)),
    radius,
  };
}

function rectOverlapArea(
  a: { top: number; left: number; width: number; height: number },
  b: { top: number; left: number; width: number; height: number },
) {
  const xOverlap = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const yOverlap = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return xOverlap * yOverlap;
}

function computeCardPosition(rect: Rect | null, cardW: number, cardH: number, preferred?: TourPlacement): CardPos {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const margin = 12;
  const gap = 14;

  if (!rect) {
    return {
      top: Math.max(24, Math.round((vh - cardH) / 2)),
      left: Math.max(margin, Math.round((vw - cardW) / 2)),
    };
  }

  // Mobile layout: dock at top if highlighted target is in bottom half, otherwise bottom
  if (vw <= 600) {
    const targetMidY = rect.top + rect.height / 2;
    const top = targetMidY > vh * 0.5
      ? margin
      : Math.max(margin, vh - cardH - margin);
    return { top: Math.round(top), left: margin };
  }

  const maxLeft = Math.max(margin, vw - cardW - margin);
  const maxTop = Math.max(margin, vh - cardH - margin);

  const candidates: Record<TourPlacement, CardPos> = {
    bottom: {
      top: clampVal(rect.top + rect.height + gap, margin, maxTop),
      left: clampVal(rect.left + (rect.width - cardW) / 2, margin, maxLeft),
    },
    top: {
      top: clampVal(rect.top - cardH - gap, margin, maxTop),
      left: clampVal(rect.left + (rect.width - cardW) / 2, margin, maxLeft),
    },
    right: {
      top: clampVal(rect.top, margin, maxTop),
      left: clampVal(rect.left + rect.width + gap, margin, maxLeft),
    },
    left: {
      top: clampVal(rect.top, margin, maxTop),
      left: clampVal(rect.left - cardW - gap, margin, maxLeft),
    },
  };

  let order: TourPlacement[];
  if (preferred) {
    const rest = (["bottom", "right", "left", "top"] as const).filter((p) => p !== preferred);
    order = [preferred, ...rest];
  } else if (rect.top < 72 && rect.height < 96) {
    // Top bar & toolbar controls: always prefer below so navbar is never covered
    order = ["bottom", "left", "right", "top"];
  } else if (rect.left < 110 && rect.width < 320) {
    // Left sidebar / rail: place to the right
    order = ["right", "bottom", "top", "left"];
  } else if (rect.left + rect.width > vw * 0.58 && rect.left >= cardW + gap + margin) {
    // Right panel / right-edge controls: place to the left
    order = ["left", "bottom", "top", "right"];
  } else if (rect.top > vh * 0.45 && rect.top >= cardH + gap + margin) {
    // Lower half / bottom timeline pane: place above
    order = ["top", "right", "left", "bottom"];
  } else {
    order = ["bottom", "right", "left", "top"];
  }

  let bestPos: CardPos | null = null;
  let bestOverlap = Number.POSITIVE_INFINITY;

  for (const side of order) {
    const pos = candidates[side];
    const fitsSide =
      (side === "bottom" && rect.top + rect.height + gap + cardH + margin <= vh) ||
      (side === "top" && rect.top - gap - cardH >= margin) ||
      (side === "right" && rect.left + rect.width + gap + cardW + margin <= vw) ||
      (side === "left" && rect.left - gap - cardW >= margin);

    const overlap = rectOverlapArea({ top: pos.top, left: pos.left, width: cardW, height: cardH }, rect);
    if (fitsSide && overlap === 0) {
      return { top: Math.round(pos.top), left: Math.round(pos.left) };
    }
    if (overlap < bestOverlap) {
      bestOverlap = overlap;
      bestPos = pos;
    }
  }

  // Fallback for huge center stages: pick the viewport corner with least overlap
  const corners: CardPos[] = [
    { top: Math.max(margin, vh - cardH - 20), left: Math.max(margin, vw - cardW - 20) },
    { top: Math.max(margin, vh - cardH - 20), left: 20 },
    { top: 68, left: Math.max(margin, vw - cardW - 20) },
    { top: 68, left: 20 },
  ];
  for (const corner of corners) {
    const overlap = rectOverlapArea({ top: corner.top, left: corner.left, width: cardW, height: cardH }, rect);
    if (overlap < bestOverlap) {
      bestOverlap = overlap;
      bestPos = corner;
    }
  }

  const chosen = bestPos ?? corners[0];
  return { top: Math.round(chosen.top), left: Math.round(chosen.left) };
}

function isPageLoading(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector("main [role='status'][aria-busy='true']")
    || document.querySelector("[data-loading-variant]"),
  );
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
  const maskId = useId();
  const [open, setOpen] = useState(false);
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState<CardPos | null>(null);
  const [stepping, setStepping] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const lastReplayRef = useRef(replaySignal);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const lastRectRef = useRef<Rect | null>(null);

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

  const openWithSteps = useCallback((available: TourStep[]) => {
    if (!available.length) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lastRectRef.current = null;
    setSteps(available);
    setIndex(0);
    setCardPos(null);
    setOpen(true);
  }, []);

  const launch = useCallback(() => {
    if (blocked || typeof document === "undefined") return;
    if (document.querySelector("dialog[open]")) return;
    const available = tourSteps[tourId].filter((step) => Boolean(findVisibleElement(step.selector)));
    if (!available.length) return;
    openWithSteps(available);
  }, [blocked, openWithSteps, tourId]);

  useEffect(() => {
    if (!autoStart || blocked) return;
    let cancelled = false;
    let attempts = 0;
    let timer = 0;
    const allSteps = tourSteps[tourId];
    const minRequired = allSteps.length >= 3 ? 2 : 1;

    const tryLaunch = () => {
      if (cancelled) return;
      if (!document.querySelector("dialog[open]") && !isPageLoading()) {
        const available = allSteps.filter((step) => Boolean(findVisibleElement(step.selector)));
        const firstReady = available.length > 0 && available[0].id === allSteps[0]?.id;
        // Wait briefly for primary content if only chrome elements mounted so far
        if (available.length >= minRequired && (firstReady || attempts >= 4)) {
          openWithSteps(available);
          return;
        }
      }
      attempts += 1;
      if (attempts < 24) {
        timer = window.setTimeout(tryLaunch, 400);
      }
    };
    timer = window.setTimeout(tryLaunch, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [autoStart, blocked, openWithSteps, tourId]);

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
    const el = findVisibleElement(activeStep.selector);
    const nextRect = el ? computeClippedRect(el) : null;
    const cardW = cardRef.current?.offsetWidth || 364;
    const cardH = cardRef.current?.offsetHeight || 220;
    const nextCardPos = computeCardPosition(nextRect, cardW, cardH, activeStep.placement);

    const prev = lastRectRef.current;
    const rectChanged =
      (prev === null) !== (nextRect === null) ||
      (prev !== null && nextRect !== null && (
        Math.abs(prev.top - nextRect.top) >= 1 ||
        Math.abs(prev.left - nextRect.left) >= 1 ||
        Math.abs(prev.width - nextRect.width) >= 1 ||
        Math.abs(prev.height - nextRect.height) >= 1 ||
        prev.radius !== nextRect.radius
      ));

    if (rectChanged) {
      lastRectRef.current = nextRect;
      setRect(nextRect);
    }

    setCardPos((prevPos) => {
      if (prevPos && Math.abs(prevPos.top - nextCardPos.top) < 1 && Math.abs(prevPos.left - nextCardPos.left) < 1) {
        return prevPos;
      }
      return nextCardPos;
    });
  }, [open, activeStep]);

  useLayoutEffect(() => {
    if (!open || !activeStep) return;
    const el = findVisibleElement(activeStep.selector);
    if (el) scrollTargetIntoView(el);
    lastRectRef.current = null;
    updateRect();
  }, [open, activeStep, updateRect]);

  const goToStep = useCallback((next: number | ((prev: number) => number)) => {
    setStepping(true);
    setIndex(next);
  }, []);

  useEffect(() => {
    if (!stepping) return;
    const stepTimer = window.setTimeout(() => setStepping(false), 210);
    return () => window.clearTimeout(stepTimer);
  }, [stepping, index]);

  useEffect(() => {
    if (!open || !activeStep) return;
    const el = findVisibleElement(activeStep.selector);

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateRect) : null;
    if (ro && el) {
      ro.observe(el);
      if (el.parentElement) ro.observe(el.parentElement);
    }
    if (ro && cardRef.current) ro.observe(cardRef.current);
    if (ro) ro.observe(document.documentElement);

    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);
    document.addEventListener("transitionend", updateRect, true);
    window.visualViewport?.addEventListener("resize", updateRect);
    window.visualViewport?.addEventListener("scroll", updateRect);

    // Lightweight rAF rect-diff check handles layout shifts (images, fonts, sidebar transitions) without flicker
    let rafId = 0;
    const tick = () => {
      updateRect();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
      document.removeEventListener("transitionend", updateRect, true);
      window.visualViewport?.removeEventListener("resize", updateRect);
      window.visualViewport?.removeEventListener("scroll", updateRect);
    };
  }, [open, activeStep, updateRect]);

  const closeTour = useCallback(
    (action: "completed" | "skipped") => {
      setOpen(false);
      setCardPos(null);
      lastRectRef.current = null;
      const restore = previousFocusRef.current;
      previousFocusRef.current = null;
      if (restore && restore.isConnected) {
        window.requestAnimationFrame(() => restore.focus());
      }
      onFinished?.(action);
      void persistStatus(action);
    },
    [onFinished, persistStatus],
  );

  // Move keyboard focus into tour dialog on open
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      cardRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // Capture-phase keyboard isolation & focus trap so background shortcuts (Sequencer, Ctrl+K) never fire
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeTour("skipped");
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (index < steps.length - 1) goToStep((i) => i + 1);
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (index > 0) goToStep((i) => i - 1);
        return;
      }
      if (event.key === "Tab" && cardRef.current) {
        const focusables = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), [href], [tabindex]:not([tabindex='-1'])"),
        );
        if (!focusables.length) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !cardRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !cardRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      // Block global shortcuts (Sequencer Delete/Space, Command Palette Ctrl+K) while tour is active
      if (event.key !== "Enter" && event.key !== " ") {
        event.stopPropagation();
      } else if (!(event.target instanceof HTMLElement && cardRef.current?.contains(event.target))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, index, steps.length, closeTour, goToStep]);

  if (!open || !activeStep || typeof document === "undefined") return null;

  const isFirst = index === 0;
  const isLast = index === steps.length - 1;
  const tourTitle = isId ? tourTitles[tourId].id : tourTitles[tourId].en;

  return createPortal(
    <div
      className={css.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="kisalora-tour-title"
      data-guided-tour={tourId}
    >
      {rect ? (
        <>
          <svg className={css.maskSvg} aria-hidden="true">
            <defs>
              <mask id={maskId}>
                <rect width="100%" height="100%" fill="white" />
                <rect
                  x={rect.left}
                  y={rect.top}
                  width={rect.width}
                  height={rect.height}
                  rx={rect.radius}
                  ry={rect.radius}
                  fill="black"
                />
              </mask>
            </defs>
            <rect width="100%" height="100%" fill="rgba(5, 11, 9, 0.74)" mask={`url(#${maskId})`} />
          </svg>
          <div
            className={css.highlight}
            data-stepping={stepping || undefined}
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              borderRadius: rect.radius,
            }}
            aria-hidden="true"
          />
        </>
      ) : (
        <div className={css.backdrop} aria-hidden="true" />
      )}
      <div
        ref={cardRef}
        tabIndex={-1}
        className={css.card}
        data-stepping={stepping || undefined}
        style={
          cardPos
            ? { top: cardPos.top, left: cardPos.left }
            : { top: 0, left: 0, visibility: "hidden" }
        }
      >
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
          <div className={css.dots} role="group" aria-label={tourTitle}>
            {steps.map((step, i) => (
              <button
                key={step.id}
                type="button"
                aria-current={i === index ? "step" : undefined}
                aria-label={isId ? `Langkah ${i + 1}: ${step.titleId}` : `Step ${i + 1}: ${step.titleEn}`}
                className={i === index ? css.dotActive : css.dot}
                onClick={() => goToStep(i)}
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
              onClick={() => goToStep((i) => Math.max(0, i - 1))}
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
                onClick={() => goToStep((i) => Math.min(steps.length - 1, i + 1))}
              >
                {isId ? "Lanjut" : "Next"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
