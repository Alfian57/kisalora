import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { notifyError } from "@/lib/ui/toast";
import { durationMs, trackIds, type Clip, type TrackId } from "@/modules/timeline/composition";
import { clamp, endMs, fits, locked, onTrack, snapTime, trim } from "@/modules/timeline/editing";
import type { Media } from "@/modules/timeline/assembly";
import { Icon } from "@/app/studio-icon";
import { Tool } from "./controls";
import { ClipStrip } from "./clip-strip";
import { TrackMute } from "./inspector";
import type { Command, EditorData } from "./editor-types";
import type { Player } from "./player";
import { Playhead, Ruler } from "./ruler";
import styles from "./editor.module.css";

type Gesture = { clip: Clip; x: number; scroll: number; y: number; side?: string };
const compact = new Set<TrackId>(["C1", "V1", "V2", "A1", "A2"]);

export function Timeline({ storyTitle, data, canEdit, patchTrack, media, player, active, select, patch, command, add, caption }: EditorData & {
  storyTitle: string; player: Player; active?: Clip; select: (clip: Clip) => void; command: (command: Command) => void;
  add: (item: Media, trackId: TrackId, at: number) => void; caption: () => void;
}) {
  const t = useTranslations("editor");
  const container = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<Clip>();
  const [snap, setSnap] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [scale, setScale] = useState(0.06);
  const [offset, setOffset] = useState(0);
  const [width, setWidth] = useState(1000);
  const duration = durationMs(data);
  const readOnly = !canEdit || !active || locked(data, active.trackId);
  const fitScale = Math.min(0.4, (width - 12) / Math.max(1000, duration));
  const zoom = (factor: number) => {
    const next = clamp(factor, 0.000005, 0.4);
    const x = player.snapshot().time * next;
    setScale(next);
    requestAnimationFrame(() => {
      if (container.current) container.current.scrollLeft = Math.max(0, x - width / 2);
    });
  };
  useEffect(() => {
    const area = container.current!;
    const observer = new ResizeObserver(() => {
      const header = area.querySelector<HTMLElement>("[data-track-label]");
      setWidth(Math.max(100, area.clientWidth - (header?.clientWidth ?? 120)));
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!active) return;
    const area = container.current!;
    const x = active.startMs * scale;
    if (x < area.scrollLeft || x > area.scrollLeft + width - 10) area.scrollLeft = Math.max(0, x - width / 4);
  }, [active, scale, width]);

  function startDrag(event: PointerEvent<HTMLButtonElement>, clip: Clip) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const area = container.current!;
    player.pause();
    area.setPointerCapture(event.pointerId);
    gesture.current = { clip, x: event.clientX, y: event.clientY, scroll: area.scrollLeft,
      side: (event.target as HTMLElement).dataset.edge };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const state = gesture.current;
    if (!state) return;
    const { clip, x, y, side } = state;
    if (!canEdit || locked(data, clip.trackId)) return;
    if (!drag && Math.hypot(event.clientX - x, event.clientY - y) < 3) return;
    const area = event.currentTarget;
    const rect = area.getBoundingClientRect();
    const header = area.querySelector<HTMLElement>("[data-track-label]")?.offsetWidth ?? 0;
    if (event.clientX >= rect.right - 24) area.scrollBy({ left: 14 });
    else if (event.clientX <= rect.left + header + 24) area.scrollBy({ left: -14 });
    const delta = Math.round((event.clientX - x + event.currentTarget.scrollLeft - state.scroll) / scale);
    const raw = (side === "right" ? endMs(clip) : clip.startMs) + delta;
    const at = snap && !event.altKey
      ? snapTime(data, raw, 7 / scale, player.snapshot().time, clip.id, side ? 0 : clip.durationMs)
      : Math.max(0, raw);
    if (side === "left" || side === "right") {
      setDrag(trim(clip, side, at, media.get(clip.assetId ?? "")));
    } else {
      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-track]")?.dataset.track;
      const trackId = trackIds.find((id) => id === lane && id[0] === clip.trackId[0]) ?? clip.trackId;
      setDrag({ ...clip, startMs: at, trackId });
    }
  }

  function endDrag() {
    const state = gesture.current;
    if (!state) return;
    gesture.current = null;
    if (!drag) select(state.clip);
    else if (fits(data, drag, media.get(drag.assetId ?? ""))) {
      patch(state.clip, drag);
      select(drag);
    } else notifyError(t("overlap"));
    setDrag(undefined);
  }

  const lanes = trackIds.filter((id) => expanded || compact.has(id) || data.clips.some((clip) => clip.trackId === id));
  const toolbar = (
    <div className={styles.editTools}>
      <h2 className={styles.sectionTitle}><Icon name="timeline" size={16} />{t("timeline")} <span className={styles.episodeName}>{storyTitle}</span></h2>
      <i />
      <Tool name="scissors" label={t("split")} disabled={readOnly} onClick={() => command("split")} />
      <Tool name="copy" label={t("duplicate")} disabled={readOnly} onClick={() => command("duplicate")} />
      <Tool name="trash" label={t("delete")} disabled={readOnly} onClick={() => command("delete")} />
      <Tool name="ripple" label={t("ripple")} disabled={readOnly} onClick={() => command("ripple")} />
      <Tool name="captions" label={t("addCaption")} disabled={!canEdit} onClick={caption} />
      <i />
      <Tool name="snap" label={t("snap")} active={snap} onClick={() => setSnap(!snap)} />
      <Tool name="layers" label={t("allTracks")} active={expanded} onClick={() => setExpanded(!expanded)} />
      <span className={styles.spacer} />
      <Tool name="fit" label={t("fit")} onClick={() => zoom(fitScale)} />
      <Tool name="zoomOut" label={t("zoomOut")} onClick={() => zoom(scale / 1.5)} />
      <input type="range" min={-12.2} max={-0.916} step={0.01} value={Math.log(scale)} aria-label={t("zoom")}
        onChange={(event) => zoom(Math.exp(event.target.valueAsNumber))} />
      <Tool name="zoomIn" label={t("zoomIn")} onClick={() => zoom(scale * 1.5)} />
    </div>
  );

  return (
    <section className={styles.timeline} aria-label={t("timeline")}>
      {toolbar}
      <div className={styles.scroller} ref={container} onScroll={(event) => setOffset(event.currentTarget.scrollLeft)}
        onPointerMove={move} onPointerUp={endDrag}
        onPointerCancel={() => { gesture.current = null; setDrag(undefined); }}>
        <div className={styles.lanes} style={{ width: `calc(var(--head) + ${Math.max(width, (duration + 3000) * scale)}px)` }}>
          <Ruler player={player} scale={scale} offset={offset} width={width} />
          {lanes.map((id) => {
            const track = data.tracks.find((entry) => entry.id === id)!;
            const visible = onTrack(data, id).filter((clip) => endMs(clip) * scale > offset - 90 && clip.startMs * scale < offset + width + 90);
            return (
              <div className={styles.lane} key={id} data-track={id} data-type={id[0]} data-locked={track.locked}>
                <div className={styles.trackLabel} data-track-label>
                  <strong>{id}</strong>
                  <Tool name={track.locked ? "lock" : "unlock"} active={track.locked}
                    size={13} label={t(track.locked ? "unlock" : "lock", { track: id })} disabled={!canEdit}
                    onClick={() => patchTrack(track, { locked: !track.locked })} />
                  {!id.startsWith("A") && <Tool name={track.hidden ? "eyeOff" : "eye"} active={track.hidden}
                    size={14} label={t(track.hidden ? "show" : "hide", { track: id })} disabled={!canEdit}
                    onClick={() => patchTrack(track, { hidden: !track.hidden })} />}
                  {id !== "C1" && <TrackMute track={track} patchTrack={patchTrack} disabled={!canEdit} />}
                </div>
                <div className={styles.laneContent} onPointerDown={(event) => {
                  player.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / scale);
                }} onDragOver={(event) => {
                  if (canEdit && !track.locked) event.preventDefault();
                }} onDrop={(event) => {
                  event.preventDefault();
                  const item = media.get(event.dataTransfer.getData("application/x-kisalora-asset"));
                  const time = Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left) / scale);
                  if (item) add(item, id, snap ? snapTime(data, time, 7 / scale, player.snapshot().time) : time);
                }}>
                  {!data.clips.length && id === "V1" && <span>{t("emptyTrack")}</span>}
                  {visible.map((clip) => (
                    <ClipStrip key={clip.id} clip={clip} selected={active?.id === clip.id} item={media.get(clip.assetId ?? "")}
                      scale={scale} draggable={!track.locked && canEdit} select={() => select(clip)}
                      startDrag={(event) => startDrag(event, clip)} />
                  ))}
                  {drag?.trackId === id && <div className={styles.ghost} style={{ left: drag.startMs * scale, width: drag.durationMs * scale }}
                    data-valid={fits(data, drag, media.get(drag.assetId ?? ""))} />}
                </div>
              </div>
            );
          })}
          <Playhead player={player} container={container} scale={scale} />
        </div>
      </div>
    </section>
  );
}
