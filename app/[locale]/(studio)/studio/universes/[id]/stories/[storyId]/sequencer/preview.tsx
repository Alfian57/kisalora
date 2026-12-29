import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { aspectRatios, type Clip, type Composition } from "@/modules/timeline/composition";
import { timecode } from "@/modules/timeline/editing";
import type { EditorData } from "./editor-types";
import { CanvasOverlay, type SafeGuideMode } from "./canvas-overlay";
import { Tool } from "./controls";
import { useCursor, type Player } from "./player";
import styles from "./editor.module.css";

const GUIDE_MODES: readonly SafeGuideMode[] = ["off", "thirds", "safe", "social"];
const PREVIEW_ZOOMS = [0.5, 1, 1.5, 2] as const;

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
  const [safeGuide, setSafeGuide] = useState<SafeGuideMode>("off");
  const [previewZoom, setPreviewZoom] = useState(1);
  const { playing, time, failed, loading, peak, shuttleRate, loopEnabled } = useCursor(player);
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

  function cycleGuide() {
    const next = GUIDE_MODES[(GUIDE_MODES.indexOf(safeGuide) + 1) % GUIDE_MODES.length];
    setSafeGuide(next);
  }

  return (
    <section ref={container} aria-label={t("preview")} className={styles.preview} data-max={maximized}>
      <header className={styles.row}>
        <h2 className={styles.sectionTitle}><Icon name="video" size={16} />{t("preview")}</h2>
        <span className={styles.spacer} />
        <Tooltip content={t("ratio")}>
          <select aria-label={t("ratio")} value={data.aspectRatio} disabled={!canEdit}
            onChange={(event) => change({ ...data, aspectRatio: event.target.value as Composition["aspectRatio"] })}>
            {aspectRatios.map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
          </select>
        </Tooltip>
        <Tooltip content={t("fps")}>
          <select aria-label={t("fps")} value={data.fps ?? 30} disabled={!canEdit}
            onChange={(event) => change({ ...data, fps: Number(event.target.value) as 24 | 30 | 60 })}>
            {([24, 30, 60] as const).map((fps) => <option key={fps} value={fps}>{fps} fps</option>)}
          </select>
        </Tooltip>
        <Tooltip content={t("canvasBg")}>
          <select aria-label={t("canvasBg")} value={data.background.mode} disabled={!canEdit}
            onChange={(event) => change({
              ...data,
              background: { ...data.background, mode: event.target.value as Composition["background"]["mode"] },
            })}>
            <option value="black">{t("bgBlack")}</option>
            <option value="blur">{t("bgBlur")}</option>
            <option value="color">{t("bgColor")}</option>
          </select>
        </Tooltip>
        <Tooltip content={t("previewZoom")}>
          <select aria-label={t("previewZoom")} value={previewZoom}
            onChange={(event) => setPreviewZoom(Number(event.target.value))}>
            {PREVIEW_ZOOMS.map((z) => <option key={z} value={z}>{z === 1 ? t("zoomFit") : `${Math.round(z * 100)}%`}</option>)}
          </select>
        </Tooltip>
        <Tooltip content={t("quality")}>
          <select value={height} aria-label={t("quality")} onChange={(event) => setHeight(Number(event.target.value))}>
            {[360, 540, 720, 1080].map((h) => <option key={h} value={h}>{h}p</option>)}
          </select>
        </Tooltip>
        <Tool name="safeZone" label={t(`guide_${safeGuide}`)} active={safeGuide !== "off"} onClick={cycleGuide} />
        <Tool name="expand" label={t("fullscreen")} onClick={toggleFullscreen} />
      </header>
      <div className={styles.screen} ref={screenRef}>
        <canvas
          ref={canvas}
          aria-label={t("preview")}
          width={width}
          height={height}
          style={previewZoom !== 1 ? { transform: `scale(${previewZoom})` } : undefined}
          onDoubleClick={toggleFullscreen}
        />
        <CanvasOverlay screenRef={screenRef} data={data} media={media} player={player}
          active={active} canEdit={canEdit} select={select} patch={patch} onDoubleClick={toggleFullscreen}
          safeGuide={safeGuide} previewZoom={previewZoom} />
        {!data.clips.length && (
          <div className={styles.empty}>
            <StudioHubEmpty
              embedded
              headingLevel={3}
              icon="timeline"
              title={canEdit ? t("emptyTitle") : t("readOnly")}
              description={canEdit ? t("emptyHelp") : emptyHelp}
              action={canEdit ? (
                <div className={styles.row}>
                  <Tool name="folder" label={t("media")} onClick={openMedia} text />
                  {boardReady && <Tool name="layers" label={t("build")} onClick={build} text />}
                </div>
              ) : undefined}
            />
          </div>
        )}
        {loading && <span className={styles.loading} role="status">{t("pending")}</span>}
        {failed && <button className={styles.failure} onClick={() => { player.pause(); setRetry(retry + 1); }}>
          {t("previewError")} {t("retry")}
        </button>}
      </div>
      <div className={styles.transport}>
        <div className={styles.times}>
          <b>{timecode(time, true, data.fps)}</b>
          <span> / {timecode(player.duration, true, data.fps)}</span>
          {playing && shuttleRate !== 1 && <em className={styles.shuttleTag}> · {shuttleRate}×</em>}
        </div>
        <div className={styles.row}>
          <Tool name="stepBack" label={t("previous")} shortcut="←" onClick={() => player.step(-1)} disabled={time === 0} />
          <Tool name={playing ? "pause" : "play"} label={playing ? t("pause") : t("play")} shortcut="Space"
            onClick={player.toggle} disabled={!data.clips.length} size={21} />
          <Tool name="stepForward" label={t("next")} shortcut="→" onClick={() => player.step(1)} disabled={time >= player.duration} />
          <Tool name="loop" label={t("loopPlayback")} active={loopEnabled}
            onClick={() => player.toggleLoop()} disabled={!data.clips.length} />
        </div>
        <div className={styles.speaker}>
          <Tool name={volume ? "volume" : "volumeOff"} label={t(volume ? "mute" : "unmute", { track: t("preview") })}
            onClick={() => setVolume(volume ? 0 : 1)} />
          <Tooltip content={t("gain")}>
            <span>
              <input type="range" min={0} max={1} step={0.01} aria-label={t("gain")} value={volume}
                onChange={(event) => setVolume(event.target.valueAsNumber)} />
              <i style={{ width: `${Math.min(100, peak * 100)}%` }} />
            </span>
          </Tooltip>
        </div>
      </div>
    </section>
  );
}
