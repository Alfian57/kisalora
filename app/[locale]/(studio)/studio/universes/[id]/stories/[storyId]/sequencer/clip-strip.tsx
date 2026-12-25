import { useEffect, useState, type MouseEventHandler, type PointerEventHandler } from "react";
import { useTranslations } from "next-intl";
import { Tooltip } from "@/app/studio-tooltip";
import type { Clip } from "@/modules/timeline/composition";
import type { Media } from "@/modules/timeline/assembly";
import { timecode } from "@/modules/timeline/editing";
import { hasActiveSpeedCurve } from "@/modules/timeline/speed";
import { contentUrl } from "./editor-types";
import { useFilmstrip } from "./filmstrip";
import { Thumbnail } from "./media-bin";
import styles from "./editor.module.css";

export function ClipStrip({
  clip, item, selected, primary, select, seekTo, draggable, scale, startDrag, onContextMenu, onFadeChange,
}: {
  clip: Clip;
  item?: Media;
  selected: boolean;
  primary: boolean;
  select: () => void;
  seekTo?: (timeMs: number) => void;
  draggable: boolean;
  scale: number;
  startDrag: PointerEventHandler<HTMLButtonElement>;
  onContextMenu?: MouseEventHandler<HTMLButtonElement>;
  onFadeChange?: (side: "in" | "out", ms: number) => void;
}) {
  const t = useTranslations("editor");
  const title = clip.isAdjustmentLayer
    ? t("adjustmentLayer")
    : clip.shape
      ? t(`shape_${clip.shape.kind}`)
      : (item?.name || clip.text || t("noSource"));
  const width = clip.durationMs * scale;
  const showVideo = item?.type === "video" && !clip.extractedAudio;
  const showWave = (item?.type === "audio" || clip.extractedAudio) && width > 25;
  const videoFrames = useFilmstrip(showVideo ? item.id : null, showVideo && width > 40);

  const tags: string[] = [];
  if (clip.freezeAtSourceMs !== null) tags.push(t("freezeTag"));
  if (clip.reversed) tags.push(t("reverseTag"));
  if (hasActiveSpeedCurve(clip.speedCurve)) tags.push(t("curveTag"));
  else if (Math.abs(clip.speed - 1) > 0.001) tags.push(`${clip.speed}×`);
  if (clip.effects.some((fx) => fx.enabled)) tags.push("FX");
  if (item?.mock) tags.push(t("mock"));
  const prefix = tags.length ? `${tags.join(" · ")} · ` : "";

  const fadeInPx = Math.min(width * 0.48, clip.fadeInMs * scale);
  const fadeOutPx = Math.min(width * 0.48, clip.fadeOutMs * scale);
  const canDragFade = draggable && primary && width > 44 && clip.trackId !== "C1" && !clip.isAdjustmentLayer && Boolean(onFadeChange);

  function dragFade(side: "in" | "out", startEvent: React.PointerEvent<HTMLSpanElement>) {
    if (!onFadeChange) return;
    startEvent.stopPropagation();
    const originX = startEvent.clientX;
    const initialMs = side === "in" ? clip.fadeInMs : clip.fadeOutMs;
    const maxMs = side === "in" ? clip.durationMs - clip.fadeOutMs : clip.durationMs - clip.fadeInMs;
    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - originX;
      const deltaMs = Math.round(((side === "in" ? dx : -dx)) / scale);
      const next = Math.max(0, Math.min(maxMs, initialMs + deltaMs));
      onFadeChange(side, next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <button
      type="button"
      className={styles.strip}
      aria-pressed={selected}
      data-primary={primary || undefined}
      data-disabled-clip={clip.disabled || undefined}
      data-adjustment={clip.isAdjustmentLayer || undefined}
      data-grouped={clip.groupId ? "true" : undefined}
      aria-label={`${clip.trackId} · ${title} · ${timecode(clip.startMs)}`}
      style={{ left: clip.startMs * scale, width: Math.max(3, width) }}
      onPointerDown={startDrag}
      onContextMenu={onContextMenu}
      onClick={(event) => { if (!event.detail) select(); }}
    >
      {clip.labelColor && (
        <span className={styles.labelBar} style={{ backgroundColor: clip.labelColor }} aria-hidden="true" />
      )}
      {item?.type === "image" && width > 35 && <div className={styles.filmstrip}
        style={{ backgroundImage: `url("${contentUrl(item.id)}")` }} />}
      {showVideo && width > 35 && (videoFrames?.frames.length
        ? <VideoFilmstrip clip={clip} frames={videoFrames.frames} durationMs={videoFrames.durationMs} width={width} />
        : <Thumbnail item={item} sourceMs={clip.sourceMs} />)}
      {showWave && item && <Waveform clip={clip} item={item} />}
      {(fadeInPx > 2 || fadeOutPx > 2) && (
        <svg className={styles.fadeOverlay} viewBox={`0 0 ${Math.max(1, width)} 40`} preserveAspectRatio="none" aria-hidden="true">
          {fadeInPx > 2 && <polygon points={`0,0 ${fadeInPx},0 0,40`} fill="rgba(16,20,20,0.55)" />}
          {fadeOutPx > 2 && <polygon points={`${width - fadeOutPx},0 ${width},0 ${width},40`} fill="rgba(16,20,20,0.55)" />}
        </svg>
      )}
      {clip.keyframes.length > 0 && width > 18 && clip.keyframes.map((kf) => (
        <Tooltip key={kf.id} content={`◆ ${timecode(kf.timeMs)}`}>
          <span
            className={styles.kfDiamond}
            style={{ left: `${Math.min(98, Math.max(2, (kf.timeMs / clip.durationMs) * 100))}%` }}
            onPointerDown={(event) => {
              event.stopPropagation();
              select();
              seekTo?.(clip.startMs + kf.timeMs);
            }}
          />
        </Tooltip>
      ))}
      {canDragFade && (
        <>
          <Tooltip content={t("fadeIn")}>
            <span
              className={styles.fadeHandle}
              data-side="in"
              style={{ left: Math.max(6, Math.min(width - 14, fadeInPx)) }}
              onPointerDown={(e) => dragFade("in", e)}
            />
          </Tooltip>
          <Tooltip content={t("fadeOut")}>
            <span
              className={styles.fadeHandle}
              data-side="out"
              style={{ right: Math.max(6, Math.min(width - 14, fadeOutPx)) }}
              onPointerDown={(e) => dragFade("out", e)}
            />
          </Tooltip>
        </>
      )}
      <span>{prefix}{title}</span>
      {draggable && primary && width > 18 && <>
        <i data-edge="left" />
        <i data-edge="right" />
      </>}
    </button>
  );
}

function VideoFilmstrip({ clip, frames, durationMs, width }: {
  clip: Clip; frames: readonly string[]; durationMs: number; width: number;
}) {
  const tileWidth = 64;
  const slots = Math.max(1, Math.min(24, Math.ceil(width / tileWidth)));
  const total = Math.max(1, durationMs);
  return (
    <div className={styles.videoStrip} aria-hidden="true">
      {Array.from({ length: slots }, (_, index) => {
        const sampleMs = clip.sourceMs + ((index + 0.5) / slots) * clip.durationMs * clip.speed;
        const ratio = Math.min(0.999, Math.max(0, sampleMs / total));
        const src = frames[Math.floor(ratio * frames.length)] ?? frames[0];
        return <div key={index} style={{ backgroundImage: `url("${src}")` }} />;
      })}
    </div>
  );
}

const waveforms = new Map<string, number[]>();
function Waveform({ clip, item }: { clip: Clip; item: Media }) {
  const [peaks, setPeaks] = useState<number[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    async function decode() {
      const cached = waveforms.get(item.id);
      if (cached) return setPeaks(cached);
      const response = await fetch(contentUrl(item.id), { signal: controller.signal });
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      const context = new OfflineAudioContext(1, 1, 8000);
      const audio = await context.decodeAudioData(bytes);
      const samples = audio.getChannelData(0);
      const chunk = Math.ceil(samples.length / 1000);
      const result: number[] = [];
      for (let start = 0; start < samples.length; start += chunk) {
        let peak = 0;
        for (let index = start; index < Math.min(samples.length, start + chunk); ++index) {
          peak = Math.max(peak, Math.abs(samples[index]));
        }
        result.push(peak);
      }
      if (waveforms.size >= 48) waveforms.delete(waveforms.keys().next().value ?? "");
      waveforms.set(item.id, result);
      if (!controller.signal.aborted) setPeaks(result);
    }
    void decode().catch(() => undefined);
    return () => controller.abort();
  }, [item.id]);

  if (!item.durationMs || !peaks.length) return null;
  const unit = peaks.length / item.durationMs;
  const data = peaks.slice(Math.floor(clip.sourceMs * unit), Math.ceil((clip.sourceMs + clip.durationMs * clip.speed) * unit));
  return <svg aria-hidden="true" viewBox={`0 0 ${data.length} 20`} preserveAspectRatio="none">
    <path stroke="currentColor" d={data.map((p, i) => `M${i} ${10 - p * 9}V${10 + p * 9}`).join(" ")} />
  </svg>;
}
