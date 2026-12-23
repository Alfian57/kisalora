import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { geometry, isTitleTrack, type Clip, type Composition } from "@/modules/timeline/composition";
import { clamp, endMs, locked } from "@/modules/timeline/editing";
import { evaluateClipMotion, upsertKeyframe } from "@/modules/timeline/motion";
import { textLayout } from "@/modules/timeline/text";
import type { Media } from "@/modules/timeline/assembly";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

type Mode = "move" | "scale" | "rotate";
type Drag = {
  mode: Mode;
  clip: Clip;
  startX: number;
  startY: number;
  centerX: number;
  centerY: number;
  startDist: number;
  startAngle: number;
};

type Rect = { left: number; top: number; width: number; height: number };

function containedRect(containerW: number, containerH: number, aspectW: number, aspectH: number): Rect {
  if (!containerW || !containerH) return { left: 0, top: 0, width: 0, height: 0 };
  const scale = Math.min(containerW / aspectW, containerH / aspectH);
  const width = aspectW * scale;
  const height = aspectH * scale;
  return { left: (containerW - width) / 2, top: (containerH - height) / 2, width, height };
}

function visibleLayersAt(data: Composition, timeMs: number): Clip[] {
  const hidden = new Set(data.tracks.filter((track) => track.hidden).map((track) => track.id));
  const rank = (clip: Clip) => (isTitleTrack(clip.trackId) ? 10 : 0) + Number(clip.trackId[1]);
  return data.clips
    .filter((clip) => (clip.trackId.startsWith("V") || isTitleTrack(clip.trackId))
      && !hidden.has(clip.trackId) && clip.startMs <= timeMs && endMs(clip) > timeMs)
    .sort((a, b) => rank(b) - rank(a));
}

function layerBox(clip: Clip, timeMs: number, ax: number, ay: number, width: number, height: number) {
  const pose = evaluateClipMotion(clip, timeMs - clip.startMs);
  if (isTitleTrack(clip.trackId)) {
    const layout = textLayout(clip.text, clip.textStyle, width, height, "title");
    return {
      scaledWidth: Math.max(24, Math.round(layout.blockWidth * pose.scale)),
      scaledHeight: Math.max(20, Math.round(layout.blockHeight * pose.scale)),
      centerX: Math.round(width * (0.5 + pose.x)),
      centerY: Math.round(height * (0.5 + pose.y)),
      rotation: pose.rotation,
      pose,
    };
  }
  return { ...geometry({ ...clip, ...pose }, ax * 100, ay * 100, width, height), rotation: pose.rotation, pose };
}

