import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import type { Clip } from "@/modules/timeline/composition";
import { clamp, timecode } from "@/modules/timeline/editing";
import {
  animKinds, easingKinds, evaluateClipMotion, upsertKeyframe,
  type AnimKind, type EasingKind, type Keyframe,
} from "@/modules/timeline/motion";
import { NumberField, Tool } from "./controls";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

export function MotionInspector({ clip, patch, player }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  player: Player;
}) {
  const t = useTranslations("editor");
  const { time } = useCursor(player);
  const localMs = clamp(time - clip.startMs, 0, clip.durationMs);
  const sorted = [...clip.keyframes].sort((a, b) => a.timeMs - b.timeMs);
  const currentKf = sorted.find((kf) => Math.abs(kf.timeMs - localMs) <= 20);
  const prevKf = [...sorted].reverse().find((kf) => kf.timeMs < localMs - 20);
  const nextKf = sorted.find((kf) => kf.timeMs > localMs + 20);
  const pose = evaluateClipMotion(clip, localMs);
  const maxAnimSec = Math.max(0.1, Math.min(3, clip.durationMs / 1000));

  function setAnim(side: "in" | "out", values: Partial<Clip["animation"]["in"]>, group?: string) {
    patch(clip, {
      animation: { ...clip.animation, [side]: { ...clip.animation[side], ...values } },
    }, group && `${clip.id}:anim:${side}:${group}`);
  }

  function toggleKeyframe() {
    if (currentKf) {
      patch(clip, { keyframes: clip.keyframes.filter((kf) => kf.id !== currentKf.id) });
    } else {
      const next = upsertKeyframe(clip.keyframes, localMs, {
        x: Number(pose.x.toFixed(4)),
        y: Number(pose.y.toFixed(4)),
        scale: Number(pose.scale.toFixed(3)),
        rotation: Math.round(pose.rotation),
        opacity: Number(pose.opacity.toFixed(3)),
      });
      patch(clip, { keyframes: next });
    }
  }

  function setKfValue(field: "x" | "y" | "scale" | "rotation" | "opacity", value: number) {
    const next = upsertKeyframe(clip.keyframes, localMs, { [field]: value });
    patch(clip, { keyframes: next }, `${clip.id}:kf:${field}`);
  }

  function setKfEasing(kf: Keyframe, easing: EasingKind) {
    patch(clip, { keyframes: clip.keyframes.map((item) => (item.id === kf.id ? { ...item, easing } : item)) });
  }

  return (
    <>
      <details open>
        <summary>{t("animIn")}</summary>
        <div className={styles.presetRow}>
          {animKinds.map((kind: AnimKind) => (
            <button key={kind} type="button" aria-pressed={clip.animation.in.kind === kind}
              onClick={() => setAnim("in", { kind })}>
              {t(`anim_${kind}`)}
            </button>
          ))}
        </div>
        {clip.animation.in.kind !== "none" && (
          <NumberField label={t("duration")} min={0.1} max={maxAnimSec} step={0.05} slider suffix="s"
            value={Math.min(maxAnimSec, clip.animation.in.durationMs / 1000)}
            change={(v) => setAnim("in", { durationMs: Math.round(v * 1000) }, "dur")} />
        )}
      </details>

      <details>
        <summary>{t("animOut")}</summary>
        <div className={styles.presetRow}>
          {animKinds.map((kind: AnimKind) => (
            <button key={kind} type="button" aria-pressed={clip.animation.out.kind === kind}
              onClick={() => setAnim("out", { kind })}>
              {t(`anim_${kind}`)}
            </button>
          ))}
        </div>
        {clip.animation.out.kind !== "none" && (
          <NumberField label={t("duration")} min={0.1} max={maxAnimSec} step={0.05} slider suffix="s"
            value={Math.min(maxAnimSec, clip.animation.out.durationMs / 1000)}
            change={(v) => setAnim("out", { durationMs: Math.round(v * 1000) }, "dur")} />
        )}
      </details>

      <details open>
        <summary>{t("keyframes")} ({sorted.length})</summary>
        <div className={styles.row}>
          <Tool name="chevronLeft" label={t("prevKeyframe")} disabled={!prevKf}
            onClick={() => prevKf && player.seek(clip.startMs + prevKf.timeMs)} />
          <button type="button" className={styles.kfToggle} aria-pressed={!!currentKf} onClick={toggleKeyframe}>
            ◆ {t(currentKf ? "removeKeyframe" : "addKeyframe")}
          </button>
          <Tool name="chevronRight" label={t("nextKeyframe")} disabled={!nextKf}
            onClick={() => nextKf && player.seek(clip.startMs + nextKf.timeMs)} />
        </div>
        {currentKf && (
          <label className={styles.row}>
            <FieldCaption>{t("easing")}</FieldCaption>
            <select value={currentKf.easing} onChange={(event) => setKfEasing(currentKf, event.target.value as EasingKind)}>
              {easingKinds.map((ease) => <option key={ease} value={ease}>{t(`ease_${ease}`)}</option>)}
            </select>
          </label>
        )}
        <NumberField label={t("scale")} min={5} max={400} step={1} slider suffix="%"
          value={pose.scale * 100} change={(v) => setKfValue("scale", Number((v / 100).toFixed(3)))} />
        <NumberField label="X" min={-200} max={200} step={1} slider suffix="%"
          value={pose.x * 100} change={(v) => setKfValue("x", Number((v / 100).toFixed(4)))} />
        <NumberField label="Y" min={-200} max={200} step={1} slider suffix="%"
          value={pose.y * 100} change={(v) => setKfValue("y", Number((v / 100).toFixed(4)))} />
        <NumberField label={t("rotation")} min={-360} max={360} step={1} slider suffix="°"
          value={pose.rotation} change={(v) => setKfValue("rotation", Math.round(v))} />
        <NumberField label={t("opacity")} min={0} max={100} step={1} slider suffix="%"
          value={pose.opacity * 100} change={(v) => setKfValue("opacity", Number((v / 100).toFixed(3)))} />
        {sorted.length > 0 && (
          <>
            <ul className={styles.kfList}>
              {sorted.map((kf) => (
                <li key={kf.id} data-active={currentKf?.id === kf.id || undefined}>
                  <button type="button" onClick={() => player.seek(clip.startMs + kf.timeMs)}>
                    ◆ {timecode(kf.timeMs)}
                  </button>
                  <Tool name="trash" size={13} label={t("removeKeyframe")}
                    onClick={() => patch(clip, { keyframes: clip.keyframes.filter((item) => item.id !== kf.id) })} />
                </li>
              ))}
            </ul>
            <Tool name="refresh" text label={t("clearKeyframes")} onClick={() => patch(clip, { keyframes: [] })} />
          </>
        )}
      </details>
    </>
  );
}
