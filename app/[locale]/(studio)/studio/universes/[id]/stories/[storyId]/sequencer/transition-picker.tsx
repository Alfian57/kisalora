import { useTranslations } from "next-intl";
import type { Clip } from "@/modules/timeline/composition";
import { transitionKinds, type TransitionKind } from "@/modules/timeline/motion";
import { NumberField } from "./controls";
import styles from "./editor.module.css";

export function TransitionPicker({ clip, prevClip, patch }: {
  clip: Clip;
  prevClip: Clip;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
}) {
  const t = useTranslations("editor");
  const maxDurSec = Math.max(0.1, Math.min(2, prevClip.durationMs / 1000, clip.durationMs / 1000));
  const current = clip.transitionIn;

  function update(values: Partial<Clip["transitionIn"]>, group?: string) {
    patch(clip, { transitionIn: { ...current, ...values } }, group && `${clip.id}:trans:${group}`);
  }

  return (
    <details open>
      <summary>{t("transition")}</summary>
      <div className={styles.presetRow}>
        {transitionKinds.map((kind: TransitionKind) => (
          <button key={kind} type="button" aria-pressed={current.kind === kind}
            onClick={() => update({ kind, durationMs: Math.min(current.durationMs || 500, Math.round(maxDurSec * 1000)) })}>
            {t(`trans_${kind}`)}
          </button>
        ))}
      </div>
      {current.kind !== "none" && (
        <NumberField label={t("duration")} min={0.1} max={maxDurSec} step={0.05} slider suffix="s"
          value={Math.min(maxDurSec, current.durationMs / 1000)}
          change={(v) => update({ durationMs: Math.round(v * 1000) }, "dur")} />
      )}
    </details>
  );
}
