import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { MAX_DURATION_MS, trackIds, type Clip, type Track } from "@/modules/timeline/composition";
import { locked, onTrack, timecode } from "@/modules/timeline/editing";
import { NumberField, Tool } from "./controls";
import type { Command, EditorData } from "./editor-types";
import styles from "./editor.module.css";

export function Inspector(props: EditorData & {
  clip?: Clip; command: (action: Command) => void; mixer: boolean; setMixer: (enabled: boolean) => void;
}) {
  const { clip, mixer, setMixer, data, media, canEdit, patchTrack } = props;
  const t = useTranslations("editor");
  const duration = data.clips.reduce((end, item) => Math.max(end, item.startMs + item.durationMs), 0);
  return (
    <div className={styles.inspector}>
      <h2 className={styles.sectionTitle}><Icon name="sliders" size={16} />{t("inspector")}</h2>
      <div className={styles.tabs}>
        <Tool name="sliders" label={t("selected")} text active={!mixer} onClick={() => setMixer(false)} />
        <Tool name="audio" label={t("mixer")} text active={mixer} onClick={() => setMixer(true)} />
      </div>
      {mixer ? <div className={styles.mix}>
        {data.tracks.filter((track) => track.id !== "C1").map((track) => (
          <div key={track.id} className={styles.row}>
            <TrackMute track={track} patchTrack={patchTrack} disabled={!canEdit} />
            <NumberField label={track.id} slider suffix="%" value={track.gain * 100} max={200} step={1} disabled={!canEdit}
              change={(n) => patchTrack(track, { gain: n / 100 }, track.id)} />
          </div>
        ))}
      </div> : clip ? <ClipDetails {...props} clip={clip} key={clip.id} /> :
        <div className={styles.overview}>
          <strong>{t("timeline")}</strong>
          <p>{data.aspectRatio} · {timecode(duration)}</p>
          <div className={styles.summary}>
            {(["video", "audio", "caption"] as const).map((label, index) => (
              <span key={label}><Icon name={index === 2 ? "captions" : index === 0 ? "video" : "audio"} />
                {t(label)} <b>{data.clips.filter((item) => item.trackId.startsWith("VAC"[index])).length}</b>
              </span>
            ))}
          </div>
          <p>{t("selectionHelp")}</p>
        </div>}
      {clip?.assetId && !media.has(clip.assetId) && <p className={styles.warning}>{t("relink")}</p>}
    </div>
  );
}

export function TrackMute({ track, patchTrack, disabled }: {
  track: Track; patchTrack: EditorData["patchTrack"]; disabled: boolean;
}) {
  const t = useTranslations("editor");
  return <Tool name={track.muted ? "volumeOff" : "volume"} size={14} disabled={disabled} active={track.muted}
    label={t(track.muted ? "unmute" : "mute", { track: track.id })}
    onClick={() => patchTrack(track, { muted: !track.muted })} />;
}

