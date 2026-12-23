"use client";

import { useCallback, useRef, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import css from "./resizable-panels.module.css";

export type PanelSlotConfig = {
  title: string;
  icon?: IconName;
  content: ReactNode;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  padded?: boolean;
};

type StoredLayout = {
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
};

const listeners = new Map<string, Set<() => void>>();
const cache = new Map<string, { raw: string | null; value: StoredLayout }>();

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function subscribeKey(storageKey: string, callback: () => void) {
  let set = listeners.get(storageKey);
  if (!set) {
    set = new Set();
    listeners.set(storageKey, set);
  }
  set.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) callback();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set?.delete(callback);
    window.removeEventListener("storage", onStorage);
  };
}

function readLayout(storageKey: string, fallback: StoredLayout): StoredLayout {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    const hit = cache.get(storageKey);
    if (hit && hit.raw === raw) return hit.value;
    if (!raw) {
      cache.set(storageKey, { raw: null, value: fallback });
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<StoredLayout>;
    const value: StoredLayout = {
      leftWidth: typeof parsed.leftWidth === "number" ? parsed.leftWidth : fallback.leftWidth,
      rightWidth: typeof parsed.rightWidth === "number" ? parsed.rightWidth : fallback.rightWidth,
      leftCollapsed: typeof parsed.leftCollapsed === "boolean" ? parsed.leftCollapsed : fallback.leftCollapsed,
      rightCollapsed: typeof parsed.rightCollapsed === "boolean" ? parsed.rightCollapsed : fallback.rightCollapsed,
    };
    cache.set(storageKey, { raw, value });
    return value;
  } catch {
    return fallback;
  }
}

function writeLayout(storageKey: string, next: StoredLayout) {
  try {
    const raw = JSON.stringify(next);
    window.localStorage.setItem(storageKey, raw);
    cache.set(storageKey, { raw, value: next });
  } catch {
    // Ignore storage quota or private-browsing errors
  }
  listeners.get(storageKey)?.forEach((fn) => fn());
}

