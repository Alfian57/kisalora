import { useEffect, useState, type PointerEventHandler } from "react";
import { useTranslations } from "next-intl";
import type { Clip } from "@/modules/timeline/composition";
import type { Media } from "@/modules/timeline/assembly";
import { timecode } from "@/modules/timeline/editing";
import { contentUrl } from "./editor-types";
import { Thumbnail } from "./media-bin";
import styles from "./editor.module.css";

export function ClipStrip({ clip, item, selected, select, draggable, scale, startDrag }: {
  clip: Clip; item?: Media; selected: boolean; select: () => void;
  draggable: boolean; scale: number; startDrag: PointerEventHandler<HTMLButtonElement>;
}) {
  const t = useTranslations("editor");
  const title = item?.name || clip.text || t("noSource");
  const width = clip.durationMs * scale;
  return (
    <button type="button" className={styles.strip} aria-pressed={selected}
      aria-label={`${clip.trackId} · ${title} · ${timecode(clip.startMs)}`}
      title={`${title} · ${timecode(clip.durationMs)}`}
      style={{ left: clip.startMs * scale, width: Math.max(3, width) }}
      onPointerDown={startDrag} onClick={(event) => { if (!event.detail) select(); }}>
      {item?.type === "image" && width > 35 && <div className={styles.filmstrip}
        style={{ backgroundImage: `url("${contentUrl(item.id)}")` }} />}
      {item?.type === "video" && width > 35 && <Thumbnail item={item} sourceMs={clip.sourceMs} />}
      {item?.type === "audio" && width > 25 && <Waveform clip={clip} item={item} />}
      <span>{item?.mock && `${t("mock")} · `}{title}</span>
      {draggable && selected && width > 18 && <>
        <i data-edge="left" />
        <i data-edge="right" />
      </>}
    </button>
  );
}

// Decode only visible audio clips at low sample rate and retain a small set of
// peaks per asset. No audio is copied to persistent browser storage.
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
    // A waveform is optional when the platform cannot decode this codec.
    void decode().catch(() => undefined);
    return () => controller.abort();
  }, [item.id]);

  if (!item.durationMs || !peaks.length) return null;
  const unit = peaks.length / item.durationMs;
  const data = peaks.slice(Math.floor(clip.sourceMs * unit), Math.ceil((clip.sourceMs + clip.durationMs) * unit));
  return <svg aria-hidden="true" viewBox={`0 0 ${data.length} 20`} preserveAspectRatio="none">
    <path stroke="currentColor" d={data.map((p, i) => `M${i} ${10 - p * 9}V${10 + p * 9}`).join(" ")} />
  </svg>;
}
