"use client";

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import styles from "./studio-tooltip.module.css";

export type TooltipSide = "top" | "bottom" | "left" | "right";

type TriggerChildProps = {
  disabled?: boolean;
  "aria-describedby"?: string;
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
};

export type TooltipProps = {
  content: ReactNode;
  shortcut?: string;
  description?: ReactNode;
  side?: TooltipSide;
  delayMs?: number;
  disabled?: boolean;
  wrapDisabled?: boolean;
  tooltipProps?: Record<string, string>;
  children: ReactElement<TriggerChildProps>;
};

type TooltipPhase =
  | { kind: "closed" }
  | { kind: "opening"; target: HTMLElement; immediate: boolean }
  | { kind: "open"; target: HTMLElement }
  | { kind: "closing"; target: HTMLElement };

let lastClosedAt = 0;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function resolvePortalHost(target: HTMLElement): HTMLElement {
  const dialogHost = target.closest("dialog");
  return dialogHost instanceof HTMLElement ? dialogHost : document.body;
}

function computePosition(
  triggerRect: DOMRect,
  tipRect: DOMRect,
  preferred: TooltipSide,
): { top: number; left: number; actualSide: TooltipSide } {
  const gap = 8;
  const pad = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const fits = (side: TooltipSide): boolean => {
    switch (side) {
      case "top":
        return triggerRect.top - gap - tipRect.height >= pad;
      case "bottom":
        return triggerRect.bottom + gap + tipRect.height <= vh - pad;
      case "left":
        return triggerRect.left - gap - tipRect.width >= pad;
      case "right":
        return triggerRect.right + gap + tipRect.width <= vw - pad;
    }
  };

  const opposite: Record<TooltipSide, TooltipSide> = {
    top: "bottom",
    bottom: "top",
    left: "right",
    right: "left",
  };

  let actualSide: TooltipSide = preferred;
  if (!fits(preferred)) {
    const alt = opposite[preferred];
    if (fits(alt)) {
      actualSide = alt;
    } else {
      const order: TooltipSide[] = ["top", "bottom", "right", "left"];
      actualSide = order.find((candidate) => fits(candidate)) ?? preferred;
    }
  }

  let top = 0;
  let left = 0;

  if (actualSide === "top") {
    top = triggerRect.top - gap - tipRect.height;
    left = triggerRect.left + (triggerRect.width - tipRect.width) / 2;
  } else if (actualSide === "bottom") {
    top = triggerRect.bottom + gap;
    left = triggerRect.left + (triggerRect.width - tipRect.width) / 2;
  } else if (actualSide === "left") {
    top = triggerRect.top + (triggerRect.height - tipRect.height) / 2;
    left = triggerRect.left - gap - tipRect.width;
  } else {
    top = triggerRect.top + (triggerRect.height - tipRect.height) / 2;
    left = triggerRect.right + gap;
  }

  return {
    top: clamp(top, pad, vh - tipRect.height - pad),
    left: clamp(left, pad, vw - tipRect.width - pad),
    actualSide,
  };
}