export function ResizableColumns({
  storageKey,
  left,
  center,
  right,
  className,
}: {
  storageKey: string;
  left?: PanelSlotConfig;
  center: ReactNode;
  right?: PanelSlotConfig;
  className?: string;
}) {
  const t = useTranslations("production");
  const fullKey = `kisalora:panels:${storageKey}`;
  const leftDef = left?.defaultWidth ?? 252;
  const leftMin = left?.minWidth ?? 180;
  const leftMax = left?.maxWidth ?? 460;
  const rightDef = right?.defaultWidth ?? 350;
  const rightMin = right?.minWidth ?? 240;
  const rightMax = right?.maxWidth ?? 560;

  const fallbackRef = useRef<StoredLayout>({
    leftWidth: leftDef,
    rightWidth: rightDef,
    leftCollapsed: false,
    rightCollapsed: false,
  });

  const state = useSyncExternalStore(
    useCallback((cb) => subscribeKey(fullKey, cb), [fullKey]),
    useCallback(() => readLayout(fullKey, fallbackRef.current), [fullKey]),
    () => fallbackRef.current,
  );

  const dragOrigin = useRef<{ side: "left" | "right"; startX: number; originWidth: number } | null>(null);

  const patch = useCallback((partial: Partial<StoredLayout>) => {
    const current = readLayout(fullKey, fallbackRef.current);
    writeLayout(fullKey, { ...current, ...partial });
  }, [fullKey]);

  const leftWidth = clamp(state.leftWidth, leftMin, leftMax);
  const rightWidth = clamp(state.rightWidth, rightMin, rightMax);

  function startResize(side: "left" | "right", event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOrigin.current = {
      side,
      startX: event.clientX,
      originWidth: side === "left" ? leftWidth : rightWidth,
    };
  }

  function onResizeMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragOrigin.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { side, startX, originWidth } = dragOrigin.current;
    const delta = event.clientX - startX;
    if (side === "left") {
      patch({ leftWidth: clamp(originWidth + delta, leftMin, leftMax) });
    } else {
      patch({ rightWidth: clamp(originWidth - delta, rightMin, rightMax) });
    }
  }

  function endResize() {
    dragOrigin.current = null;
  }

  return (
    <div className={className ? `${css.shell} ${className}` : css.shell}>
      {left && (
        state.leftCollapsed ? (
          <button
            type="button"
            className={css.dockRail}
            data-side="left"
            title={t("expandPanel", { panel: left.title })}
            aria-label={t("expandPanel", { panel: left.title })}
            onClick={() => patch({ leftCollapsed: false })}
          >
            <Icon name="chevronRight" size={15} />
            {left.icon && <Icon name={left.icon} size={14} />}
            <span className={css.dockLabel}>{left.title}</span>
          </button>
        ) : (
          <>
            <aside className={css.pane} data-side="left" style={{ width: leftWidth }} aria-label={left.title}>
              <div className={css.paneHeader}>
                <span className={css.paneTitle}>
                  {left.icon && <Icon name={left.icon} size={14} />}
                  <span>{left.title}</span>
                </span>
                <button
                  type="button"
                  className={css.minimizeBtn}
                  title={t("minimizePanel", { panel: left.title })}
                  aria-label={t("minimizePanel", { panel: left.title })}
                  onClick={() => patch({ leftCollapsed: true })}
                >
                  <Icon name="chevronLeft" size={15} />
                </button>
              </div>
              <div className={css.paneBody} data-padded={left.padded !== false || undefined}>
                {left.content}
              </div>
            </aside>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t("resizePanel", { panel: left.title })}
              aria-valuemin={leftMin}
              aria-valuemax={leftMax}
              aria-valuenow={leftWidth}
              className={css.divider}
              onDoubleClick={() => patch({ leftWidth: leftDef })}
              onPointerDown={(e) => startResize("left", e)}
              onPointerMove={onResizeMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  patch({ leftWidth: clamp(leftWidth - 20, leftMin, leftMax) });
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  patch({ leftWidth: clamp(leftWidth + 20, leftMin, leftMax) });
                }
              }}
            />
          </>
        )
      )}

      <div className={css.center}>{center}</div>

      {right && (
        state.rightCollapsed ? (
          <button
            type="button"
            className={css.dockRail}
            data-side="right"
            title={t("expandPanel", { panel: right.title })}
            aria-label={t("expandPanel", { panel: right.title })}
            onClick={() => patch({ rightCollapsed: false })}
          >
            <Icon name="chevronLeft" size={15} />
            {right.icon && <Icon name={right.icon} size={14} />}
            <span className={css.dockLabel}>{right.title}</span>
          </button>
        ) : (
          <>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t("resizePanel", { panel: right.title })}
              aria-valuemin={rightMin}
              aria-valuemax={rightMax}
              aria-valuenow={rightWidth}
              className={css.divider}
              onDoubleClick={() => patch({ rightWidth: rightDef })}
              onPointerDown={(e) => startResize("right", e)}
              onPointerMove={onResizeMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  patch({ rightWidth: clamp(rightWidth + 20, rightMin, rightMax) });
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  patch({ rightWidth: clamp(rightWidth - 20, rightMin, rightMax) });
                }
              }}
            />
            <aside className={css.pane} data-side="right" style={{ width: rightWidth }} aria-label={right.title}>
              <div className={css.paneHeader}>
                <span className={css.paneTitle}>
                  {right.icon && <Icon name={right.icon} size={14} />}
                  <span>{right.title}</span>
                </span>
                <button
                  type="button"
                  className={css.minimizeBtn}
                  title={t("minimizePanel", { panel: right.title })}
                  aria-label={t("minimizePanel", { panel: right.title })}
                  onClick={() => patch({ rightCollapsed: true })}
                >
                  <Icon name="chevronRight" size={15} />
                </button>
              </div>
              <div className={css.paneBody} data-padded={right.padded !== false || undefined}>
                {right.content}
              </div>
            </aside>
          </>
        )
      )}
    </div>
  );
}
