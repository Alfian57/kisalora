import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import {
  isTextTrack, isTitleTrack, MAX_DURATION_MS, sourceSpanMs, trackIds,
  type Background, type Clip, type Track,
} from "@/modules/timeline/composition";
import { endMs, locked, onTrack, timecode } from "@/modules/timeline/editing";
import { ColorInspector } from "./color-inspector";
import { NumberField, Tool } from "./controls";
import { MotionInspector } from "./motion-inspector";
import type { Player } from "./player";
import { TextInspector } from "./text-inspector";
import { TransitionPicker } from "./transition-picker";
import type { Command, EditorData } from "./editor-types";
import styles from "./editor.module.css";

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4] as const;
const BG_SWATCHES = ["#000000", "#101414", "#17251c", "#2d2417", "#f6f4ed"] as const;
export type InspectorTab = "basic" | "color" | "motion";
export type InspectorPanelMode = "selected" | "mixer" | "history";

export function Inspector(props: EditorData & {
  clip?: Clip; player: Player; command: (action: Command) => void; changeSpeed: (clip: Clip, speed: number) => void;
  panelMode: InspectorPanelMode; setPanelMode: (mode: InspectorPanelMode) => void;
  tab: InspectorTab; setTab: (tab: InspectorTab) => void;
  historySlot: ReactNode;
}) {
  const { clip, panelMode, setPanelMode, data, media, canEdit, change, patchTrack, historySlot } = props;
  const t = useTranslations("editor");
  const pt = useTranslations("production");
  const duration = data.clips.reduce((end, item) => Math.max(end, item.startMs + item.durationMs), 0);
  const setBg = (values: Partial<Background>, group?: string) =>
    change({ ...data, background: { ...data.background, ...values } }, group);
  return (
    <div className={styles.inspector}>
      <h2 className={styles.sectionTitle}>
        <Icon name={panelMode === "history" ? "history" : "sliders"} size={16} />
        {panelMode === "history" ? pt("historyPanel") : t("inspector")}
      </h2>
      <div className={styles.tabs}>
        <Tool name="sliders" label={t("selected")} text active={panelMode === "selected"} onClick={() => setPanelMode("selected")} />
        <Tool name="audio" label={t("mixer")} text active={panelMode === "mixer"} onClick={() => setPanelMode("mixer")} />
        <Tool name="history" label={pt("historyTab")} text active={panelMode === "history"} onClick={() => setPanelMode("history")} />
      </div>
      {panelMode === "history" ? historySlot : panelMode === "mixer" ? <div className={styles.mix}>
        {data.tracks.filter((track) => !isTextTrack(track.id)).map((track) => (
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
            {([
              ["video", "video", "V"],
              ["audio", "audio", "A"],
              ["titleText", "text", "T"],
              ["caption", "captions", "C"],
            ] as const).map(([label, icon, prefix]) => (
              <span key={label}><Icon name={icon} />
                {t(label)} <b>{data.clips.filter((item) => item.trackId.startsWith(prefix)).length}</b>
              </span>
            ))}
          </div>
          <fieldset disabled={!canEdit}>
            <details open>
              <summary>{t("canvasBg")}</summary>
              <div className={styles.presetRow}>
                {(["black", "blur", "color"] as const).map((mode) => (
                  <button key={mode} type="button" aria-pressed={data.background.mode === mode}
                    onClick={() => setBg({ mode })}>
                    {t(mode === "black" ? "bgBlack" : mode === "blur" ? "bgBlur" : "bgColor")}
                  </button>
                ))}
              </div>
              {data.background.mode === "blur" && (
                <NumberField label={t("blurStrength")} min={4} max={60} step={1} slider suffix="px"
                  value={data.background.blur} change={(value) => setBg({ blur: Math.round(value) }, "bgBlur")} />
              )}
              {data.background.mode === "color" && (
                <div className={styles.swatchRow}>
                  <input type="color" aria-label={t("bgColorValue")} value={data.background.color}
                    onChange={(event) => setBg({ color: event.target.value }, "bgColor")} />
                  {BG_SWATCHES.map((swatch) => (
                    <button key={swatch} type="button" className={styles.swatch}
                      aria-label={swatch} aria-pressed={data.background.color.toLowerCase() === swatch}
                      style={{ backgroundColor: swatch }}
                      onClick={() => setBg({ color: swatch })} />
                  ))}
                </div>
              )}
            </details>
          </fieldset>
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

function ClipDetails({ clip, data, media, patch, canEdit, command, changeSpeed, player, tab, setTab }: EditorData & {
  clip: Clip; player: Player; command: (action: Command) => void; changeSpeed: (clip: Clip, speed: number) => void;
  tab: InspectorTab; setTab: (tab: InspectorTab) => void;
}) {
  const t = useTranslations("editor");
  const source = media.get(clip.assetId ?? "");
  const track = onTrack(data, clip.trackId);
  const trackIndex = track.findIndex((item) => item.id === clip.id);
  const prevAdjacent = trackIndex > 0 && endMs(track[trackIndex - 1]) === clip.startMs ? track[trackIndex - 1] : undefined;
  const editing = canEdit && !locked(data, clip.trackId);
  const set = (values: Partial<Clip>, group?: string) => patch(clip, values, group && clip.id + group);
  const property = (field: "scale" | "opacity" | "rotation" | "x" | "y" | "gain", min: number, max: number) => {
    const label = field === "x" || field === "y" ? field.toUpperCase() : t(field);
    const factor = field === "rotation" ? 1 : 100;
    return <NumberField label={label} min={min} max={max} step={1} value={clip[field] * factor}
      slider suffix={factor === 1 ? "°" : "%"} change={(value) => set({ [field]: value / factor }, field)} />;
  };
  const max = source?.durationMs ?? MAX_DURATION_MS;
  const maxDurationSec = Math.max(0.001, Math.floor((max - clip.sourceMs) / clip.speed) / 1000);
  const maxSourceSec = Math.max(0, (max - sourceSpanMs(clip)) / 1000);
  const canAdjustSpeed = !!source && source.type !== "image";
  const isText = isTextTrack(clip.trackId);
  const isVisual = clip.trackId.startsWith("V");
  const canTransform = isVisual || isTitleTrack(clip.trackId);
  const activeTab: InspectorTab = tab === "color" && !isVisual ? "basic" : tab === "motion" && !canTransform ? "basic" : tab;
  return (
    <>
      <div className={styles.clipTitle}>
        <Icon name={isTitleTrack(clip.trackId) ? "text" : clip.extractedAudio ? "audio" : (source?.type ?? "captions")} size={15} />
        <strong>{source?.name || clip.text || t("noSource")}</strong>
        {clip.extractedAudio && <span>{t("extractedAudio")}</span>}
        {source?.mock && <span>{t("mock")}</span>}
      </div>
      {canTransform && (
        <div className={styles.subTabs}>
          <Tool name="sliders" text label={t("tabBasic")} active={activeTab === "basic"} onClick={() => setTab("basic")} />
          {isVisual && <Tool name="palette" text label={t("tabColor")} active={activeTab === "color"} onClick={() => setTab("color")} />}
          <Tool name="sparkles" text label={t("tabMotion")} active={activeTab === "motion"} onClick={() => setTab("motion")} />
        </div>
      )}
      {canEdit && !editing && <p className={styles.warning}>{t("locked")}</p>}
      <fieldset disabled={!editing}>
        {activeTab === "color" && isVisual ? (
          <ColorInspector clip={clip} patch={patch} />
        ) : activeTab === "motion" && canTransform ? (
          <>
            {isVisual && prevAdjacent && <TransitionPicker clip={clip} prevClip={prevAdjacent} patch={patch} />}
            <MotionInspector clip={clip} patch={patch} player={player} />
          </>
        ) : <>
        {isText && <TextInspector clip={clip} patch={patch} />}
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
          <NumberField label={t("duration")} min={0.001} max={maxDurationSec}
            value={clip.durationMs / 1000} change={(value) => set({ durationMs: Math.round(value * 1000) })} />
          {source?.durationMs && <NumberField label={t("source")} max={maxSourceSec}
            value={clip.sourceMs / 1000} change={(value) => set({ sourceMs: Math.round(value * 1000) })} />}
        </details>
        {canAdjustSpeed && <details open>
          <summary>{t("speed")}</summary>
          <div className={styles.presetRow}>
            {SPEED_PRESETS.map((preset) => (
              <button key={preset} type="button" aria-pressed={Math.abs(clip.speed - preset) < 0.01}
                onClick={() => changeSpeed(clip, preset)}>
                {preset}×
              </button>
            ))}
          </div>
          <NumberField label={t("speed")} min={0.25} max={4} step={0.05} slider suffix="×"
            value={clip.speed} change={(value) => changeSpeed(clip, value)} />
        </details>}
        {canTransform && <details open>
          <summary>{t("transform")}</summary>
          {property("scale", 5, 400)}
          {property("x", -200, 200)}
          {property("y", -200, 200)}
          {property("rotation", -360, 360)}
          {property("opacity", 0, 100)}
          <Tool name="refresh" label={t("reset")} text onClick={() => set({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 })} />
        </details>}
        {clip.trackId.startsWith("V") && <details>
          <summary>{t("crop")}</summary>
          {(["left", "right", "top", "bottom"] as const).map((side) => (
            <NumberField key={side} label={t(side)} value={clip.crop[side] * 100}
              min={0} max={95} step={1} slider suffix="%"
              change={(value) => set({ crop: { ...clip.crop, [side]: value / 100 } }, side)} />
          ))}
        </details>}
        {source && source.type !== "image" && <details open>
          <summary>{t("sourceAudio")}</summary>
          {property("gain", 0, 200)}
          <div className={styles.row}>
            <Tool name={clip.muted ? "volumeOff" : "volume"} active={clip.muted} text
              label={t(clip.muted ? "unmute" : "mute", { track: t("audio") })} onClick={() => set({ muted: !clip.muted })} />
            {clip.trackId.startsWith("V") && source.type === "video" && (
              <Tool name="audio" text label={t("extractAudio")} onClick={() => command("extractAudio")} />
            )}
          </div>
        </details>}
        {clip.trackId !== "C1" && <details open>
          <summary>{t("fades")}</summary>
          <NumberField label={t("fadeIn")} max={(clip.durationMs - clip.fadeOutMs) / 1000} value={clip.fadeInMs / 1000}
            change={(value) => set({ fadeInMs: Math.round(value * 1000), startLevel: 0, peakLevel: 1 })} />
          <NumberField label={t("fadeOut")} max={(clip.durationMs - clip.fadeInMs) / 1000} value={clip.fadeOutMs / 1000}
            change={(value) => set({ fadeOutMs: Math.round(value * 1000), endLevel: 0, peakLevel: 1 })} />
        </details>}
        </>}
      </fieldset>
    </>
  );
}