function ClipDetails({ clip, data, media, patch, canEdit, command }: EditorData & {
  clip: Clip; command: (action: Command) => void;
}) {
  const t = useTranslations("editor");
  const source = media.get(clip.assetId ?? "");
  const track = onTrack(data, clip.trackId);
  const editing = canEdit && !locked(data, clip.trackId);
  const set = (values: Partial<Clip>, group?: string) => patch(clip, values, group && clip.id + group);
  const property = (field: "scale" | "opacity" | "rotation" | "x" | "y" | "gain", min: number, max: number) => {
    const label = field === "x" || field === "y" ? field.toUpperCase() : t(field);
    const factor = field === "rotation" ? 1 : 100;
    return <NumberField label={label} min={min} max={max} step={1} value={clip[field] * factor}
      slider suffix={factor === 1 ? "°" : "%"} change={(value) => set({ [field]: value / factor }, field)} />;
  };
  const max = source?.durationMs ?? MAX_DURATION_MS;
  return (
    <>
      <div className={styles.clipTitle}>
        <Icon name={source?.type ?? "captions"} size={15} />
        <strong>{source?.name || clip.text || t("noSource")}</strong>
        {source?.mock && <span>{t("mock")}</span>}
      </div>
      {canEdit && !editing && <p className={styles.warning}>{t("locked")}</p>}
      <fieldset disabled={!editing}>
        {clip.trackId === "C1" && <label className={styles.caption}><FieldCaption>{t("caption")}</FieldCaption>
          <textarea key={clip.text} defaultValue={clip.text} maxLength={2000} rows={3} placeholder={t("captionPlaceholder")}
            onBlur={(event) => {
              const text = event.target.value.trim();
              if (text && text !== clip.text) set({ text });
              else event.target.value = clip.text;
            }} />
        </label>}
        <details open>
          <summary>{t("timing")}</summary>
          <div className={styles.row}>
            <label><FieldCaption required>{t("track")}</FieldCaption>
              <select required value={clip.trackId} onChange={(event) => set({ trackId: event.target.value as Clip["trackId"] })}>
                {trackIds.filter((id) => id[0] === clip.trackId[0]).map((id) => (
                  <option key={id} value={id} disabled={locked(data, id)}>{id}</option>
                ))}
              </select>
            </label>
            <Tool name="chevronLeft" label={t("moveBefore")} onClick={() => command("moveBefore")} disabled={track[0] === clip} />
            <Tool name="chevronRight" label={t("moveAfter")} onClick={() => command("moveAfter")} disabled={track.at(-1) === clip} />
          </div>
          <NumberField label={t("start")} max={MAX_DURATION_MS / 1000} value={clip.startMs / 1000}
            change={(value) => set({ startMs: Math.round(value * 1000) })} />
          <NumberField label={t("duration")} min={0.001} max={(max - clip.sourceMs) / 1000}
            value={clip.durationMs / 1000} change={(value) => set({ durationMs: Math.round(value * 1000) })} />
          {source?.durationMs && <NumberField label={t("source")} max={(max - clip.durationMs) / 1000}
            value={clip.sourceMs / 1000} change={(value) => set({ sourceMs: Math.round(value * 1000) })} />}
        </details>
        {clip.trackId.startsWith("V") && <>
          <details open>
            <summary>{t("transform")}</summary>
            {property("scale", 5, 400)}
            {property("x", -200, 200)}
            {property("y", -200, 200)}
            {property("rotation", -360, 360)}
            {property("opacity", 0, 100)}
            <Tool name="refresh" label={t("reset")} text onClick={() => set({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 })} />
          </details>
          <details>
            <summary>{t("crop")}</summary>
            {(["left", "right", "top", "bottom"] as const).map((side) => (
              <NumberField key={side} label={t(side)} value={clip.crop[side] * 100}
                min={0} max={95} step={1} slider suffix="%"
                change={(value) => set({ crop: { ...clip.crop, [side]: value / 100 } }, side)} />
            ))}
          </details>
        </>}
        {source && source.type !== "image" && <details open>
          <summary>{t("sourceAudio")}</summary>
          {property("gain", 0, 200)}
          <Tool name={clip.muted ? "volumeOff" : "volume"} active={clip.muted} text
            label={t(clip.muted ? "unmute" : "mute", { track: t("audio") })} onClick={() => set({ muted: !clip.muted })} />
        </details>}
        {clip.trackId !== "C1" && <details open>
          <summary>{t("fades")}</summary>
          <NumberField label={t("fadeIn")} max={(clip.durationMs - clip.fadeOutMs) / 1000} value={clip.fadeInMs / 1000}
            change={(value) => set({ fadeInMs: Math.round(value * 1000), startLevel: 0, peakLevel: 1 })} />
          <NumberField label={t("fadeOut")} max={(clip.durationMs - clip.fadeInMs) / 1000} value={clip.fadeOutMs / 1000}
            change={(value) => set({ fadeOutMs: Math.round(value * 1000), endLevel: 0, peakLevel: 1 })} />
        </details>}
      </fieldset>
    </>
  );
}
