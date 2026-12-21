import { useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { clamp } from "@/modules/timeline/editing";
import { Modal } from "./controls";
import styles from "./editor.module.css";

type Panel = "media" | "inspector" | "timeline";
const query = "(max-width: 850px)";
const narrow = () => window.matchMedia(query).matches;
function subscribe(callback: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
const defaults = { media: 22, inspector: 24, timeline: 43 };

export function useLayout(initialDrawer: Panel | null = null) {
  const compact = useSyncExternalStore(subscribe, narrow, () => false);
  const [drawer, setDrawer] = useState<Panel | null>(initialDrawer);
  const [shown, setShown] = useState({ media: true, inspector: true });
  const [sizes, setSizes] = useState(defaults);
  function open(panel: "media" | "inspector", toggle = false) {
    if (compact) setDrawer(drawer === panel && toggle ? null : panel);
    else setShown({ ...shown, [panel]: !toggle || !shown[panel] });
  }
  function reset() {
    setShown({ media: true, inspector: true });
    setSizes(defaults);
    setDrawer(null);
  }
  return { compact, drawer, setDrawer, open, sizes, setSizes, reset,
    media: compact ? drawer === "media" : shown.media,
    inspector: compact ? drawer === "inspector" : shown.inspector };
}

type Layout = ReturnType<typeof useLayout>;
function Divider({ panel, layout }: { panel: Panel; layout: Layout }) {
  const t = useTranslations("editor");
  const vertical = panel !== "timeline";
  const value = layout.sizes[panel];
  const min = vertical ? 18 : 24;
  const max = vertical ? 32 : 66;
  function update(input: number) {
    layout.setSizes((old) => ({ ...old, [panel]: clamp(input, min, max) }));
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.parentElement!.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * 100;
    const y = (event.clientY - rect.top) / rect.height * 100;
    update(panel === "media" ? x : vertical ? 100 - x : 100 - y);
  }
  return (
    <div role="separator" tabIndex={0} aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={t("resize", { panel: t(panel) })} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)}
      className={styles.divider} data-panel={panel} onDoubleClick={() => update(defaults[panel])}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={drag}
      onKeyDown={(event) => {
        const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
        if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        update(value + step * (panel === "media" ? 2 : -2));
      }} />
  );
}

export function Workspace({ layout, library, preview, inspector, timeline }: {
  layout: Layout; library: ReactNode; preview: ReactNode; inspector: ReactNode; timeline: ReactNode;
}) {
  const t = useTranslations("editor");
  const left = !layout.compact && layout.media;
  const right = !layout.compact && layout.inspector;
  const sizes = { "--left": left ? `max(210px, ${layout.sizes.media}%)` : "0px",
    "--right": right ? `max(235px, ${layout.sizes.inspector}%)` : "0px",
    "--tracks": layout.sizes.timeline + "%" } as CSSProperties;
  return (
    <div className={styles.workspace} style={sizes}>
      <div className={styles.upper}>
        {left && <aside className={styles.left} aria-label={t("media")}>{library}</aside>}
        {left && <Divider panel="media" layout={layout} />}
        {preview}
        {right && <Divider panel="inspector" layout={layout} />}
        {right && <aside className={styles.right} aria-label={t("inspector")}>{inspector}</aside>}
      </div>
      <Divider panel="timeline" layout={layout} />
      {timeline}
      {layout.compact && layout.drawer &&
        <Modal title={t(layout.drawer)} close={() => layout.setDrawer(null)}>
          <div className={styles.drawer}>{layout.drawer === "media" ? library : inspector}</div>
        </Modal>}
    </div>
  );
}
