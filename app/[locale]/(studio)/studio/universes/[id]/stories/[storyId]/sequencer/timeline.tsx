import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError } from "@/lib/ui/toast";
import { durationMs, isTextTrack, trackIds, type Clip, type Track, type TrackId } from "@/modules/timeline/composition";
import { clamp, endMs, fits, locked, moveClips, onTrack, removeMarker, snapTime, trim } from "@/modules/timeline/editing";
import type { Media } from "@/modules/timeline/assembly";
import { Tool } from "./controls";
import { ClipStrip } from "./clip-strip";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { TrackMute, TrackSolo } from "./inspector";
import { marqueeSelection, type SelectionState } from "./selection";
import { buildClipMenu, buildTrackMenu } from "./timeline-menu";
import type { Command, EditorData } from "./editor-types";
import type { Player } from "./player";
import { Playhead, Ruler } from "./ruler";
import styles from "./editor.module.css";

type ClipGesture = { kind: "clip"; clip: Clip; clips: Clip[]; x: number; y: number; scroll: number; side?: string; collapseOnClick: boolean };
type MarqueeGesture = { kind: "marquee"; startX: number; startY: number; clientX: number; clientY: number; active: boolean };
type Gesture = ClipGesture | MarqueeGesture;
type DragPreview = { clips: Clip[]; valid: boolean };
type MarqueeRect = { left: number; top: number; width: number; height: number };
type MenuState = { x: number; y: number; label: string; items: ContextMenuItem[] };
export type ZoomApi = { zoomIn: () => void; zoomOut: () => void; fit: () => void };

const compact = new Set<TrackId>(["C1", "V1", "A1", "A2"]);