export function Tooltip({
  content,
  shortcut,
  description,
  side = "top",
  delayMs = 220,
  disabled = false,
  wrapDisabled = false,
  tooltipProps,
  children,
}: TooltipProps) {
  const tooltipId = useId();
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<TooltipPhase>({ kind: "closed" });
  const [coords, setCoords] = useState<{ top: number; left: number; actualSide: TooltipSide } | null>(null);

  const hasContent = Boolean(content) && !disabled;

  const hideNow = useCallback(() => {
    setCoords(null);
    setPhase((prev) => {
      if (prev.kind === "open" || prev.kind === "closing") lastClosedAt = Date.now();
      return { kind: "closed" };
    });
  }, []);

  const requestOpen = useCallback((target: HTMLElement, immediate = false) => {
    if (!hasContent) return;
    const warm = Date.now() - lastClosedAt < 350;
    if (immediate || warm || delayMs <= 0) {
      setPhase({ kind: "open", target });
      return;
    }
    setPhase({ kind: "opening", target, immediate: false });
  }, [delayMs, hasContent]);

  const requestClose = useCallback(() => {
    setPhase((prev) => {
      if (prev.kind === "open") return { kind: "closing", target: prev.target };
      if (prev.kind === "opening") return { kind: "closed" };
      return prev;
    });
  }, []);

  const keepOpen = useCallback(() => {
    setPhase((prev) => (prev.kind === "closing" ? { kind: "open", target: prev.target } : prev));
  }, []);

  useEffect(() => {
    if (!hasContent) return;
    if (phase.kind === "opening") {
      const timer = window.setTimeout(() => {
        setPhase((prev) => (prev.kind === "opening" ? { kind: "open", target: prev.target } : prev));
      }, delayMs);
      return () => window.clearTimeout(timer);
    }
    if (phase.kind === "closing") {
      const timer = window.setTimeout(() => {
        lastClosedAt = Date.now();
        setCoords(null);
        setPhase((prev) => (prev.kind === "closing" ? { kind: "closed" } : prev));
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [delayMs, hasContent, phase]);

  const activeTarget = hasContent && (phase.kind === "open" || phase.kind === "closing") ? phase.target : null;
  const isOpen = activeTarget !== null;

  const updateCoords = useCallback(() => {
    const tip = tipRef.current;
    if (!activeTarget || !tip || !activeTarget.isConnected) {
      setCoords(null);
      setPhase({ kind: "closed" });
      return;
    }
    const rect = activeTarget.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setCoords(null);
      setPhase({ kind: "closed" });
      return;
    }
    const tipRect = tip.getBoundingClientRect();
    setCoords(computePosition(rect, tipRect, side));
  }, [activeTarget, side]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(updateCoords);
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, content, shortcut, description, updateCoords]);

  useEffect(() => {
    if (!isOpen) return;
    const onScrollOrResize = () => updateCoords();
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") hideNow();
    };
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [isOpen, updateCoords, hideNow]);

  if (!isValidElement(children) || !hasContent) {
    return children;
  }

  const childProps = children.props;
  const childDisabled = Boolean(childProps.disabled);
  const existingDescribedBy = childProps["aria-describedby"];
  const describedBy = isOpen
    ? [existingDescribedBy, tooltipId].filter(Boolean).join(" ")
    : existingDescribedBy;

  const portal = activeTarget
    ? createPortal(
      <div
        ref={tipRef}
        id={tooltipId}
        role="tooltip"
        className={styles.tooltip}
        data-side={coords?.actualSide ?? side}
        style={
          coords
            ? { top: `${Math.round(coords.top)}px`, left: `${Math.round(coords.left)}px`, visibility: "visible" }
            : { top: "-9999px", left: "-9999px", visibility: "hidden" }
        }
        onPointerEnter={keepOpen}
        onPointerLeave={requestClose}
        {...tooltipProps}
      >
        <div className={styles.row}>
          <span className={styles.label}>{content}</span>
          {shortcut ? <span className={styles.shortcut}>{shortcut}</span> : null}
        </div>
        {description ? <p className={styles.description}>{description}</p> : null}
      </div>,
      resolvePortalHost(activeTarget),
    )
    : null;

  if (childDisabled && wrapDisabled) {
    return (
      <>
        <span
          className={styles.disabledWrap}
          tabIndex={0}
          aria-describedby={describedBy}
          onPointerEnter={(event) => {
            if (event.pointerType === "touch") return;
            requestOpen(event.currentTarget, false);
          }}
          onPointerLeave={requestClose}
          onFocus={(event) => requestOpen(event.currentTarget, true)}
          onBlur={hideNow}
          onKeyDown={(event) => {
            if (event.key === "Escape") hideNow();
          }}
        >
          {children}
        </span>
        {portal}
      </>
    );
  }

  const trigger = cloneElement(children, {
    "aria-describedby": describedBy,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      childProps.onPointerEnter?.(event);
      if (event.pointerType === "touch") return;
      requestOpen(event.currentTarget, false);
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      childProps.onPointerLeave?.(event);
      requestClose();
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      childProps.onPointerDown?.(event);
      hideNow();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(event);
      if (event.currentTarget.matches(":focus-visible")) {
        requestOpen(event.currentTarget, true);
      }
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(event);
      hideNow();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      childProps.onKeyDown?.(event);
      if (event.key === "Escape") hideNow();
    },
  });

  return (
    <>
      {trigger}
      {portal}
    </>
  );
}
