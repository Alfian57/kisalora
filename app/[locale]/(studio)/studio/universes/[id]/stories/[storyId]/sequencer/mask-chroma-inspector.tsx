import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { blendModes, type BlendMode, type Clip } from "@/modules/timeline/composition";
import { defaultChromaKey, defaultMask, maskShapes, type ChromaKey, type ClipMask, type MaskShape } from "@/modules/timeline/shapes";
import { NumberField, Tool } from "./controls";
import styles from "./editor.module.css";

const CHROMA_SWATCHES = ["#00b140", "#0047bb", "#000000", "#ffffff"] as const;

export function MaskChromaInspector({ clip, patch }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
}) {
  const t = useTranslations("editor");
  const mask = clip.mask;
  const chroma = clip.chromaKey;
  const setMask = (values: Partial<ClipMask>, group?: string) =>
    patch(clip, { mask: { ...mask, ...values } }, group && `${clip.id}:mask:${group}`);
  const setChroma = (values: Partial<ChromaKey>, group?: string) =>
    patch(clip, { chromaKey: { ...chroma, ...values } }, group && `${clip.id}:chroma:${group}`);

  return (
    <>
      <details open>
        <summary>{t("blendAndFlip")}</summary>
        <label className={styles.row}>
          <FieldCaption>{t("blendMode")}</FieldCaption>
          <select value={clip.blendMode} onChange={(e) => patch(clip, { blendMode: e.target.value as BlendMode })}>
            {blendModes.map((mode) => <option key={mode} value={mode}>{t(`blend_${mode}`)}</option>)}
          </select>
        </label>
        <div className={styles.presetRow}>
          <button type="button" aria-pressed={clip.flipH} onClick={() => patch(clip, { flipH: !clip.flipH })}>
            {t("flipH")}
          </button>
          <button type="button" aria-pressed={clip.flipV} onClick={() => patch(clip, { flipV: !clip.flipV })}>
            {t("flipV")}
          </button>
          <button type="button" onClick={() => patch(clip, { rotation: ((clip.rotation - 90 + 360) % 720) - 360 })}>
            -90°
          </button>
          <button type="button" onClick={() => patch(clip, { rotation: ((clip.rotation + 90 + 360) % 720) - 360 })}>
            +90°
          </button>
        </div>
      </details>

      <details open>
        <summary>{t("mask")}</summary>
        <div className={styles.presetRow}>
          {maskShapes.map((shape: MaskShape) => (
            <button key={shape} type="button" aria-pressed={mask.shape === shape}
              onClick={() => setMask({ shape })}>
              {t(`mask_${shape}`)}
            </button>
          ))}
        </div>
        {mask.shape !== "none" && (
          <>
            <NumberField label="X" min={-100} max={100} step={1} slider suffix="%"
              value={mask.x * 100} change={(v) => setMask({ x: Number((v / 100).toFixed(3)) }, "x")} />
            <NumberField label="Y" min={-100} max={100} step={1} slider suffix="%"
              value={mask.y * 100} change={(v) => setMask({ y: Number((v / 100).toFixed(3)) }, "y")} />
            <NumberField label={t("maskWidth")} min={5} max={200} step={1} slider suffix="%"
              value={mask.width * 100} change={(v) => setMask({ width: Number((v / 100).toFixed(3)) }, "w")} />
            <NumberField label={t("maskHeight")} min={5} max={200} step={1} slider suffix="%"
              value={mask.height * 100} change={(v) => setMask({ height: Number((v / 100).toFixed(3)) }, "h")} />
            <NumberField label={t("rotation")} min={-360} max={360} step={1} slider suffix="°"
              value={mask.rotation} change={(v) => setMask({ rotation: Math.round(v) }, "rot")} />
            <NumberField label={t("maskFeather")} min={0} max={100} step={1} slider suffix="%"
              value={mask.feather * 100} change={(v) => setMask({ feather: Number((v / 100).toFixed(2)) }, "feather")} />
            {mask.shape === "rect" && (
              <NumberField label={t("maskRoundness")} min={0} max={100} step={1} slider suffix="%"
                value={mask.roundness * 100} change={(v) => setMask({ roundness: Number((v / 100).toFixed(2)) }, "round")} />
            )}
            <div className={styles.row}>
              <button type="button" aria-pressed={mask.invert} onClick={() => setMask({ invert: !mask.invert })}>
                {t("maskInvert")}
              </button>
              <Tool name="refresh" text label={t("reset")} onClick={() => patch(clip, { mask: defaultMask() })} />
            </div>
          </>
        )}
      </details>

      <details open>
        <summary>{t("chromaKey")}</summary>
        <div className={styles.row}>
          <button type="button" aria-pressed={chroma.enabled} onClick={() => setChroma({ enabled: !chroma.enabled })}>
            {t(chroma.enabled ? "chromaEnabled" : "chromaEnable")}
          </button>
          {chroma.enabled && (
            <Tool name="refresh" text label={t("reset")} onClick={() => patch(clip, { chromaKey: defaultChromaKey() })} />
          )}
        </div>
        {chroma.enabled && (
          <>
            <div className={styles.swatchRow}>
              <span>{t("chromaColor")}</span>
              <input type="color" aria-label={t("chromaColor")} value={chroma.color}
                onChange={(e) => setChroma({ color: e.target.value }, "color")} />
              {CHROMA_SWATCHES.map((swatch) => (
                <button key={swatch} type="button" className={styles.swatch} aria-label={swatch}
                  aria-pressed={chroma.color.toLowerCase() === swatch}
                  style={{ backgroundColor: swatch }}
                  onClick={() => setChroma({ color: swatch })} />
              ))}
            </div>
            <NumberField label={t("chromaSimilarity")} min={1} max={80} step={1} slider suffix="%"
              value={chroma.similarity * 100}
              change={(v) => setChroma({ similarity: Number((v / 100).toFixed(2)) }, "sim")} />
            <NumberField label={t("chromaBlend")} min={0} max={50} step={1} slider suffix="%"
              value={chroma.blend * 100}
              change={(v) => setChroma({ blend: Number((v / 100).toFixed(2)) }, "blend")} />
          </>
        )}
      </details>
    </>
  );
}
