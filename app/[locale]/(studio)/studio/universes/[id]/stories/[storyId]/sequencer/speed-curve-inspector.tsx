import { useTranslations } from "next-intl";
import type { Clip } from "@/modules/timeline/composition";
import {
  defaultSpeedCurve, hasActiveSpeedCurve, speedCurveFromPreset, speedCurvePresets,
  type SpeedCurvePreset, type SpeedPoint,
} from "@/modules/timeline/speed";
import type { Command } from "./editor-types";
import { NumberField, Tool } from "./controls";
import styles from "./editor.module.css";

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4] as const;

export function SpeedCurveInspector({ clip, patch, changeSpeed, command, isVideo }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  changeSpeed: (clip: Clip, speed: number) => void;
  command: (action: Command) => void;
  isVideo: boolean;
}) {
  const t = useTranslations("editor");
  const curve = clip.speedCurve;
  const activeCurve = hasActiveSpeedCurve(curve);

  function selectPreset(preset: SpeedCurvePreset) {
    if (preset === "custom") {
      patch(clip, { speedCurve: { ...curve, preset: "custom" } });
    } else {
      patch(clip, { speedCurve: speedCurveFromPreset(preset) });
    }
  }

  function updatePoint(index: number, nextSpeed: number) {
    const points: SpeedPoint[] = curve.points.map((pt, i) =>
      i === index ? { ...pt, speed: Number(Math.max(0.2, Math.min(6, nextSpeed)).toFixed(2)) } : pt,
    );
    patch(clip, { speedCurve: { preset: "custom", points } }, `${clip.id}:speedCurve:${index}`);
  }

  function addMidPoint() {
    if (curve.points.length >= 10) return;
    const sorted = [...curve.points].sort((a, b) => a.t - b.t);
    let maxGap = 0;
    let insertT = 0.5;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const gap = sorted[i + 1].t - sorted[i].t;
      if (gap > maxGap) {
        maxGap = gap;
        insertT = Number(((sorted[i].t + sorted[i + 1].t) / 2).toFixed(2));
      }
    }
    const next = [...sorted, { t: insertT, speed: 1 }].sort((a, b) => a.t - b.t);
    patch(clip, { speedCurve: { preset: "custom", points: next } });
  }

  const svgPoints = [...curve.points].sort((a, b) => a.t - b.t);
  const pathD = svgPoints
    .map((pt, idx) => {
      const x = 8 + pt.t * 204;
      const y = 74 - ((Math.min(6, Math.max(0.2, pt.speed)) - 0.2) / 5.8) * 64;
      return `${idx === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <>
      <details open>
        <summary>{t("speedAndPlayback")}</summary>
        <div className={styles.presetRow}>
          {SPEED_PRESETS.map((preset) => (
            <button key={preset} type="button"
              aria-pressed={!activeCurve && Math.abs(clip.speed - preset) < 0.01}
              onClick={() => {
                if (activeCurve) patch(clip, { speedCurve: defaultSpeedCurve() });
                changeSpeed(clip, preset);
              }}>
              {preset}×
            </button>
          ))}
        </div>
        <NumberField label={t("speed")} min={0.25} max={4} step={0.05} slider suffix="×"
          value={clip.speed} change={(v) => changeSpeed(clip, v)} />
        <div className={styles.presetRow}>
          <Tool name="reverse" text label={t("reverseClip")} active={clip.reversed}
            onClick={() => command("reverse")} />
          {isVideo && (
            <Tool name="freeze" text label={t("freezeFrame")}
              onClick={() => command("freezeFrame")} />
          )}
        </div>
        {clip.freezeAtSourceMs !== null && (
          <p className={styles.panelHint}>{t("frozenFrameNotice")}</p>
        )}
      </details>

      <details open>
        <summary>{t("speedCurve")}</summary>
        <div className={styles.presetRow}>
          {speedCurvePresets.filter((p) => p !== "custom").map((preset) => (
            <button key={preset} type="button" aria-pressed={curve.preset === preset}
              onClick={() => selectPreset(preset)}>
              {t(`curve_${preset}`)}
            </button>
          ))}
        </div>
        <svg className={styles.curveGraph} viewBox="0 0 220 84" aria-label={t("speedCurve")}>
          <line x1="8" y1="65" x2="212" y2="65" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
          <path d={pathD} fill="none" stroke="var(--gold)" strokeWidth="2" />
          {svgPoints.map((pt, idx) => {
            const cx = 8 + pt.t * 204;
            const cy = 74 - ((Math.min(6, Math.max(0.2, pt.speed)) - 0.2) / 5.8) * 64;
            return <circle key={idx} cx={cx} cy={cy} r="4" fill="var(--green)" stroke="#101414" strokeWidth="1.5" />;
          })}
        </svg>
        {svgPoints.map((pt, idx) => (
          <NumberField
            key={idx}
            label={`${Math.round(pt.t * 100)}%`}
            min={0.2}
            max={6}
            step={0.1}
            slider
            suffix="×"
            value={pt.speed}
            change={(v) => updatePoint(idx, v)}
          />
        ))}
        <div className={styles.row}>
          <Tool name="plus" text label={t("addCurvePoint")} disabled={curve.points.length >= 10} onClick={addMidPoint} />
          <Tool name="refresh" text label={t("reset")} disabled={!activeCurve}
            onClick={() => patch(clip, { speedCurve: defaultSpeedCurve() })} />
        </div>
      </details>
    </>
  );
}
