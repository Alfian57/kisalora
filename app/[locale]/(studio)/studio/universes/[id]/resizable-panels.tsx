"use client";

import { Fragment, useCallback, useRef, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import css from "./resizable-panels.module.css";

export type PanelSlotConfig = {
  id?: string;
  tourId?: string;
  title: string;
  icon?: IconName;
  content: ReactNode;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  defaultHeightRatio?: number;
  padded?: boolean;
};

type StoredLayout = {
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  rightCollapsedMap: Record<string, boolean>;
  rightSplitRatio: number;
};

const listeners = new Map<string, Set<() => void>>();
const cache = new Map<string, { raw: string | null; value: StoredLayout }>();

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampRatio(value: number, min = 0.2, max = 0.8) {
  return Math.max(min, Math.min(max, Math.round(value * 1000) / 1000));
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

function parseCollapsedMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "boolean") result[key] = val;
  }
  return result;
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
      rightCollapsedMap: parsed.rightCollapsedMap
        ? parseCollapsedMap(parsed.rightCollapsedMap)
        : fallback.rightCollapsedMap,
      rightSplitRatio: typeof parsed.rightSplitRatio === "number"
        ? clampRatio(parsed.rightSplitRatio)
        : fallback.rightSplitRatio,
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
  rightStackTourId,
  className,
}: {
  storageKey: string;
  left?: PanelSlotConfig;
  center: ReactNode;
  right?: PanelSlotConfig | PanelSlotConfig[];
  rightStackTourId?: string;
  className?: string;
}) {
  const t = useTranslations("production");
  const fullKey = `kisalora:panels:${storageKey}`;
  const rightPanels = !right ? [] : Array.isArray(right) ? right : [right];
  const primaryRight = rightPanels[0];

  const leftDef = left?.defaultWidth ?? 252;
  const leftMin = left?.minWidth ?? 180;
  const leftMax = left?.maxWidth ?? 460;
  const rightDef = primaryRight?.defaultWidth ?? 350;
  const rightMin = primaryRight?.minWidth ?? 240;
  const rightMax = primaryRight?.maxWidth ?? 560;
  const defaultSplitRatio = clampRatio(primaryRight?.defaultHeightRatio ?? 0.56);

  const fallbackRef = useRef<StoredLayout>({
    leftWidth: leftDef,
    rightWidth: rightDef,
    leftCollapsed: false,
    rightCollapsed: false,
    rightCollapsedMap: {},
    rightSplitRatio: defaultSplitRatio,
  });

  const state = useSyncExternalStore(
    useCallback((cb) => subscribeKey(fullKey, cb), [fullKey]),
    useCallback(() => readLayout(fullKey, fallbackRef.current), [fullKey]),
    () => fallbackRef.current,
  );

  const dragOrigin = useRef<{ side: "left" | "right"; startX: number; originWidth: number } | null>(null);
  const splitDragging = useRef(false);
  const rightStackRef = useRef<HTMLDivElement>(null);

  const patch = useCallback((partial: Partial<StoredLayout>) => {
    const current = readLayout(fullKey, fallbackRef.current);
    writeLayout(fullKey, { ...current, ...partial });
  }, [fullKey]);

  const leftWidth = clamp(state.leftWidth, leftMin, leftMax);
  const rightWidth = clamp(state.rightWidth, rightMin, rightMax);
  const splitRatio = clampRatio(state.rightSplitRatio);

  const isMultiRight = rightPanels.length > 1;
  const panelKey = (panel: PanelSlotConfig, index: number) => panel.id ?? String(index);
  const isRightCollapsed = (panel: PanelSlotConfig, index: number) =>
    isMultiRight ? Boolean(state.rightCollapsedMap[panelKey(panel, index)]) : state.rightCollapsed;

  function setRightCollapsed(panel: PanelSlotConfig, index: number, collapsed: boolean) {
    if (!isMultiRight) {
      patch({ rightCollapsed: collapsed });
      return;
    }
    const key = panelKey(panel, index);
    const current = readLayout(fullKey, fallbackRef.current);
    patch({
      rightCollapsedMap: { ...current.rightCollapsedMap, [key]: collapsed },
    });
  }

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

  function startSplitResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    splitDragging.current = true;
  }

  function onSplitResizeMove(event: PointerEvent<HTMLDivElement>) {
    if (!splitDragging.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const stack = rightStackRef.current;
    if (!stack) return;
    const rect = stack.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = (event.clientY - rect.top) / rect.height;
    patch({ rightSplitRatio: clampRatio(ratio) });
  }

  function endSplitResize() {
    splitDragging.current = false;
  }

  const openRight = rightPanels
    .map((panel, index) => ({ panel, index }))
    .filter(({ panel, index }) => !isRightCollapsed(panel, index));
  const closedRight = rightPanels
    .map((panel, index) => ({ panel, index }))
    .filter(({ panel, index }) => isRightCollapsed(panel, index));

  return (
    <div className={className ? `${css.shell} ${className}` : css.shell}>
      {left && (
        state.leftCollapsed ? (
          <Tooltip content={t("expandPanel", { panel: left.title })} side="right">
            <button
              type="button"
              className={css.dockRail}
              data-side="left"
              data-tour={left.tourId}
              aria-label={t("expandPanel", { panel: left.title })}
              onClick={() => patch({ leftCollapsed: false })}
            >
              <Icon name="chevronRight" size={15} />
              {left.icon && <Icon name={left.icon} size={14} />}
              <span className={css.dockLabel}>{left.title}</span>
            </button>
          </Tooltip>
        ) : (
          <>
            <aside className={css.pane} data-side="left" data-tour={left.tourId} style={{ width: leftWidth }} aria-label={left.title}>
              <div className={css.paneHeader}>
                <span className={css.paneTitle}>
                  {left.icon && <Icon name={left.icon} size={14} />}
                  <span>{left.title}</span>
                </span>
                <Tooltip content={t("minimizePanel", { panel: left.title })} side="bottom">
                  <button
                    type="button"
                    className={css.minimizeBtn}
                    aria-label={t("minimizePanel", { panel: left.title })}
                    onClick={() => patch({ leftCollapsed: true })}
                  >
                    <Icon name="chevronLeft" size={15} />
                  </button>
                </Tooltip>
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

      {openRight.length > 0 && (
        <>
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t("resizePanel", { panel: openRight[0].panel.title })}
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
          <div
            ref={rightStackRef}
            className={css.paneStack}
            data-side="right"
            data-tour={rightStackTourId}
            style={{ width: rightWidth }}
          >
            {openRight.map(({ panel, index }, openIdx) => {
              const flexGrow = openRight.length === 1
                ? 1
                : openIdx === 0
                  ? splitRatio
                  : Math.max(0.05, 1 - splitRatio);
              return (
                <Fragment key={panelKey(panel, index)}>
                  {openIdx > 0 && (
                    <div
                      role="separator"
                      tabIndex={0}
                      aria-orientation="horizontal"
                      aria-label={t("resizePanelHeight", { panel: openRight[0].panel.title })}
                      aria-valuemin={20}
                      aria-valuemax={80}
                      aria-valuenow={Math.round(splitRatio * 100)}
                      className={css.hDivider}
                      onDoubleClick={() => patch({ rightSplitRatio: defaultSplitRatio })}
                      onPointerDown={startSplitResize}
                      onPointerMove={onSplitResizeMove}
                      onPointerUp={endSplitResize}
                      onPointerCancel={endSplitResize}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          patch({ rightSplitRatio: clampRatio(splitRatio - 0.05) });
                        } else if (e.key === "ArrowDown") {
                          e.preventDefault();
                          patch({ rightSplitRatio: clampRatio(splitRatio + 0.05) });
                        }
                      }}
                    />
                  )}
                  <aside
                    className={css.paneSection}
                    data-tour={panel.tourId}
                    style={{ flex: `${flexGrow} 1 0` }}
                    aria-label={panel.title}
                  >
                    <div className={css.paneHeader}>
                      <span className={css.paneTitle}>
                        {panel.icon && <Icon name={panel.icon} size={14} />}
                        <span>{panel.title}</span>
                      </span>
                      <Tooltip content={t("minimizePanel", { panel: panel.title })} side="bottom">
                        <button
                          type="button"
                          className={css.minimizeBtn}
                          aria-label={t("minimizePanel", { panel: panel.title })}
                          onClick={() => setRightCollapsed(panel, index, true)}
                        >
                          <Icon name="chevronRight" size={15} />
                        </button>
                      </Tooltip>
                    </div>
                    <div className={css.paneBody} data-padded={panel.padded !== false || undefined}>
                      {panel.content}
                    </div>
                  </aside>
                </Fragment>
              );
            })}
          </div>
        </>
      )}

      {closedRight.length > 0 && (
        closedRight.length === 1 ? (
          <Tooltip content={t("expandPanel", { panel: closedRight[0].panel.title })} side="left">
            <button
              type="button"
              className={css.dockRail}
              data-side="right"
              data-tour={closedRight[0].panel.tourId ?? rightStackTourId}
              aria-label={t("expandPanel", { panel: closedRight[0].panel.title })}
              onClick={() => setRightCollapsed(closedRight[0].panel, closedRight[0].index, false)}
            >
              <Icon name="chevronLeft" size={15} />
              {closedRight[0].panel.icon && <Icon name={closedRight[0].panel.icon} size={14} />}
              <span className={css.dockLabel}>{closedRight[0].panel.title}</span>
            </button>
          </Tooltip>
        ) : (
          <div className={css.dockStack} data-side="right" data-tour={rightStackTourId}>
            {closedRight.map(({ panel, index }) => (
              <Tooltip key={panelKey(panel, index)} content={t("expandPanel", { panel: panel.title })} side="left">
                <button
                  type="button"
                  className={css.dockStackBtn}
                  data-tour={panel.tourId}
                  aria-label={t("expandPanel", { panel: panel.title })}
                  onClick={() => setRightCollapsed(panel, index, false)}
                >
                  <Icon name="chevronLeft" size={15} />
                  {panel.icon && <Icon name={panel.icon} size={14} />}
                  <span className={css.dockLabel}>{panel.title}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        )
      )}
    </div>
  );
}
