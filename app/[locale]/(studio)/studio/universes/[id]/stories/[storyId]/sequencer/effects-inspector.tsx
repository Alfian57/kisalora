import { useTranslations } from "next-intl";
import { VIDEO_EFFECT_CATALOG, type VideoEffect, type VideoEffectKind } from "@/modules/timeline/effects";
import type { Clip } from "@/modules/timeline/composition";
import { NumberField, Tool } from "./controls";
import styles from "./editor.module.css";

export function EffectsInspector({ clip, patch }: {
  clip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
}) {
  const t = useTranslations("editor");

  function addEffect(kind: VideoEffectKind) {
    if (clip.effects.length >= 12) return;
    const spec = VIDEO_EFFECT_CATALOG.find((item) => item.kind === kind);
    const next: VideoEffect = {
      id: crypto.randomUUID().slice(0, 12),
      kind,
      intensity: spec?.defaultIntensity ?? 0.5,
      ...(spec?.defaultColor ? { color: spec.defaultColor } : {}),
      enabled: true,
    };
    patch(clip, { effects: [...clip.effects, next] });
  }

  function updateEffect(id: string, values: Partial<VideoEffect>, group?: string) {
    patch(
      clip,
      { effects: clip.effects.map((fx) => (fx.id === id ? { ...fx, ...values } : fx)) },
      group && `${clip.id}:fx:${id}:${group}`,
    );
  }

  function removeEffect(id: string) {
    patch(clip, { effects: clip.effects.filter((fx) => fx.id !== id) });
  }

  return (
    <>
      <details open>
        <summary>{t("appliedEffects")} ({clip.effects.length})</summary>
        {!clip.effects.length && <p className={styles.panelHint}>{t("noEffectsApplied")}</p>}
        {clip.effects.map((fx) => (
          <div key={fx.id} className={styles.fxStackItem}>
            <div className={styles.row}>
              <button type="button" aria-pressed={fx.enabled}
                onClick={() => updateEffect(fx.id, { enabled: !fx.enabled })}>
                {t(`fx_${fx.kind}`)}
              </button>
              <span className={styles.spacer} />
              <Tool name="trash" size={13} label={t("removeEffect")} onClick={() => removeEffect(fx.id)} />
            </div>
            <NumberField label={t("fxIntensity")} min={0} max={100} step={1} slider suffix="%"
              value={fx.intensity * 100}
              change={(v) => updateEffect(fx.id, { intensity: Number((v / 100).toFixed(2)) }, "int")} />
            {fx.kind === "tint" && (
              <div className={styles.swatchRow}>
                <span>{t("fxTintColor")}</span>
                <input type="color" aria-label={t("fxTintColor")} value={fx.color ?? "#d6b56e"}
                  onChange={(e) => updateEffect(fx.id, { color: e.target.value }, "color")} />
              </div>
            )}
          </div>
        ))}
      </details>

      <details open>
        <summary>{t("addEffect")}</summary>
        <div className={styles.presetRow}>
          {VIDEO_EFFECT_CATALOG.map((item) => (
            <button key={item.kind} type="button" disabled={clip.effects.length >= 12}
              onClick={() => addEffect(item.kind)}>
              + {t(`fx_${item.kind}`)}
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
