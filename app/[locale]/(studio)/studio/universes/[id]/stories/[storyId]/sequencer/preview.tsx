import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { timecode } from "@/modules/timeline/editing";
import type { Clip, Composition } from "@/modules/timeline/composition";
import type { EditorData } from "./editor-types";
import { CanvasOverlay } from "./canvas-overlay";
import { Tool } from "./controls";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

export function Preview({ data, media, change, patch, canEdit, player, active, select, openMedia, build, boardReady, emptyHelp }: EditorData & {
  emptyHelp: string; player: Player; active?: Clip; select: (clip: Clip) => void;
  openMedia: () => void; build: () => void; boardReady: boolean;
}) {
  const t = useTranslations("editor");
  const canvas = useRef<HTMLCanvasElement>(null);
  const container = useRef<HTMLElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(540);
  const [volume, setVolume] = useState(1);
  const [retry, setRetry] = useState(0);
  const [maximized, setMaximized] = useState(false);
  const { playing, time, failed, loading, peak } = useCursor(player);
  const [x, y] = data.aspectRatio.split(":").map(Number);
  const width = Math.round(height * x / y / 2) * 2;

  useEffect(() => player.attach(canvas.current!), [player, retry]);
  useEffect(() => player.configure(data, media), [player, data, media, height, retry]);
  useEffect(() => player.setVolume(volume), [player, volume, retry]);
  useEffect(() => {
    const pauseHidden = () => { if (document.hidden) player.pause(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setMaximized(false); };
    document.addEventListener("visibilitychange", pauseHidden);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("visibilitychange", pauseHidden);
      document.removeEventListener("keydown", escape);
    };
  }, [player]);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (container.current?.requestFullscreen) {
      void container.current.requestFullscreen().catch(() => setMaximized(!maximized));
    } else setMaximized(!maximized);
  }

  return (
    <section ref={container} aria-label={t("preview")} className={styles.preview} data-max={maximized}>
      <header className={styles.row}>
        <h2 className={styles.sectionTitle}><Icon name="video" size={16} />{t("preview")}</h2>
        <span className={styles.spacer} />
        <select aria-label={t("ratio")} value={data.aspectRatio} disabled={!canEdit}
          onChange={(event) => change({ ...data, aspectRatio: event.target.value as Composition["aspectRatio"] })}>
          {["16:9", "9:16", "1:1"].map((ratio) => <option key={ratio}>{ratio}</option>)}
        </select>
        <select aria-label={t("canvasBg")} value={data.background.mode} disabled={!canEdit}
          onChange={(event) => change({
            ...data,
            background: { ...data.background, mode: event.target.value as Composition["background"]["mode"] },
          })}>
          <option value="black">{t("bgBlack")}</option>
          <option value="blur">{t("bgBlur")}</option>
          <option value="color">{t("bgColor")}</option>
        </select>
        <select value={height} aria-label={t("quality")} onChange={(event) => setHeight(Number(event.target.value))}>
          {[360, 540, 720, 1080].map((h) => <option key={h} value={h}>{h}p</option>)}
        </select>
        <Tool name="expand" label={t("fullscreen")} onClick={toggleFullscreen} />
      </header>
      <div className={styles.screen} ref={screenRef}>
        <canvas ref={canvas} aria-label={t("preview")} width={width} height={height} onDoubleClick={toggleFullscreen} />
        <CanvasOverlay screenRef={screenRef} data={data} media={media} player={player}
          active={active} canEdit={canEdit} select={select} patch={patch} onDoubleClick={toggleFullscreen} />
        {!data.clips.length && <div className={styles.empty}>
          <Icon name="timeline" size={30} />
          <strong>{canEdit ? t("emptyTitle") : t("readOnly")}</strong>
          <p>{canEdit ? t("emptyHelp") : emptyHelp}</p>
          {canEdit && <div className={styles.row}>
            <Tool name="folder" label={t("media")} onClick={openMedia} text />
            {boardReady && <Tool name="layers" label={t("build")} onClick={build} text />}
          </div>}
        </div>}
        {loading && <span className={styles.loading} role="status">{t("pending")}</span>}
        {failed && <button className={styles.failure} onClick={() => { player.pause(); setRetry(retry + 1); }}>
          {t("previewError")} {t("retry")}
        </button>}
      </div>
      <div className={styles.transport}>
        <div className={styles.times}><b>{timecode(time)}</b><span> / {timecode(player.duration)}</span></div>
        <div className={styles.row}>
          <Tool name="stepBack" label={t("previous")} onClick={() => player.step(-1)} disabled={time === 0} />
          <Tool name={playing ? "pause" : "play"} label={playing ? t("pause") : t("play")}
            onClick={player.toggle} disabled={!data.clips.length} size={21} />
          <Tool name="stepForward" label={t("next")} onClick={() => player.step(1)} disabled={time >= player.duration} />
        </div>
        <div className={styles.speaker}>
          <Tool name={volume ? "volume" : "volumeOff"} label={t(volume ? "mute" : "unmute", { track: t("preview") })}
            onClick={() => setVolume(volume ? 0 : 1)} />
          <span>
            <input type="range" min={0} max={1} step={0.01} aria-label={t("gain")} value={volume}
              onChange={(event) => setVolume(event.target.valueAsNumber)} />
            <i style={{ width: `${Math.min(100, peak * 100)}%` }} />
          </span>
        </div>
      </div>
    </section>
  );
}
