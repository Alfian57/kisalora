import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { defaultShapeStyle, shapeKinds, type ShapeKind, type ShapeStyle } from "@/modules/timeline/shapes";
import type { Clip } from "@/modules/timeline/composition";
import { NumberField } from "./controls";
import styles from "./editor.module.css";

const SHAPE_SWATCHES = ["#d6b56e", "#f1ede0", "#10251f", "#8baa91", "#2f7d6d", "#c75741", "#ffffff"] as const;

export function ShapesPanel({ canEdit, onAddShape }: {
  canEdit: boolean;
  onAddShape: (kind: ShapeKind) => void;
}) {
  const t = useTranslations("editor");
  return (
    <div className={styles.libraryScroll}>
      <p className={styles.panelHint}>{t("shapesHint")}</p>
      <div className={styles.fxGrid}>
        {shapeKinds.map((kind) => (
          <button
            key={kind}
            type="button"
            className={styles.fxCard}
            disabled={!canEdit}
            onClick={() => onAddShape(kind)}
          >
            <ShapeGlyph kind={kind} />
            <span>{t(`shape_${kind}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ShapeGlyph({ kind }: { kind: ShapeKind }) {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden="true">
      {kind === "arrow" && <path d="M4 12h14m0 0l-5-5m5 5l-5 5" strokeLinecap="round" strokeLinejoin="round" />}
      {kind === "callout" && <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 5v14" strokeWidth={2.5} /></>}
      {kind === "rect" && <rect x="4" y="6" width="16" height="12" rx="2" />}
      {kind === "circle" && <circle cx="12" cy="12" r="7.5" />}
      {kind === "line" && <path d="M4 12h16" strokeWidth={2.4} strokeLinecap="round" />}
      {kind === "star" && <polygon points="12,3 14.8,9 21,9.5 16.2,13.8 17.6,20 12,16.8 6.4,20 7.8,13.8 3,9.5 9.2,9" />}
      {kind === "heart" && <path d="M12 20s-7-4.5-7-9.5A4 4 0 0 1 12 7.5a4 4 0 0 1 7 3c0 5-7 9.5-7 9.5Z" />}
      {kind === "speechBubble" && <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-4 3.5V16a2 2 0 0 1-1-1.7Z" />}
      {kind === "progressBar" && <><rect x="3" y="9" width="18" height="6" rx="3" /><rect x="3" y="9" width="12" height="6" rx="3" fill="currentColor" /></>}
      {kind === "focusFrame" && <path d="M4 8V4h4M16 4h4v4M4 16v4h4M16 20h4v-4" strokeLinecap="round" />}
    </svg>
  );
}

export function ShapeInspector({ clip, patch }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
}) {
  const t = useTranslations("editor");
  const shape = clip.shape ?? defaultShapeStyle();
  const setShape = (values: Partial<ShapeStyle>, group?: string) =>
    patch(clip, { shape: { ...shape, ...values } }, group && `${clip.id}:shape:${group}`);

  return (
    <details open>
      <summary>{t("shapeStyle")}</summary>
      <label className={styles.row}>
        <FieldCaption>{t("shapeKind")}</FieldCaption>
        <select value={shape.kind} onChange={(e) => setShape({ kind: e.target.value as ShapeKind })}>
          {shapeKinds.map((kind) => <option key={kind} value={kind}>{t(`shape_${kind}`)}</option>)}
        </select>
      </label>
      <div className={styles.swatchRow}>
        <span>{t("shapeFill")}</span>
        <input type="color" aria-label={t("shapeFill")} value={shape.fill}
          onChange={(e) => setShape({ fill: e.target.value }, "fill")} />
        {SHAPE_SWATCHES.map((swatch) => (
          <button key={swatch} type="button" className={styles.swatch} aria-label={swatch}
            aria-pressed={shape.fill.toLowerCase() === swatch}
            style={{ backgroundColor: swatch }}
            onClick={() => setShape({ fill: swatch })} />
        ))}
      </div>
      <NumberField label={t("shapeFillOpacity")} min={0} max={100} step={1} slider suffix="%"
        value={shape.fillOpacity * 100}
        change={(v) => setShape({ fillOpacity: Number((v / 100).toFixed(2)) }, "fillOp")} />
      <div className={styles.swatchRow}>
        <span>{t("strokeColor")}</span>
        <input type="color" aria-label={t("strokeColor")} value={shape.stroke}
          onChange={(e) => setShape({ stroke: e.target.value }, "stroke")} />
      </div>
      <NumberField label={t("strokeWidth")} min={0} max={24} step={1} slider suffix="px"
        value={shape.strokeWidth} change={(v) => setShape({ strokeWidth: Math.round(v) }, "strokeW")} />
      {(shape.kind === "rect" || shape.kind === "callout" || shape.kind === "speechBubble" || shape.kind === "progressBar") && (
        <NumberField label={t("cornerRadius")} min={0} max={100} step={1} slider suffix="px"
          value={shape.cornerRadius} change={(v) => setShape({ cornerRadius: Math.round(v) }, "radius")} />
      )}
      {shape.kind === "progressBar" && (
        <NumberField label={t("progressValue")} min={5} max={100} step={1} slider suffix="%"
          value={shape.progress * 100} change={(v) => setShape({ progress: Number((v / 100).toFixed(2)) }, "prog")} />
      )}
    </details>
  );
}
