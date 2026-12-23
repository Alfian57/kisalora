import { useCallback, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { clamp } from "@/modules/timeline/editing";
import { Modal } from "./controls";
import styles from "./editor.module.css";

type Panel = "media" | "inspector" | "timeline";
type StoredEditorLayout = {
  shown: { media: boolean; inspector: boolean; timeline: boolean };
  sizes: { media: number; inspector: number; timeline: number };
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
  shown: { media: true, inspector: true, timeline: true },
  sizes: { media: 22, inspector: 24, timeline: 43 },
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
        timeline: parsed.shown?.timeline ?? defaults.shown.timeline,
      },
      sizes: {
        media: typeof parsed.sizes?.media === "number" ? clamp(parsed.sizes.media, 14, 45) : defaults.sizes.media,
        inspector: typeof parsed.sizes?.inspector === "number" ? clamp(parsed.sizes.inspector, 16, 45) : defaults.sizes.inspector,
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
    timeline: stored.shown.timeline,
  };
}

type Layout = ReturnType<typeof useLayout>;

function Divider({ panel, layout }: { panel: Panel; layout: Layout }) {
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

export function Workspace({ layout, library, preview, inspector, timeline }: {
  layout: Layout;
  library: ReactNode;
  preview: ReactNode;
  inspector: ReactNode;
  timeline: ReactNode;
}) {
  const t = useTranslations("editor");
  const showLeft = !layout.compact && layout.media;
  const showRight = !layout.compact && layout.inspector;
  const showTimeline = layout.timeline;

  const sizes = {
    "--left": showLeft ? `max(200px, ${layout.sizes.media}%)` : "34px",
    "--right": showRight ? `max(230px, ${layout.sizes.inspector}%)` : "34px",
    "--tracks": showTimeline ? `${layout.sizes.timeline}%` : "34px",
  } as CSSProperties;

  return (
    <div className={styles.workspace} data-timeline-hidden={!showTimeline || undefined} style={sizes}>
      <div className={styles.upper}>
        {!layout.compact && (
          showLeft ? (
            <>
              <aside className={styles.left} aria-label={t("media")}>
                <div className={styles.panelBar}>
                  <span className={styles.panelBarTitle}>
                    <Icon name="folder" size={13} />
                    <span>{t("media")}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.panelMinBtn}
                    title={t("minimizePanel", { panel: t("media") })}
                    aria-label={t("minimizePanel", { panel: t("media") })}
                    onClick={() => layout.hide("media")}
                  >
                    <Icon name="chevronLeft" size={14} />
                  </button>
                </div>
                <div className={styles.panelBody}>{library}</div>
              </aside>
              <Divider panel="media" layout={layout} />
            </>
          ) : (
            <button
              type="button"
              className={styles.dockRail}
              data-side="left"
              title={t("expandPanel", { panel: t("media") })}
              aria-label={t("expandPanel", { panel: t("media") })}
              onClick={() => layout.open("media")}
            >
              <Icon name="chevronRight" size={14} />
              <Icon name="folder" size={13} />
              <span className={styles.dockLabel}>{t("media")}</span>
            </button>
          )
        )}

        {preview}

        {!layout.compact && (
          showRight ? (
            <>
              <Divider panel="inspector" layout={layout} />
              <aside className={styles.right} aria-label={t("inspector")}>
                <div className={styles.panelBar}>
                  <span className={styles.panelBarTitle}>
                    <Icon name="sliders" size={13} />
                    <span>{t("inspector")}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.panelMinBtn}
                    title={t("minimizePanel", { panel: t("inspector") })}
                    aria-label={t("minimizePanel", { panel: t("inspector") })}
                    onClick={() => layout.hide("inspector")}
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </div>
                <div className={styles.panelBody}>{inspector}</div>
              </aside>
            </>
          ) : (
            <button
              type="button"
              className={styles.dockRail}
              data-side="right"
              title={t("expandPanel", { panel: t("inspector") })}
              aria-label={t("expandPanel", { panel: t("inspector") })}
              onClick={() => layout.open("inspector")}
            >
              <Icon name="chevronLeft" size={14} />
              <Icon name="sliders" size={13} />
              <span className={styles.dockLabel}>{t("inspector")}</span>
            </button>
          )
        )}
      </div>

      {showTimeline ? (
        <>
          <Divider panel="timeline" layout={layout} />
          <div className={styles.timelinePane}>
            <div className={styles.panelBar}>
              <span className={styles.panelBarTitle}>
                <Icon name="timeline" size={13} />
                <span>{t("timeline")}</span>
              </span>
              <button
                type="button"
                className={styles.panelMinBtn}
                title={t("minimizePanel", { panel: t("timeline") })}
                aria-label={t("minimizePanel", { panel: t("timeline") })}
                onClick={() => layout.hide("timeline")}
              >
                <Icon name="chevronDown" size={14} />
              </button>
            </div>
            <div className={styles.timelinePaneBody}>{timeline}</div>
          </div>
        </>
      ) : (
        <button
          type="button"
          className={styles.timelineDockBar}
          title={t("expandPanel", { panel: t("timeline") })}
          aria-label={t("expandPanel", { panel: t("timeline") })}
          onClick={() => layout.open("timeline")}
        >
          <Icon name="chevronUp" size={14} />
          <Icon name="timeline" size={14} />
          <span>{t("timeline")}</span>
        </button>
      )}

      {layout.compact && layout.drawer && (
        <Modal title={t(layout.drawer)} close={() => layout.setDrawer(null)}>
          <div className={styles.drawer}>{layout.drawer === "media" ? library : inspector}</div>
        </Modal>
      )}
    </div>
  );
}
