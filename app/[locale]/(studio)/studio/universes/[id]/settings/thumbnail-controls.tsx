"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "@/app/studio-icon";
import {
  ASPECT_PRESETS,
  clampOutputDimensions,
  DEFAULT_THUMBNAIL_TRANSFORM,
  dimensionsForAspect,
  getAspectRatio,
  MAX_OUTPUT_DIM,
  MIN_OUTPUT_DIM,
  type AspectPreset,
  type ExportFormat,
  type ThumbnailTransform,
} from "./thumbnail-canvas";
import css from "./thumbnail-editor.module.css";

type ControlTab = "crop" | "resize" | "adjust";

type ControlsProps = {
  value: ThumbnailTransform;
  disabled: boolean;
  onChange: (updater: (prev: ThumbnailTransform) => ThumbnailTransform) => void;
};

export function ThumbnailControls({ value, disabled, onChange }: ControlsProps) {
  const t = useTranslations("analytics.thumbnail");
  const [tab, setTab] = useState<ControlTab>("crop");

  const hasCropEdit =
    value.aspect !== DEFAULT_THUMBNAIL_TRANSFORM.aspect ||
    value.rotate90 !== 0 ||
    value.straighten !== 0 ||
    value.flipH ||
    value.flipV;
  const hasResizeEdit =
    value.outputWidth !== DEFAULT_THUMBNAIL_TRANSFORM.outputWidth ||
    value.outputHeight !== DEFAULT_THUMBNAIL_TRANSFORM.outputHeight ||
    value.format !== DEFAULT_THUMBNAIL_TRANSFORM.format ||
    value.quality !== DEFAULT_THUMBNAIL_TRANSFORM.quality;
  const hasAdjustEdit =
    value.brightness !== 100 || value.contrast !== 100 || value.saturation !== 100;

  function setAspect(aspect: AspectPreset) {
    onChange((prev) => {
      const nextRatio = aspect === "free" ? prev.freeRatio : getAspectRatio(aspect, prev.freeRatio);
      const dims = dimensionsForAspect(aspect, prev.outputWidth, nextRatio);
      return {
        ...prev,
        aspect,
        freeRatio: nextRatio,
        lockAspect: aspect !== "free",
        outputWidth: dims.width,
        outputHeight: dims.height,
        panX: 0,
        panY: 0,
      };
    });
  }

  function rotateBy(delta: 90 | -90) {
    onChange((prev) => {
      const next = (((prev.rotate90 + delta) % 360) + 360) % 360;
      const rotate90 = (next === 90 || next === 180 || next === 270 ? next : 0) as 0 | 90 | 180 | 270;
      return { ...prev, rotate90 };
    });
  }

  function applySizePreset(width: number, height: number, aspect: AspectPreset) {
    onChange((prev) => ({
      ...prev,
      aspect,
      freeRatio: width / height,
      lockAspect: true,
      outputWidth: width,
      outputHeight: height,
    }));
  }

  function updateWidth(raw: number) {
    if (!Number.isFinite(raw)) return;
    onChange((prev) => {
      const ratio = getAspectRatio(prev.aspect, prev.freeRatio);
      const nextHeight = prev.lockAspect ? Math.round(raw / ratio) : prev.outputHeight;
      const clamped = clampOutputDimensions(raw, nextHeight);
      return {
        ...prev,
        outputWidth: clamped.width,
        outputHeight: clamped.height,
        freeRatio: prev.lockAspect ? prev.freeRatio : clamped.width / clamped.height,
        aspect: prev.lockAspect ? prev.aspect : "free",
      };
    });
  }

  function updateHeight(raw: number) {
    if (!Number.isFinite(raw)) return;
    onChange((prev) => {
      const ratio = getAspectRatio(prev.aspect, prev.freeRatio);
      const nextWidth = prev.lockAspect ? Math.round(raw * ratio) : prev.outputWidth;
      const clamped = clampOutputDimensions(nextWidth, raw);
      return {
        ...prev,
        outputWidth: clamped.width,
        outputHeight: clamped.height,
        freeRatio: prev.lockAspect ? prev.freeRatio : clamped.width / clamped.height,
        aspect: prev.lockAspect ? prev.aspect : "free",
      };
    });
  }

  return (
    <aside className={css.controls}>
      <div className={css.controlTabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "crop"}
          className={css.controlTab}
          data-active={tab === "crop" || undefined}
          onClick={() => setTab("crop")}
        >
          <Icon name="crop" size={13} />
          <span>{t("tabCrop")}</span>
          {hasCropEdit && <i className={css.tabDot} aria-hidden="true" />}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "resize"}
          className={css.controlTab}
          data-active={tab === "resize" || undefined}
          onClick={() => setTab("resize")}
        >
          <Icon name="expand" size={13} />
          <span>{t("tabResize")}</span>
          {hasResizeEdit && <i className={css.tabDot} aria-hidden="true" />}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "adjust"}
          className={css.controlTab}
          data-active={tab === "adjust" || undefined}
          onClick={() => setTab("adjust")}
        >
          <Icon name="sliders" size={13} />
          <span>{t("tabAdjust")}</span>
          {hasAdjustEdit && <i className={css.tabDot} aria-hidden="true" />}
        </button>
      </div>

      {tab === "crop" && (
        <>
          <section className={css.controlGroup}>
            <div className={css.groupHead}>
              <span><Icon name="crop" size={13} />{t("aspectSection")}</span>
            </div>
            <div className={css.chipRow}>
              {ASPECT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  className={css.chip}
                  data-active={value.aspect === preset.id || undefined}
                  onClick={() => setAspect(preset.id)}
                >
                  {preset.id === "free" ? t("aspectFree") : preset.id}
                </button>
              ))}
            </div>
          </section>

          <section className={css.controlGroup}>
            <div className={css.groupHead}>
              <span><Icon name="rotateCw" size={13} />{t("rotateSection")}</span>
              <small>{value.rotate90 + value.straighten}°</small>
            </div>
            <div className={css.iconBtnRow}>
              <button type="button" disabled={disabled} className={css.toolBtn} onClick={() => rotateBy(-90)} title={t("rotateLeft")} aria-label={t("rotateLeft")}>
                <Icon name="rotateCcw" size={14} /><span>-90°</span>
              </button>
              <button type="button" disabled={disabled} className={css.toolBtn} onClick={() => rotateBy(90)} title={t("rotateRight")} aria-label={t("rotateRight")}>
                <Icon name="rotateCw" size={14} /><span>+90°</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                className={css.toolBtn}
                data-active={value.flipH || undefined}
                onClick={() => onChange((p) => ({ ...p, flipH: !p.flipH }))}
                title={t("flipHorizontal")}
                aria-label={t("flipHorizontal")}
                aria-pressed={value.flipH}
              >
                <Icon name="flipH" size={15} />
              </button>
              <button
                type="button"
                disabled={disabled}
                className={css.toolBtn}
                data-active={value.flipV || undefined}
                onClick={() => onChange((p) => ({ ...p, flipV: !p.flipV }))}
                title={t("flipVertical")}
                aria-label={t("flipVertical")}
                aria-pressed={value.flipV}
              >
                <Icon name="flipV" size={15} />
              </button>
            </div>
            <label className={css.sliderRow}>
              <div className={css.sliderLabel}>
                <span>{t("straighten")}</span>
                <button
                  type="button"
                  disabled={disabled || value.straighten === 0}
                  className={css.miniReset}
                  onClick={() => onChange((p) => ({ ...p, straighten: 0 }))}
                >
                  {value.straighten > 0 ? `+${value.straighten}°` : `${value.straighten}°`}
                </button>
              </div>
              <input
                type="range"
                min={-45}
                max={45}
                step={1}
                disabled={disabled}
                value={value.straighten}
                onChange={(e) => onChange((p) => ({ ...p, straighten: Number(e.target.value) }))}
              />
            </label>
          </section>
        </>
      )}

      {tab === "resize" && (
        <section className={css.controlGroup}>
          <div className={css.groupHead}>
            <span><Icon name="expand" size={13} />{t("resizeSection")}</span>
            <button
              type="button"
              disabled={disabled}
              className={css.lockBtn}
              data-active={value.lockAspect || undefined}
              onClick={() => onChange((p) => ({
                ...p,
                lockAspect: !p.lockAspect,
                aspect: p.lockAspect ? "free" : p.aspect,
              }))}
              title={t("lockAspect")}
              aria-label={t("lockAspect")}
              aria-pressed={value.lockAspect}
            >
              <Icon name={value.lockAspect ? "lock" : "unlock"} size={13} />
            </button>
          </div>
          <div className={css.presetGrid}>
            <button type="button" disabled={disabled} className={css.chip} onClick={() => applySizePreset(1600, 900, "16:9")}>
              {t("sizePresetHd")}
            </button>
            <button type="button" disabled={disabled} className={css.chip} onClick={() => applySizePreset(1280, 720, "16:9")}>
              {t("sizePresetStandard")}
            </button>
            <button type="button" disabled={disabled} className={css.chip} onClick={() => applySizePreset(1080, 1080, "1:1")}>
              {t("sizePresetSquare")}
            </button>
          </div>
          <div className={css.dimGrid}>
            <label className={css.field}>
              <span>{t("widthLabel")}</span>
              <input
                type="number"
                min={MIN_OUTPUT_DIM}
                max={MAX_OUTPUT_DIM}
                step={1}
                disabled={disabled}
                value={value.outputWidth}
                onChange={(e) => updateWidth(Number(e.target.value))}
              />
            </label>
            <label className={css.field}>
              <span>{t("heightLabel")}</span>
              <input
                type="number"
                min={MIN_OUTPUT_DIM}
                max={MAX_OUTPUT_DIM}
                step={1}
                disabled={disabled}
                value={value.outputHeight}
                onChange={(e) => updateHeight(Number(e.target.value))}
              />
            </label>
          </div>
          <div className={css.formatGrid}>
            <label className={css.field}>
              <span>{t("formatLabel")}</span>
              <select
                disabled={disabled}
                value={value.format}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "image/webp" || next === "image/jpeg" || next === "image/png") {
                    onChange((p) => ({ ...p, format: next as ExportFormat }));
                  }
                }}
              >
                <option value="image/webp">WebP</option>
                <option value="image/jpeg">JPEG</option>
                <option value="image/png">PNG</option>
              </select>
            </label>
            {value.format !== "image/png" && (
              <label className={css.sliderRow}>
                <div className={css.sliderLabel}>
                  <span>{t("qualityLabel")}</span>
                  <small>{Math.round(value.quality * 100)}%</small>
                </div>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={2}
                  disabled={disabled}
                  value={Math.round(value.quality * 100)}
                  onChange={(e) => onChange((p) => ({ ...p, quality: Number(e.target.value) / 100 }))}
                />
              </label>
            )}
          </div>
        </section>
      )}

      {tab === "adjust" && (
        <section className={css.controlGroup}>
          <div className={css.groupHead}>
            <span><Icon name="sliders" size={13} />{t("adjustSection")}</span>
          </div>
          <label className={css.sliderRow}>
            <div className={css.sliderLabel}>
              <span>{t("brightness")}</span>
              <button
                type="button"
                disabled={disabled || value.brightness === 100}
                className={css.miniReset}
                onClick={() => onChange((p) => ({ ...p, brightness: 100 }))}
              >
                {value.brightness}%
              </button>
            </div>
            <input
              type="range"
              min={50}
              max={150}
              step={1}
              disabled={disabled}
              value={value.brightness}
              onChange={(e) => onChange((p) => ({ ...p, brightness: Number(e.target.value) }))}
            />
          </label>
          <label className={css.sliderRow}>
            <div className={css.sliderLabel}>
              <span>{t("contrast")}</span>
              <button
                type="button"
                disabled={disabled || value.contrast === 100}
                className={css.miniReset}
                onClick={() => onChange((p) => ({ ...p, contrast: 100 }))}
              >
                {value.contrast}%
              </button>
            </div>
            <input
              type="range"
              min={50}
              max={150}
              step={1}
              disabled={disabled}
              value={value.contrast}
              onChange={(e) => onChange((p) => ({ ...p, contrast: Number(e.target.value) }))}
            />
          </label>
          <label className={css.sliderRow}>
            <div className={css.sliderLabel}>
              <span>{t("saturation")}</span>
              <button
                type="button"
                disabled={disabled || value.saturation === 100}
                className={css.miniReset}
                onClick={() => onChange((p) => ({ ...p, saturation: 100 }))}
              >
                {value.saturation}%
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              step={1}
              disabled={disabled}
              value={value.saturation}
              onChange={(e) => onChange((p) => ({ ...p, saturation: Number(e.target.value) }))}
            />
          </label>
        </section>
      )}
    </aside>
  );
}
