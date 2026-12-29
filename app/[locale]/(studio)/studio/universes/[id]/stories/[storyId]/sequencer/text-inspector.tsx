import { useState } from "react";
import { useTranslations } from "next-intl";
import { Tooltip } from "@/app/studio-tooltip";
import { FieldCaption } from "@/app/form-fields";
import { isTitleTrack, type Clip } from "@/modules/timeline/composition";
import {
  fontFamilies, textAligns, textAnimKinds, TEXT_PRESETS,
  type FontFamily, type TextAnimKind, type TextStyle,
} from "@/modules/timeline/text";
import { NumberField, Tool } from "./controls";
import styles from "./editor.module.css";

const TEXT_SWATCHES = ["#ffffff", "#f6f4ed", "#d4b06a", "#81b99c", "#17251c", "#e05845"] as const;
const BOX_SWATCHES = ["#000000", "#17251c", "#d4b06a", "#f6f4ed"] as const;

export function TextInspector({ clip, patch, onApplyStyleToAllCaptions }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  onApplyStyleToAllCaptions?: (style: TextStyle) => void;
}) {
  const t = useTranslations("editor");
  const [draft, setDraft] = useState(clip.text);
  const style = clip.textStyle;
  const isTitle = isTitleTrack(clip.trackId);
  const isCaption = clip.trackId === "C1";
  const setStyle = (values: Partial<TextStyle>, group?: string) =>
    patch(clip, { textStyle: { ...style, ...values } }, group && `${clip.id}:textStyle:${group}`);

  return (
    <>
      <label className={styles.caption}>
        <FieldCaption>{t(isTitle ? "titleText" : "caption")}</FieldCaption>
        <textarea value={draft} maxLength={2000} rows={3}
          placeholder={t(isTitle ? "titlePlaceholder" : "captionPlaceholder")}
          onChange={(event) => {
            const value = event.target.value;
            setDraft(value);
            if (value.trim() && value.split("\n").length <= 12) {
              patch(clip, { text: value }, `${clip.id}:text`);
            }
          }}
          onBlur={() => { if (!draft.trim()) setDraft(clip.text); }} />
      </label>
      <details open>
        <summary>{t("textStyle")}</summary>
        <div className={styles.presetRow}>
          {TEXT_PRESETS.map((preset) => (
            <button key={preset.id} type="button" aria-pressed={style.preset === preset.id}
              onClick={() => patch(clip, {
                textStyle: { ...preset.style },
                ...(isTitle ? { x: preset.x, y: preset.y } : {}),
              })}>
              {t(`preset_${preset.id}`)}
            </button>
          ))}
        </div>
        <div className={styles.row}>
          <label><FieldCaption>{t("font")}</FieldCaption>
            <select value={style.font} onChange={(event) => setStyle({ font: event.target.value as FontFamily })}>
              {fontFamilies.map((font) => <option key={font} value={font}>{t(`font_${font}`)}</option>)}
            </select>
          </label>
          <Tooltip content="Bold">
            <button type="button" aria-label="Bold" aria-pressed={style.bold} onClick={() => setStyle({ bold: !style.bold })}>
              <strong>B</strong>
            </button>
          </Tooltip>
        </div>
        <div className={styles.presetRow}>
          {textAligns.map((align) => (
            <button key={align} type="button" aria-pressed={style.align === align}
              onClick={() => setStyle({ align })}>
              {t(`align_${align}`)}
            </button>
          ))}
        </div>
        <label className={styles.row}>
          <FieldCaption>{t("textAnimation")}</FieldCaption>
          <select value={style.textAnim} onChange={(e) => setStyle({ textAnim: e.target.value as TextAnimKind })}>
            {textAnimKinds.map((kind) => <option key={kind} value={kind}>{t(`textAnim_${kind}`)}</option>)}
          </select>
        </label>
        {(style.textAnim === "karaoke" || style.textAnim === "wordPop") && (
          <div className={styles.swatchRow}>
            <span>{t("highlightColor")}</span>
            <input type="color" aria-label={t("highlightColor")} value={style.highlightColor}
              onChange={(e) => setStyle({ highlightColor: e.target.value }, "hlColor")} />
          </div>
        )}
        <NumberField label={t("fontSize")} min={2} max={20} step={0.2} slider suffix="%"
          value={style.size * 100} change={(value) => setStyle({ size: Number((value / 100).toFixed(4)) }, "size")} />
        <NumberField label={t("letterSpacing")} min={-4} max={20} step={0.5} slider suffix="px"
          value={style.letterSpacing} change={(value) => setStyle({ letterSpacing: value }, "spacing")} />
        <NumberField label={t("lineHeight")} min={0.9} max={2.2} step={0.05} slider
          value={style.lineHeight} change={(value) => setStyle({ lineHeight: Number(value.toFixed(2)) }, "lh")} />
        <div className={styles.swatchRow}>
          <span>{t("textColor")}</span>
          <input type="color" aria-label={t("textColor")} value={style.color}
            onChange={(event) => setStyle({ color: event.target.value }, "color")} />
          {TEXT_SWATCHES.map((swatch) => (
            <button key={swatch} type="button" className={styles.swatch} aria-label={swatch}
              aria-pressed={style.color.toLowerCase() === swatch}
              style={{ backgroundColor: swatch }} onClick={() => setStyle({ color: swatch })} />
          ))}
        </div>
        <NumberField label={t("strokeWidth")} min={0} max={20} step={1} slider suffix="%"
          value={style.strokeWidth * 100} change={(value) => setStyle({ strokeWidth: Number((value / 100).toFixed(3)) }, "stroke")} />
        {style.strokeWidth > 0 && (
          <div className={styles.swatchRow}>
            <span>{t("strokeColor")}</span>
            <input type="color" aria-label={t("strokeColor")} value={style.strokeColor}
              onChange={(event) => setStyle({ strokeColor: event.target.value }, "strokeColor")} />
          </div>
        )}
        <NumberField label={t("textShadowBlur")} min={0} max={32} step={1} slider suffix="px"
          value={style.shadowBlur} change={(value) => setStyle({ shadowBlur: Math.round(value) }, "shadowBlur")} />
        <div className={styles.swatchRow}>
          <span>{t("textBg")}</span>
          <button type="button" aria-pressed={!style.bgColor} onClick={() => setStyle({ bgColor: null })}>
            {t("none")}
          </button>
          <input type="color" aria-label={t("textBg")} value={style.bgColor ?? "#000000"}
            onChange={(event) => setStyle({ bgColor: event.target.value }, "bgColor")} />
          {BOX_SWATCHES.map((swatch) => (
            <button key={swatch} type="button" className={styles.swatch} aria-label={swatch}
              aria-pressed={style.bgColor?.toLowerCase() === swatch}
              style={{ backgroundColor: swatch }} onClick={() => setStyle({ bgColor: swatch })} />
          ))}
        </div>
        {style.bgColor && (
          <>
            <NumberField label={t("textBgOpacity")} min={10} max={100} step={1} slider suffix="%"
              value={style.bgOpacity * 100} change={(value) => setStyle({ bgOpacity: Number((value / 100).toFixed(2)) }, "bgOpacity")} />
            <NumberField label={t("cornerRadius")} min={0} max={40} step={1} slider suffix="px"
              value={style.bgRadius} change={(value) => setStyle({ bgRadius: Math.round(value) }, "bgRadius")} />
          </>
        )}
        {isCaption && onApplyStyleToAllCaptions && (
          <div className={styles.row} style={{ marginTop: 8 }}>
            <Tool name="subtitles" text label={t("applyStyleToAllCaptions")}
              onClick={() => onApplyStyleToAllCaptions(style)} />
          </div>
        )}
      </details>
    </>
  );
}
