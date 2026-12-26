import { useCallback, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { clamp } from "@/modules/timeline/editing";
import { Modal } from "./controls";
import styles from "./editor.module.css";

type Panel = "media" | "inspector" | "history" | "timeline";
type StoredEditorLayout = {
  shown: { media: boolean; inspector: boolean; history: boolean; timeline: boolean };
  sizes: { media: number; inspector: number; historySplit: number; timeline: number };
};

const STORAGE_KEY = "kisalora:panels:editor";
const query = "(max-width: 850px)";
const narrow = () => window.matchMedia(query).matches;
function subscribeMedia(callback: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

const defaults: StoredEditorLayout = {
  shown: { media: true, inspector: true, history: true, timeline: true },
  sizes: { media: 22, inspector: 24, historySplit: 58, timeline: 43 },
};

const layoutListeners = new Set<() => void>();
let layoutCache: { raw: string | null; value: StoredEditorLayout } = { raw: null, value: defaults };

function subscribeLayout(callback: () => void) {
  layoutListeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    layoutListeners.delete(callback);
    window.removeEventListener("storage", onStorage);
  };
}

function readEditorLayout(): StoredEditorLayout {
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (layoutCache.raw === raw) return layoutCache.value;
    if (!raw) {
      layoutCache = { raw: null, value: defaults };
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<StoredEditorLayout>;
    const value: StoredEditorLayout = {
      shown: {
        media: parsed.shown?.media ?? defaults.shown.media,
        inspector: parsed.shown?.inspector ?? defaults.shown.inspector,
        history: parsed.shown?.history ?? defaults.shown.history,
        timeline: parsed.shown?.timeline ?? defaults.shown.timeline,
      },
      sizes: {
        media: typeof parsed.sizes?.media === "number" ? clamp(parsed.sizes.media, 14, 45) : defaults.sizes.media,
        inspector: typeof parsed.sizes?.inspector === "number" ? clamp(parsed.sizes.inspector, 16, 45) : defaults.sizes.inspector,
        historySplit: typeof parsed.sizes?.historySplit === "number" ? clamp(parsed.sizes.historySplit, 20, 80) : defaults.sizes.historySplit,
        timeline: typeof parsed.sizes?.timeline === "number" ? clamp(parsed.sizes.timeline, 18, 72) : defaults.sizes.timeline,
      },
    };
    layoutCache = { raw, value };
    return value;
  } catch {
    return defaults;
  }
}

function writeEditorLayout(next: StoredEditorLayout) {
  try {
    const raw = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, raw);
    layoutCache = { raw, value: next };
  } catch {
    // Ignore storage errors
  }
  layoutListeners.forEach((fn) => fn());
}

export function useLayout(initialDrawer: Panel | null = null) {
  const compact = useSyncExternalStore(subscribeMedia, narrow, () => false);
  const stored = useSyncExternalStore(subscribeLayout, readEditorLayout, () => defaults);
  const [drawer, setDrawer] = useState<Panel | null>(initialDrawer);

  const setSizes = useCallback((updater: (old: StoredEditorLayout["sizes"]) => StoredEditorLayout["sizes"]) => {
    const current = readEditorLayout();
    writeEditorLayout({ ...current, sizes: updater(current.sizes) });
  }, []);

  const open = useCallback((panel: Panel, toggle = false) => {
    if (compact && panel !== "timeline") {
      setDrawer((prev) => (prev === panel && toggle ? null : panel));
      return;
    }
    const current = readEditorLayout();
    writeEditorLayout({
      ...current,
      shown: { ...current.shown, [panel]: !toggle || !current.shown[panel] },
    });
  }, [compact]);

  const hide = useCallback((panel: Panel) => {
    const current = readEditorLayout();
    writeEditorLayout({
      ...current,
      shown: { ...current.shown, [panel]: false },
    });
  }, []);

  const reset = useCallback(() => {
    writeEditorLayout(defaults);
    setDrawer(null);
  }, []);

  return {
    compact,
    drawer,
    setDrawer,
    open,
    hide,
    sizes: stored.sizes,
    setSizes,
    reset,
    media: compact ? drawer === "media" : stored.shown.media,
    inspector: compact ? drawer === "inspector" : stored.shown.inspector,
    history: compact ? drawer === "history" : stored.shown.history,
    timeline: stored.shown.timeline,
  };
}

type Layout = ReturnType<typeof useLayout>;

