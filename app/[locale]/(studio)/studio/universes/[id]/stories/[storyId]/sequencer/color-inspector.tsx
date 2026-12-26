import { useTranslations } from "next-intl";
import {
  defaultColorAdjust, filterPresets, isNeutralColor,
  type ColorAdjust, type FilterPreset,
} from "@/modules/timeline/color";
import type { Clip } from "@/modules/timeline/composition";
import { NumberField, Tool } from "./controls";
import styles from "./editor.module.css";

const PRESET_SWATCHES: Record<FilterPreset, string> = {
  none: "linear-gradient(135deg, #2e483c, #c9a763)",
  bw: "linear-gradient(135deg, #1b1d1c, #cfd3d0)",
  warm: "linear-gradient(135deg, #8b4a26, #e6b86a)",
  cool: "linear-gradient(135deg, #1e3b49, #77a8bd)",
  vintage: "linear-gradient(135deg, #5a4632, #c8b08a)",
  cinematic: "linear-gradient(135deg, #183033, #b58d52)",
  vivid: "linear-gradient(135deg, #267855, #e2a43b)",
  noir: "linear-gradient(135deg, #0d0f0f, #8e9491)",
  cyberpunk: "linear-gradient(135deg, #10323a, #d9822b)",
  anime: "linear-gradient(135deg, #2c6f8a, #f0c26c)",
  goldenHour: "linear-gradient(135deg, #9a5221, #f3ce7b)",
  tealOrange: "linear-gradient(135deg, #144d53, #d97e38)",
  pastel: "linear-gradient(135deg, #8ea89c, #e6d7b9)",
  documentary: "linear-gradient(135deg, #2c3533, #a6a392)",
};

export function ColorInspector({ clip, patch }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
}) {
  const t = useTranslations("editor");
  const color = clip.color;
  const setColor = (values: Partial<ColorAdjust>, group?: string) =>
    patch(clip, { color: { ...color, ...values } }, group && `${clip.id}:color:${group}`);

  return (
    <>
      <details open>
        <summary>{t("filters")}</summary>
        <div className={styles.filterGrid}>
          {filterPresets.map((preset) => (
            <button key={preset} type="button" className={styles.filterCard}
              aria-pressed={color.filter === preset}
              onClick={() => setColor({ filter: preset })}>
              <i style={{ background: PRESET_SWATCHES[preset] }} aria-hidden="true" />
              <span>{t(`filter_${preset}`)}</span>
            </button>
          ))}
        </div>
        {color.filter !== "none" && (
          <NumberField label={t("filterStrength")} min={0} max={100} step={1} slider suffix="%"
            value={color.filterStrength * 100}
            change={(value) => setColor({ filterStrength: Number((value / 100).toFixed(2)) }, "strength")} />
        )}
      </details>
      <details open>
        <summary>{t("colorAdjust")}</summary>
        {(["brightness", "contrast", "saturation", "temperature", "exposure", "highlights", "shadows"] as const).map((field) => (
          <NumberField key={field} label={t(field)} min={-100} max={100} step={1} slider suffix="%"
            value={color[field] * 100}
            change={(value) => setColor({ [field]: Number((value / 100).toFixed(2)) }, field)} />
        ))}
        <NumberField label={t("hue")} min={-180} max={180} step={1} slider suffix="°"
          value={color.hue} change={(value) => setColor({ hue: Math.round(value) }, "hue")} />
        {(["vignette", "sharpen", "fade"] as const).map((field) => (
          <NumberField key={field} label={t(field)} min={0} max={100} step={1} slider suffix="%"
            value={color[field] * 100}
            change={(value) => setColor({ [field]: Number((value / 100).toFixed(2)) }, field)} />
        ))}
        <Tool name="refresh" label={t("resetColor")} text disabled={isNeutralColor(color)}
          onClick={() => patch(clip, { color: defaultColorAdjust() })} />
      </details>
    </>
  );
}
