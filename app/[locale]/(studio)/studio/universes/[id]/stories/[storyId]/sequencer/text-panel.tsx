import { useTranslations } from "next-intl";
import type { EditorScene, Media } from "@/modules/timeline/assembly";
import type { Snapshot } from "@/modules/timeline/contracts";
import type { Composition } from "@/modules/timeline/composition";
import { cssFontFamily, TEXT_PRESETS, type TextPresetSpec } from "@/modules/timeline/text";
import { CaptionTools } from "./caption-tools";
import { Tool } from "./controls";
import styles from "./editor.module.css";

export function TextPanel({
  storyId, storyTitle, data, media, scenes, canEdit, aiAutoCaption, owner,
  change, flush, restore, addTitle, addCaption,
}: {
  storyId: string;
  storyTitle: string;
  data: Composition;
  media: Map<string, Media>;
  scenes: readonly EditorScene[];
  canEdit: boolean;
  aiAutoCaption: boolean;
  owner: boolean;
  change: (next: Composition, group?: string) => boolean;
  flush: () => Promise<{ revision: number } | null>;
  restore: (snapshot: Snapshot) => void;
  addTitle: (preset?: TextPresetSpec) => void;
  addCaption: () => void;
}) {
  const t = useTranslations("editor");
  return (
    <div className={styles.libraryScroll}>
      <div className={styles.presetRow}>
        <Tool name="text" text label={t("addTitle")} disabled={!canEdit} onClick={() => addTitle()} />
        <Tool name="captions" text label={t("addCaption")} disabled={!canEdit} onClick={addCaption} />
      </div>
      <div className={styles.textPresetGrid}>
        {TEXT_PRESETS.map((preset) => (
          <button key={preset.id} type="button" className={styles.textPresetCard} disabled={!canEdit}
            onClick={() => addTitle(preset)}>
            <div className={styles.textPresetPreview}>
              <span style={{
                fontFamily: cssFontFamily(preset.style.font),
                fontWeight: preset.style.bold ? 700 : 400,
                color: preset.style.color,
                backgroundColor: preset.style.bgColor ?? "transparent",
                padding: preset.style.bgColor ? "2px 6px" : "0",
                borderRadius: "3px",
              }}>
                {t(`preset_${preset.id}`)}
              </span>
            </div>
            <small>{preset.track} · {t(`preset_${preset.id}`)}</small>
          </button>
        ))}
      </div>
      <CaptionTools
        storyId={storyId}
        storyTitle={storyTitle}
        data={data}
        media={media}
        scenes={scenes}
        canEdit={canEdit}
        aiAutoCaption={aiAutoCaption}
        owner={owner}
        change={change}
        flush={flush}
        restore={restore}
      />
    </div>
  );
}