function Divider({ panel, layout }: { panel: "media" | "inspector" | "timeline"; layout: Layout }) {
  const t = useTranslations("editor");
  const vertical = panel !== "timeline";
  const value = layout.sizes[panel];
  const min = panel === "media" ? 14 : panel === "inspector" ? 16 : 18;
  const max = vertical ? 45 : 72;

  function update(input: number) {
    layout.setSizes((old) => ({ ...old, [panel]: clamp(input, min, max) }));
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    update(panel === "media" ? x : vertical ? 100 - x : 100 - y);
  }

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={t("resize", { panel: t(panel) })}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      className={styles.divider}
      data-panel={panel}
      onDoubleClick={() => update(defaults.sizes[panel])}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={drag}
      onKeyDown={(event) => {
        const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
        if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        update(value + step * (panel === "media" ? 2 : -2));
      }}
    />
  );
}

export function Workspace({ layout, library, preview, inspector, history, timeline }: {
  layout: Layout;
  library: ReactNode;
  preview: ReactNode;
  inspector: ReactNode;
  history: ReactNode;
  timeline: ReactNode;
}) {
  const t = useTranslations("editor");
  const pt = useTranslations("production");
  const rightStackRef = useRef<HTMLDivElement>(null);
  const showLeft = !layout.compact && layout.media;
  const showInspector = !layout.compact && layout.inspector;
  const showHistory = !layout.compact && layout.history;
  const showRightColumn = showInspector || showHistory;
  const showTimeline = layout.timeline;
  const historySplit = clamp(layout.sizes.historySplit, 20, 80);

  function updateHistorySplit(next: number) {
    layout.setSizes((old) => ({ ...old, historySplit: clamp(Math.round(next), 20, 80) }));
  }

  function dragHistorySplit(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = rightStackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const pct = ((event.clientY - rect.top) / rect.height) * 100;
    updateHistorySplit(pct);
  }

  const sizes = {
    "--left": showLeft ? `max(200px, ${layout.sizes.media}%)` : "34px",
    "--right": showRightColumn ? `max(230px, ${layout.sizes.inspector}%)` : "34px",
    "--tracks": showTimeline ? `${layout.sizes.timeline}%` : "34px",
  } as CSSProperties;

  const closedRightItems = [
    ...(!showInspector ? [{ id: "inspector" as const, icon: "sliders" as const, title: t("inspector") }] : []),
    ...(!showHistory ? [{ id: "history" as const, icon: "history" as const, title: pt("historyPanel") }] : []),
  ];

  return (
    <div className={styles.workspace} data-timeline-hidden={!showTimeline || undefined} style={sizes}>
      <div className={styles.upper}>
        {!layout.compact && (
          showLeft ? (
            <>
              <aside className={styles.left} aria-label={t("media")} data-tour="sequencer-media">
                <div className={styles.panelBar}>
                  <span className={styles.panelBarTitle}>
                    <Icon name="folder" size={13} />
                    <span>{t("media")}</span>
                  </span>
                  <Tooltip content={t("minimizePanel", { panel: t("media") })}>
                    <button
                      type="button"
                      className={styles.panelMinBtn}
                      aria-label={t("minimizePanel", { panel: t("media") })}
                      onClick={() => layout.hide("media")}
                    >
                      <Icon name="chevronLeft" size={14} />
                    </button>
                  </Tooltip>
                </div>
                <div className={styles.panelBody}>{library}</div>
              </aside>
              <Divider panel="media" layout={layout} />
            </>
          ) : (
            <Tooltip content={t("expandPanel", { panel: t("media") })} side="right">
              <button
                type="button"
                className={styles.dockRail}
                data-side="left"
                aria-label={t("expandPanel", { panel: t("media") })}
                onClick={() => layout.open("media")}
              >
                <Icon name="chevronRight" size={14} />
                <Icon name="folder" size={13} />
                <span className={styles.dockLabel}>{t("media")}</span>
              </button>
            </Tooltip>
          )
        )}

        {preview}

        {!layout.compact && showRightColumn && (
          <>
            <Divider panel="inspector" layout={layout} />
            <div ref={rightStackRef} className={styles.right} data-tour="sequencer-right">
              {showInspector && (
                <aside
                  className={styles.rightSection}
                  style={{ flex: showHistory ? `${historySplit} 1 0` : "1 1 0" }}
                  aria-label={t("inspector")}
                >
                  <div className={styles.panelBar}>
                    <span className={styles.panelBarTitle}>
                      <Icon name="sliders" size={13} />
                      <span>{t("inspector")}</span>
                    </span>
                    <Tooltip content={t("minimizePanel", { panel: t("inspector") })}>
                      <button
                        type="button"
                        className={styles.panelMinBtn}
                        aria-label={t("minimizePanel", { panel: t("inspector") })}
                        onClick={() => layout.hide("inspector")}
                      >
                        <Icon name="chevronRight" size={14} />
                      </button>
                    </Tooltip>
                  </div>
                  <div className={styles.panelBody}>{inspector}</div>
                </aside>
              )}

              {showInspector && showHistory && (
                <div
                  role="separator"
                  tabIndex={0}
                  aria-orientation="horizontal"
                  aria-label={pt("resizePanelHeight", { panel: t("inspector") })}
                  aria-valuemin={20}
                  aria-valuemax={80}
                  aria-valuenow={Math.round(historySplit)}
                  className={styles.hDivider}
                  onDoubleClick={() => updateHistorySplit(defaults.sizes.historySplit)}
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerMove={dragHistorySplit}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      updateHistorySplit(historySplit - 5);
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      updateHistorySplit(historySplit + 5);
                    }
                  }}
                />
              )}

              {showHistory && (
                <aside
                  className={styles.rightSection}
                  style={{ flex: showInspector ? `${100 - historySplit} 1 0` : "1 1 0" }}
                  aria-label={pt("historyPanel")}
                >
                  <div className={styles.panelBar}>
                    <span className={styles.panelBarTitle}>
                      <Icon name="history" size={13} />
                      <span>{pt("historyPanel")}</span>
                    </span>
                    <Tooltip content={t("minimizePanel", { panel: pt("historyPanel") })}>
                      <button
                        type="button"
                        className={styles.panelMinBtn}
                        aria-label={t("minimizePanel", { panel: pt("historyPanel") })}
                        onClick={() => layout.hide("history")}
                      >
                        <Icon name="chevronRight" size={14} />
                      </button>
                    </Tooltip>
                  </div>
                  <div className={styles.panelBody} style={{ padding: 10 }}>{history}</div>
                </aside>
              )}
            </div>
          </>
        )}

        {!layout.compact && closedRightItems.length > 0 && (
          closedRightItems.length === 1 ? (
            <Tooltip content={t("expandPanel", { panel: closedRightItems[0].title })} side="left">
              <button
                type="button"
                className={styles.dockRail}
                data-side="right"
                aria-label={t("expandPanel", { panel: closedRightItems[0].title })}
                onClick={() => layout.open(closedRightItems[0].id)}
              >
                <Icon name="chevronLeft" size={14} />
                <Icon name={closedRightItems[0].icon} size={13} />
                <span className={styles.dockLabel}>{closedRightItems[0].title}</span>
              </button>
            </Tooltip>
          ) : (
            <div className={styles.dockStack} data-side="right">
              {closedRightItems.map((item) => (
                <Tooltip key={item.id} content={t("expandPanel", { panel: item.title })} side="left">
                  <button
                    type="button"
                    className={styles.dockStackBtn}
                    aria-label={t("expandPanel", { panel: item.title })}
                    onClick={() => layout.open(item.id)}
                  >
                    <Icon name="chevronLeft" size={14} />
                    <Icon name={item.icon} size={13} />
                    <span className={styles.dockLabel}>{item.title}</span>
                  </button>
                </Tooltip>
              ))}
            </div>
          )
        )}
      </div>

      {showTimeline ? (
        <>
          <Divider panel="timeline" layout={layout} />
          <div className={styles.timelinePane} data-tour="sequencer-timeline">
            <div className={styles.panelBar}>
              <span className={styles.panelBarTitle}>
                <Icon name="timeline" size={13} />
                <span>{t("timeline")}</span>
              </span>
              <Tooltip content={t("minimizePanel", { panel: t("timeline") })}>
                <button
                  type="button"
                  className={styles.panelMinBtn}
                  aria-label={t("minimizePanel", { panel: t("timeline") })}
                  onClick={() => layout.hide("timeline")}
                >
                  <Icon name="chevronDown" size={14} />
                </button>
              </Tooltip>
            </div>
            <div className={styles.timelinePaneBody}>{timeline}</div>
          </div>
        </>
      ) : (
        <Tooltip content={t("expandPanel", { panel: t("timeline") })}>
          <button
            type="button"
            className={styles.timelineDockBar}
            aria-label={t("expandPanel", { panel: t("timeline") })}
            onClick={() => layout.open("timeline")}
          >
            <Icon name="chevronUp" size={14} />
            <Icon name="timeline" size={14} />
            <span>{t("timeline")}</span>
          </button>
        </Tooltip>
      )}

      {layout.compact && layout.drawer && (
        <Modal
          title={layout.drawer === "history" ? pt("historyPanel") : t(layout.drawer)}
          close={() => layout.setDrawer(null)}
        >
          <div className={styles.drawer}>
            {layout.drawer === "media" ? library : layout.drawer === "history" ? history : inspector}
          </div>
        </Modal>
      )}
    </div>
  );
}