export function Timeline({
  storyTitle, data, canEdit, change, patch, patchTrack, media, player, active, selection, selectClip, setSelection,
  openTransition, commitMove, command, add, addTitle, caption, magnet, toggleMagnet, hasClipboard, zoomRef,
  toolMode, onSliceClipAt,
}: EditorData & {
  storyTitle: string;
  player: Player;
  active?: Clip;
  selection: SelectionState;
  selectClip: (clip: Clip, mode?: "single" | "toggle" | "range") => void;
  setSelection: (next: SelectionState) => void;
  openTransition: (clip: Clip) => void;
  commitMove: (clips: Clip[]) => void;
  command: (command: Command) => void;
  add: (item: Media, trackId: TrackId, at: number) => void;
  addTitle: () => void;
  caption: () => void;
  magnet: boolean;
  toggleMagnet: () => void;
  hasClipboard: boolean;
  zoomRef: RefObject<ZoomApi | null>;
  toolMode: "select" | "razor";
  onSliceClipAt: (clip: Clip, ms: number) => void;
}) {
  const t = useTranslations("editor");
  const container = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<DragPreview>();
  const [marquee, setMarquee] = useState<MarqueeRect>();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [snap, setSnap] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [scale, setScale] = useState(0.06);
  const [offset, setOffset] = useState(0);
  const [width, setWidth] = useState(1000);
  const duration = durationMs(data);
  const selectedUnlocked = [...selection.ids].some((id) => {
    const clip = data.clips.find((entry) => entry.id === id);
    return !!clip && !locked(data, clip.trackId);
  });
  const readOnly = !canEdit || !selectedUnlocked;
  const singleReadOnly = !canEdit || !active || locked(data, active.trackId) || selection.ids.size > 1;
  const fitScale = Math.min(0.4, (width - 12) / Math.max(1000, duration));
  const hasGroupedSelection = [...selection.ids].some((id) => Boolean(data.clips.find((c) => c.id === id)?.groupId));

  const zoom = useCallback((factor: number, anchorX?: number) => {
    const next = clamp(factor, 0.000005, 0.4);
    const area = container.current;
    const head = area?.querySelector<HTMLElement>("[data-track-label]")?.clientWidth ?? 120;
    const viewportX = anchorX !== undefined && area ? anchorX - area.getBoundingClientRect().left - head : width / 2;
    const anchorMs = anchorX !== undefined && area
      ? Math.max(0, (area.scrollLeft + viewportX) / scale)
      : player.snapshot().time;
    setScale(next);
    requestAnimationFrame(() => {
      if (container.current) container.current.scrollLeft = Math.max(0, anchorMs * next - viewportX);
    });
  }, [player, scale, width]);

  useEffect(() => {
    zoomRef.current = { zoomIn: () => zoom(scale * 1.5), zoomOut: () => zoom(scale / 1.5), fit: () => zoom(fitScale) };
  }, [zoomRef, zoom, scale, fitScale]);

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
    const area = container.current;
    if (!area) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoom(scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2), event.clientX);
      } else if (event.shiftKey && event.deltaY) {
        event.preventDefault();
        area.scrollLeft += event.deltaY;
      }
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, [scale, zoom]);

  useEffect(() => {
    if (!active) return;
    const area = container.current!;
    const x = active.startMs * scale;
    if (x < area.scrollLeft || x > area.scrollLeft + width - 10) area.scrollLeft = Math.max(0, x - width / 4);
  }, [active, scale, width]);

  const lanes = trackIds.filter((id) => expanded || compact.has(id) || data.clips.some((clip) => clip.trackId === id));

  function startClipDrag(event: PointerEvent<HTMLButtonElement>, clip: Clip) {
    if (event.button !== 0) return;
    event.stopPropagation();
    setMenu(null);
    if (toolMode === "razor" && canEdit && !locked(data, clip.trackId)) {
      const laneEl = event.currentTarget.parentElement;
      if (laneEl) {
        const rawMs = Math.round((event.clientX - laneEl.getBoundingClientRect().left) / scale);
        const atMs = snap && !event.altKey ? snapTime(data, rawMs, 7 / scale, player.snapshot().time, clip.id, 0) : rawMs;
        onSliceClipAt(clip, atMs);
      }
      return;
    }
    if (event.metaKey || event.ctrlKey) { selectClip(clip, "toggle"); return; }
    if (event.shiftKey) { selectClip(clip, "range"); return; }
    const alreadyInMulti = selection.ids.has(clip.id) && selection.ids.size > 1;
    const side = (event.target as HTMLElement).dataset.edge;
    if (!alreadyInMulti || side) selectClip(clip, "single");
    const group = alreadyInMulti && !side
      ? data.clips.filter((entry) => selection.ids.has(entry.id) && !locked(data, entry.trackId))
      : clip.groupId && !side
        ? data.clips.filter((entry) => entry.groupId === clip.groupId && !locked(data, entry.trackId))
        : [clip];
    const area = container.current!;
    player.pause();
    area.setPointerCapture(event.pointerId);
    gesture.current = {
      kind: "clip", clip, clips: group, x: event.clientX, y: event.clientY,
      scroll: area.scrollLeft, side, collapseOnClick: alreadyInMulti && !side,
    };
  }

  function startLanePointer(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    setMenu(null);
    const lanesEl = lanesRef.current;
    const area = container.current;
    if (!lanesEl || !area) return;
    const rect = lanesEl.getBoundingClientRect();
    area.setPointerCapture(event.pointerId);
    gesture.current = {
      kind: "marquee", startX: event.clientX - rect.left, startY: event.clientY - rect.top,
      clientX: event.clientX, clientY: event.clientY, active: false,
    };
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const state = gesture.current;
    if (!state) return;
    const area = event.currentTarget;
    if (state.kind === "marquee") {
      if (!state.active && Math.hypot(event.clientX - state.clientX, event.clientY - state.clientY) < 4) return;
      state.active = true;
      const lanesEl = lanesRef.current;
      if (!lanesEl) return;
      const rect = lanesEl.getBoundingClientRect();
      const head = area.querySelector<HTMLElement>("[data-track-label]")?.offsetWidth ?? 120;
      const curX = event.clientX - rect.left;
      const curY = event.clientY - rect.top;
      const left = Math.max(head, Math.min(state.startX, curX));
      const right = Math.max(head, Math.max(state.startX, curX));
      const top = Math.max(26, Math.min(state.startY, curY));
      const bottom = Math.max(26, Math.max(state.startY, curY));
      setMarquee({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) });
      const hitTracks: TrackId[] = [];
      lanesEl.querySelectorAll<HTMLElement>("[data-track]").forEach((el) => {
        const laneRect = el.getBoundingClientRect();
        const laneTop = laneRect.top - rect.top;
        const laneBottom = laneRect.bottom - rect.top;
        if (laneBottom > top && laneTop < bottom) hitTracks.push(el.dataset.track as TrackId);
      });
      setSelection(marqueeSelection(data, hitTracks, (left - head) / scale, (right - head) / scale));
      return;
    }

    const { clip, clips, x, y, side } = state;
    if (!canEdit || locked(data, clip.trackId)) return;
    if (!drag && Math.hypot(event.clientX - x, event.clientY - y) < 3) return;
    const rect = area.getBoundingClientRect();
    const header = area.querySelector<HTMLElement>("[data-track-label]")?.offsetWidth ?? 0;
    if (event.clientX >= rect.right - 24) area.scrollBy({ left: 14 });
    else if (event.clientX <= rect.left + header + 24) area.scrollBy({ left: -14 });
    const delta = Math.round((event.clientX - x + area.scrollLeft - state.scroll) / scale);
    if (side === "left" || side === "right") {
      const raw = (side === "right" ? endMs(clip) : clip.startMs) + delta;
      const at = snap && !event.altKey
        ? snapTime(data, raw, 7 / scale, player.snapshot().time, clip.id, 0) : Math.max(0, raw);
      const trimmed = trim(clip, side, at, media.get(clip.assetId ?? ""));
      setDrag({ clips: [trimmed], valid: fits(data, trimmed, media.get(trimmed.assetId ?? "")) });
      return;
    }
    const rawStart = clip.startMs + delta;
    const ignore = clips.length === 1 ? clip.id : undefined;
    const snapped = snap && !event.altKey && clips.length === 1
      ? snapTime(data, rawStart, 7 / scale, player.snapshot().time, ignore, clip.durationMs)
      : Math.max(0, rawStart);
    const targetTracks = new Map<string, TrackId>();
    if (clips.length === 1) {
      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-track]")?.dataset.track;
      const trackId = trackIds.find((id) => id === lane && id[0] === clip.trackId[0]) ?? clip.trackId;
      targetTracks.set(clip.id, trackId);
    }
    setDrag(moveClips(data, clips, snapped - clip.startMs, targetTracks, media));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const state = gesture.current;
    if (!state) return;
    gesture.current = null;
    if (state.kind === "marquee") {
      if (!state.active) {
        const lanesEl = lanesRef.current;
        const head = event.currentTarget.querySelector<HTMLElement>("[data-track-label]")?.offsetWidth ?? 120;
        if (lanesEl) player.seek((event.clientX - lanesEl.getBoundingClientRect().left - head) / scale);
      }
      setMarquee(undefined);
      return;
    }
    if (!drag) {
      if (state.collapseOnClick) selectClip(state.clip, "single");
    } else if (drag.valid) {
      commitMove(drag.clips);
    } else notifyError(t("overlap"));
    setDrag(undefined);
  }

  function openClipMenu(event: MouseEvent<HTMLButtonElement>, clip: Clip) {
    event.preventDefault();
    event.stopPropagation();
    const inSel = selection.ids.has(clip.id);
    if (!inSel) selectClip(clip, "single");
    const count = inSel ? selection.ids.size : 1;
    const source = media.get(clip.assetId ?? "");
    setMenu({
      x: event.clientX, y: event.clientY, label: t("clipMenu"),
      items: buildClipMenu({
        t, clip, isVideo: source?.type === "video", selectedCount: count,
        canEdit, locked: locked(data, clip.trackId), hasClipboard, command,
      }),
    });
  }

  function openTrackMenu(event: MouseEvent<HTMLDivElement>, track: Track) {
    if ((event.target as Element).closest("button")) return;
    event.preventDefault();
    const clickTime = (event.clientX - event.currentTarget.getBoundingClientRect().left) / scale;
    player.seek(clickTime);
    setMenu({
      x: event.clientX, y: event.clientY, label: t("trackMenu"),
      items: buildTrackMenu({ t, track, canEdit, hasClipboard, command, addTitle, caption, patchTrack }),
    });
  }

  return (
    <section className={styles.timeline} aria-label={t("timeline")} data-tool={toolMode}>
      <div className={styles.editTools}>
        <h2 className={styles.sectionTitle}><Icon name="timeline" size={16} />{t("timeline")} <span className={styles.episodeName}>{storyTitle}</span></h2>
        <i />
        <Tool name="pointer" label={t("selectTool")} shortcut="V" active={toolMode === "select"} onClick={() => command("selectMode")} />
        <Tool name="blade" label={t("razorTool")} shortcut="B" active={toolMode === "razor"} disabled={!canEdit} onClick={() => command("razorMode")} />
        <i />
        <Tool name="scissors" label={t("split")} shortcut="S" disabled={!canEdit || (!!active && locked(data, active.trackId))} onClick={() => command("split")} />
        <Tool name="trimLeft" label={t("trimLeft")} shortcut="Q" disabled={singleReadOnly && !canEdit} onClick={() => command("trimLeft")} />
        <Tool name="trimRight" label={t("trimRight")} shortcut="W" disabled={singleReadOnly && !canEdit} onClick={() => command("trimRight")} />
        {expanded && (
          <>
            <Tool name="freeze" label={t("freezeFrame")} disabled={singleReadOnly || !active?.trackId.startsWith("V")} onClick={() => command("freezeFrame")} />
            <Tool name="reverse" label={t("reverseClip")} active={Boolean(active?.reversed)} disabled={singleReadOnly || !active?.assetId} onClick={() => command("reverse")} />
          </>
        )}
        <Tool name="copy" label={t("duplicate")} shortcut="Ctrl+D" disabled={readOnly} onClick={() => command("duplicate")} />
        <Tool name="trash" label={t("delete")} shortcut="Del" disabled={readOnly} onClick={() => command("delete")} />
        <Tool name="ripple" label={t("ripple")} shortcut="Shift+Del" disabled={readOnly} onClick={() => command("ripple")} />
        <i />
        {expanded && (
          <>
            <Tool name="group" label={t("groupClips")} shortcut="Ctrl+G" disabled={!canEdit || selection.ids.size < 2} onClick={() => command("group")} />
            <Tool name="ungroup" label={t("ungroupClips")} shortcut="Ctrl+Shift+G" disabled={!canEdit || !hasGroupedSelection} onClick={() => command("ungroup")} />
            <Tool name="marker" label={t("addMarker")} shortcut="M" disabled={!canEdit} onClick={() => command("addMarker")} />
            <Tool name="loop" label={t("setLoopIn")} shortcut="I" disabled={!canEdit} onClick={() => command("setLoopIn")} />
          </>
        )}
        <Tool name="text" label={t("addTitle")} disabled={!canEdit} onClick={addTitle} />
        <Tool name="captions" label={t("addCaption")} disabled={!canEdit} onClick={caption} />
        <i />
        <Tool name="snap" label={t("snap")} active={snap} onClick={() => setSnap(!snap)} />
        <Tool name="magnetTrack" label={t("magnet")} active={magnet} disabled={!canEdit} onClick={toggleMagnet} />
        <Tool
          name="layers"
          text
          label={expanded ? t("proMode") : t("simpleMode")}
          active={expanded}
          onClick={() => setExpanded(!expanded)}
        />
        {selection.ids.size > 1 && <span className={styles.selectionCount}>{t("selectedCount", { count: selection.ids.size })}</span>}
        <span className={styles.spacer} />
        <Tool name="fit" label={t("fit")} shortcut="Shift+Z" onClick={() => zoom(fitScale)} />
        <Tool name="zoomOut" label={t("zoomOut")} shortcut="-" onClick={() => zoom(scale / 1.5)} />
        <input type="range" min={-12.2} max={-0.916} step={0.01} value={Math.log(scale)} aria-label={t("zoom")}
          onChange={(event) => zoom(Math.exp(event.target.valueAsNumber))} />
        <Tool name="zoomIn" label={t("zoomIn")} shortcut="+" onClick={() => zoom(scale * 1.5)} />
      </div>
      <div className={styles.scroller} ref={container} onScroll={(event) => setOffset(event.currentTarget.scrollLeft)}
        onPointerMove={move} onPointerUp={endDrag}
        onPointerCancel={() => { gesture.current = null; setDrag(undefined); setMarquee(undefined); }}>
        <div className={styles.lanes} ref={lanesRef}
          style={{ width: `calc(var(--head) + ${Math.max(width, (duration + 3000) * scale)}px)` }}>
          <Ruler
            player={player}
            scale={scale}
            offset={offset}
            width={width}
            markers={data.markers}
            loopRange={data.loopRange}
            onRemoveMarker={canEdit ? (id) => change(removeMarker(data, id)) : undefined}
          />
          {lanes.map((id) => {
            const track = data.tracks.find((entry) => entry.id === id)!;
            const laneClips = onTrack(data, id);
            const visible = laneClips.filter((clip) => endMs(clip) * scale > offset - 90 && clip.startMs * scale < offset + width + 90);
            const junctions = id.startsWith("V") ? laneClips.slice(1).filter((clip, i) =>
              endMs(laneClips[i]) === clip.startMs && clip.startMs * scale > offset - 40 && clip.startMs * scale < offset + width + 40) : [];
            const ghosts = drag?.clips.filter((clip) => clip.trackId === id) ?? [];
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
                  {!isTextTrack(id) && (
                    <>
                      <TrackMute track={track} patchTrack={patchTrack} disabled={!canEdit} />
                      <TrackSolo track={track} patchTrack={patchTrack} disabled={!canEdit} />
                    </>
                  )}
                </div>
                <div className={styles.laneContent} onPointerDown={startLanePointer}
                  onContextMenu={(event) => openTrackMenu(event, track)}
                  onDragOver={(event) => { if (canEdit && !track.locked) event.preventDefault(); }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const item = media.get(event.dataTransfer.getData("application/x-kisalora-asset"));
                    const time = Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left) / scale);
                    if (item) add(item, id, snap ? snapTime(data, time, 7 / scale, player.snapshot().time) : time);
                  }}>
                  {!data.clips.length && id === "V1" && <span>{t("emptyTrack")}</span>}
                  {visible.map((clip) => (
                    <ClipStrip key={clip.id} clip={clip} selected={selection.ids.has(clip.id)} primary={active?.id === clip.id}
                      item={media.get(clip.assetId ?? "")} scale={scale} draggable={!track.locked && canEdit}
                      select={() => selectClip(clip, "single")} seekTo={(ms) => player.seek(ms)}
                      startDrag={(event) => startClipDrag(event, clip)}
                      onContextMenu={(event) => openClipMenu(event, clip)}
                      onFadeChange={canEdit && !track.locked ? (side, ms) => {
                        patch(clip, side === "in"
                          ? { fadeInMs: ms, startLevel: 0, peakLevel: 1 }
                          : { fadeOutMs: ms, endLevel: 0, peakLevel: 1 }, `${clip.id}:fade:${side}`);
                      } : undefined} />
                  ))}
                  {junctions.map((clip) => {
                    const hasTrans = clip.transitionIn.kind !== "none" && clip.transitionIn.durationMs > 0;
                    const tip = hasTrans ? `${t(`trans_${clip.transitionIn.kind}`)} · ${(clip.transitionIn.durationMs / 1000).toFixed(1)}s` : t("addTransition");
                    return (
                      <Tooltip key={`tr-${clip.id}`} content={tip} wrapDisabled>
                        <button type="button" className={styles.transBadge}
                          data-active={hasTrans || undefined}
                          style={{ left: clip.startMs * scale }}
                          aria-label={t("transition")}
                          disabled={!canEdit || track.locked}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => { event.stopPropagation(); openTransition(clip); }}>
                          {hasTrans ? "✦" : "+"}
                        </button>
                      </Tooltip>
                    );
                  })}
                  {ghosts.map((ghost) => (
                    <div key={ghost.id} className={styles.ghost}
                      style={{ left: ghost.startMs * scale, width: ghost.durationMs * scale }}
                      data-valid={drag?.valid} />
                  ))}
                </div>
              </div>
            );
          })}
          {marquee && <div className={styles.marquee} style={marquee} aria-hidden="true" />}
          <Playhead player={player} container={container} scale={scale} />
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} label={menu.label} items={menu.items} close={() => setMenu(null)} />}
    </section>
  );
}
