import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { VIDEO_EFFECT_CATALOG, type VideoEffectKind } from "@/modules/timeline/effects";
import type { Clip } from "@/modules/timeline/composition";
import { Tool } from "./controls";
import styles from "./editor.module.css";

export function EffectsPanel({ canEdit, activeClip, onApplyEffect, onAddAdjustment }: {
  canEdit: boolean;
  activeClip?: Clip;
  onApplyEffect: (kind: VideoEffectKind) => void;
  onAddAdjustment: () => void;
}) {
  const t = useTranslations("editor");
  const canTargetClip = Boolean(activeClip && activeClip.trackId.startsWith("V"));

  return (
    <div className={styles.libraryScroll}>
      <div className={styles.presetRow}>
        <Tool
          name="adjustment"
          text
          label={t("addAdjustmentLayer")}
          disabled={!canEdit}
          onClick={onAddAdjustment}
        />
      </div>
      <p className={styles.panelHint}>
        {canTargetClip ? t("effectsApplyToSelected") : t("effectsCreatesAdjustment")}
      </p>
      <div className={styles.fxGrid}>
        {VIDEO_EFFECT_CATALOG.map((item) => {
          const isApplied = Boolean(activeClip?.effects.some((fx) => fx.kind === item.kind && fx.enabled));
          return (
            <button
              key={item.kind}
              type="button"
              className={styles.fxCard}
              disabled={!canEdit}
              aria-pressed={isApplied}
              onClick={() => onApplyEffect(item.kind)}
            >
              <Icon name="fx" size={16} />
              <span>{t(`fx_${item.kind}`)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