export function CanvasOverlay({ screenRef, data, media, player, active, canEdit, select, patch, onDoubleClick }: {
  screenRef: React.RefObject<HTMLDivElement | null>;
  data: Composition;
  media: Map<string, Media>;
  player: Player;
  active?: Clip;
  canEdit: boolean;
  select: (clip: Clip) => void;
  patch: (clip: Clip, values: Partial<Clip>, group?: string) => void;
  onDoubleClick?: () => void;
}) {
  const t = useTranslations("editor");
  const { time } = useCursor(player);
  const [box, setBox] = useState<Rect>({ left: 0, top: 0, width: 0, height: 0 });
  const [guides, setGuides] = useState({ x: false, y: false });
  const drag = useRef<Drag | null>(null);
  const [ax, ay] = data.aspectRatio.split(":").map(Number);

  useEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    const update = () => setBox(containedRect(el.clientWidth, el.clientHeight, ax, ay));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [screenRef, ax, ay]);

  const activeVisible = active && (active.trackId.startsWith("V") || isTitleTrack(active.trackId))
    && !data.tracks.find((track) => track.id === active.trackId)?.hidden
    && active.startMs <= time && endMs(active) > time ? active : undefined;
  const editable = !!activeVisible && canEdit && !locked(data, activeVisible.trackId);

  const clipBox = activeVisible && box.width > 0
    ? layerBox(activeVisible, time, ax, ay, box.width, box.height)
    : null;

  function applyPoseUpdate(clip: Clip, values: Partial<Pick<Clip, "x" | "y" | "scale" | "rotation">>, group: string) {
    if (clip.keyframes.length) {
      const nextKf = upsertKeyframe(clip.keyframes, time - clip.startMs, values);
      patch(clip, { keyframes: nextKf }, group);
    } else {
      patch(clip, values, group);
    }
  }

  function begin(event: PointerEvent<HTMLElement>, mode: Mode) {
    if (!editable || !activeVisible || !clipBox || event.button !== 0) return;
    event.stopPropagation();
    player.pause();
    const container = screenRef.current?.getBoundingClientRect();
    if (!container) return;
    const centerX = container.left + box.left + clipBox.centerX;
    const centerY = container.top + box.top + clipBox.centerY;
    const dx = event.clientX - centerX;
    const dy = event.clientY - centerY;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      mode, clip: activeVisible, startX: event.clientX, startY: event.clientY,
      centerX, centerY, startDist: Math.max(10, Math.hypot(dx, dy)),
      startAngle: Math.atan2(dy, dx),
    };
  }

  function onMove(event: PointerEvent<HTMLElement>) {
    const state = drag.current;
    if (!state || !box.width || !box.height) return;
    const basePose = evaluateClipMotion(state.clip, time - state.clip.startMs);
    if (state.mode === "move") {
      let x = clamp(basePose.x + (event.clientX - state.startX) / box.width, -2, 2);
      let y = clamp(basePose.y + (event.clientY - state.startY) / box.height, -2, 2);
      const snapX = !event.altKey && Math.abs(x) < 0.018;
      const snapY = !event.altKey && Math.abs(y) < 0.018;
      if (snapX) x = 0;
      if (snapY) y = 0;
      setGuides({ x: snapX, y: snapY });
      applyPoseUpdate(state.clip, { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) }, `${state.clip.id}:canvasMove`);
    } else if (state.mode === "scale") {
      const dist = Math.hypot(event.clientX - state.centerX, event.clientY - state.centerY);
      const nextScale = clamp(basePose.scale * (dist / state.startDist), 0.05, 4);
      applyPoseUpdate(state.clip, { scale: Number(nextScale.toFixed(3)) }, `${state.clip.id}:canvasScale`);
    } else {
      const angle = Math.atan2(event.clientY - state.centerY, event.clientX - state.centerX);
      let deg = basePose.rotation + (angle - state.startAngle) * 180 / Math.PI;
      deg = ((deg + 360) % 720) - 360;
      deg = clamp(deg, -360, 360);
      if (!event.altKey) {
        const snapped = Math.round(deg / 90) * 90;
        if (Math.abs(deg - snapped) < 4) deg = snapped;
      }
      applyPoseUpdate(state.clip, { rotation: Math.round(deg) }, `${state.clip.id}:canvasRotate`);
    }
  }

  function endDrag() {
    drag.current = null;
    setGuides({ x: false, y: false });
  }

  function pickAt(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !box.width || !box.height) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    for (const clip of visibleLayersAt(data, time)) {
      if (!isTitleTrack(clip.trackId) && !media.has(clip.assetId ?? "")) continue;
      const g = layerBox(clip, time, ax, ay, box.width, box.height);
      const rad = -g.rotation * Math.PI / 180;
      const dx = px - g.centerX;
      const dy = py - g.centerY;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      if (Math.abs(lx) <= g.scaledWidth / 2 && Math.abs(ly) <= g.scaledHeight / 2) {
        select(clip);
        return;
      }
    }
  }

  if (!box.width || !data.clips.length) return null;
  return (
    <div className={styles.canvasOverlay}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      onPointerDown={pickAt} onDoubleClick={onDoubleClick}>
      {guides.x && <div className={styles.guideV} aria-hidden="true" />}
      {guides.y && <div className={styles.guideH} aria-hidden="true" />}
      {clipBox && editable && activeVisible && (
        <div className={styles.transformBox}
          style={{
            left: clipBox.centerX,
            top: clipBox.centerY,
            width: clipBox.scaledWidth,
            height: clipBox.scaledHeight,
            transform: `translate(-50%, -50%) rotate(${clipBox.rotation}deg)`,
          }}
          onPointerDown={(event) => begin(event, "move")}
          onPointerMove={onMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}>
          {(["nw", "ne", "sw", "se"] as const).map((corner) => (
            <button key={corner} type="button" className={styles.scaleHandle} data-corner={corner}
              aria-label={t("scale")}
              onPointerDown={(event) => begin(event, "scale")}
              onPointerMove={onMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag} />
          ))}
          <button type="button" className={styles.rotateHandle} aria-label={t("rotation")}
            onPointerDown={(event) => begin(event, "rotate")}
            onPointerMove={onMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag} />
        </div>
      )}
    </div>
  );
}
