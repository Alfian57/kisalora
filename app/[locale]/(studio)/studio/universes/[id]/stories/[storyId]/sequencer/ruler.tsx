import { useEffect, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Tooltip } from "@/app/studio-tooltip";
import type { TimelineMarker, TimeRange } from "@/modules/timeline/composition";
import { timecode } from "@/modules/timeline/editing";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

type Window = { offset: number; width: number; scale: number };

export function Ruler({
  player, offset, width, scale, markers = [], loopRange = null, onRemoveMarker,
}: Window & {
  player: Player;
  markers?: readonly TimelineMarker[];
  loopRange?: TimeRange | null;
  onRemoveMarker?: (id: string) => void;
}) {
  const t = useTranslations("editor");
  const step = [100, 250, 500, 1000, 2000, 5000, 10000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000]
    .find((step) => step * scale >= 86) ?? 3600000;
  const start = Math.floor(offset / (step * scale)) * step;
  const ticks = Array.from({ length: Math.ceil(width / (step * scale)) + 2 }, (_, index) => start + step * index);
  return (
    <div className={styles.ruler}>
      <div className={styles.stamp}><Stamp player={player} /></div>
      <div aria-label={t("seek")} className={styles.ticks}
        onPointerDown={(event) => {
          if ((event.target as Element).closest("button")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          player.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / scale);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            player.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / scale);
          }
        }}>
        {loopRange && (
          <div
            className={styles.loopBar}
            style={{
              left: loopRange.startMs * scale,
              width: Math.max(4, (loopRange.endMs - loopRange.startMs) * scale),
            }}
            aria-hidden="true"
          />
        )}
        {ticks.map((tick) => (
          <span key={tick} style={{ left: tick * scale, width: step * scale }}>
            {timecode(tick, step < 1000, player.frameRate).slice(3)}
          </span>
        ))}
        {markers.map((marker) => (
          <Tooltip
            key={marker.id}
            content={`${marker.label || t("marker")} · ${timecode(marker.timeMs, true, player.frameRate)}`}
            description={onRemoveMarker ? t("markerRemoveHint") : undefined}
          >
            <button
              type="button"
              className={styles.markerPin}
              style={{ left: marker.timeMs * scale, backgroundColor: marker.color }}
              aria-label={`${marker.label || t("marker")} ${timecode(marker.timeMs, true, player.frameRate)}`}
              onClick={(event) => {
                event.stopPropagation();
                player.seek(marker.timeMs);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onRemoveMarker?.(marker.id);
              }}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

function Stamp({ player }: { player: Player }) {
  const { time } = useCursor(player);
  return timecode(time, true, player.frameRate);
}

export function Playhead({ player, scale, container }: {
  player: Player; scale: number; container: RefObject<HTMLDivElement | null>;
}) {
  const { time, playing } = useCursor(player);
  const x = time * scale;
  useEffect(() => {
    const viewport = container.current;
    if (!viewport || !playing) return;
    const head = viewport.querySelector("[data-track-label]")?.clientWidth ?? 120;
    const right = viewport.scrollLeft + viewport.clientWidth - head - 12;
    if (x > right || x < viewport.scrollLeft) viewport.scrollTo({ left: Math.max(0, x - 20) });
  }, [playing, x, container]);
  return <div className={styles.playhead} style={{ transform: `translateX(${x}px)` }} />;
}
