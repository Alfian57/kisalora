import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Media } from "@/modules/timeline/assembly";
import { sliceComposition, type Composition, type TimeRange } from "@/modules/timeline/composition";
import { timecode } from "@/modules/timeline/editing";
import { Tool } from "./controls";
import { Player, useCursor } from "./player";
import styles from "./editor.module.css";

export function RangePreview({ data, media, range, watermark = false }: {
  data: Composition;
  media: Map<string, Media>;
  range: TimeRange;
  watermark?: boolean;
}) {
  const t = useTranslations("editor");
  const { startMs, endMs } = range;
  const cut = useMemo(() => sliceComposition(data, { startMs, endMs }), [data, startMs, endMs]);
  const [player] = useState(() => new Player(cut, 0));
  const canvas = useRef<HTMLCanvasElement>(null);
  const [retry, setRetry] = useState(0);
  const { time, playing, failed } = useCursor(player);
  const [w, h] = data.aspectRatio.split(":").map(Number);
  const length = endMs - startMs;
  useEffect(() => player.attach(canvas.current!), [player, retry]);
  useEffect(() => {
    player.setWatermark(watermark);
    player.configure(cut, media, length);
  }, [player, cut, media, length, watermark, retry]);
  return (
    <section className={styles.exportPreview} aria-label={t("rangePreview")}>
      <canvas ref={canvas} width={Math.round(360 * w / h)} height={360} aria-label={t("rangePreview")} />
      <div className={styles.row}>
        <Tool label={t(playing ? "pause" : "play")} name={playing ? "pause" : "play"} onClick={player.toggle} />
        <input type="range" aria-label={t("seek")} min={0} max={length} step={1} value={time}
          onChange={(event) => player.seek(event.currentTarget.valueAsNumber)} />
        <output>{timecode(startMs + time, true, data.fps)}</output>
      </div>
      {failed && <button onClick={() => { player.pause(); setRetry(retry + 1); }}>{t("previewError")} {t("retry")}</button>}
    </section>
  );
}
