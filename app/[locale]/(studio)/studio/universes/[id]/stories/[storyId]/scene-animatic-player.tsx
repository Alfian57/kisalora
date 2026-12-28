"use client";

import Link from "next/link";
import { useLocale } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { requestError } from "../../../../studio-actions";
import type { Scene, Shot } from "./shot-form";
import cardCss from "../../studio-cards.module.css";
import css from "../../production.module.css";

function cameraTransform(shot: Shot, progress: number): string {
  const p = Math.max(0, Math.min(1, progress));
  const move = shot.production.cameraMovement ?? shot.production.movement ?? "static";
  const angle = shot.production.cameraAngle ?? "";
  const dutch = angle === "dutch_angle" || move === "dutch_angle" ? " rotate(-2.5deg)" : "";

  switch (move) {
    case "dolly_in":
    case "zoom_push":
      return `scale(${(1 + 0.14 * p).toFixed(4)})${dutch}`;
    case "dolly_out":
    case "zoom_pull":
      return `scale(${(1.14 - 0.14 * p).toFixed(4)})${dutch}`;
    case "pan_left":
      return `scale(1.12) translateX(${(3 - 6 * p).toFixed(2)}%)${dutch}`;
    case "pan_right":
      return `scale(1.12) translateX(${(-3 + 6 * p).toFixed(2)}%)${dutch}`;
    case "whip_pan":
      return `scale(1.16) translateX(${(5 - 10 * p).toFixed(2)}%)${dutch}`;
    case "tilt_up":
      return `scale(1.12) translateY(${(3 - 6 * p).toFixed(2)}%)${dutch}`;
    case "tilt_down":
      return `scale(1.12) translateY(${(-3 + 6 * p).toFixed(2)}%)${dutch}`;
    case "handheld": {
      const dx = Math.sin(p * Math.PI * 4) * 1.1;
      const dy = Math.cos(p * Math.PI * 3) * 0.8;
      return `scale(1.06) translate(${dx.toFixed(2)}%, ${dy.toFixed(2)}%)${dutch}`;
    }
    case "tracking":
    case "crane_up":
    case "orbit":
      return `scale(${(1.04 + 0.08 * p).toFixed(4)}) translateX(${(-2 + 4 * p).toFixed(2)}%)${dutch}`;
    default:
      return `scale(${(1 + 0.03 * p).toFixed(4)})${dutch}`;
  }
}

export function SceneAnimaticPlayer({
  scene,
  editable,
  canGenerate,
  provider,
  sequencerHref,
  selectedShotId,
  onChanged,
}: {
  scene: Scene;
  editable: boolean;
  canGenerate: boolean;
  provider: "mock" | "elevenlabs";
  sequencerHref?: string;
  selectedShotId?: string;
  onChanged: () => void;
}) {
  const isId = useLocale() === "id";
  const shots = scene.shots;
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [shotIndex, setShotIndex] = useState(() => {
    const idx = selectedShotId ? shots.findIndex((s) => s.id === selectedShotId) : 0;
    return idx >= 0 ? idx : 0;
  });
  const [elapsedMs, setElapsedMs] = useState(0);
  const [busyAction, setBusyAction] = useState<"" | "sheet" | "dialogue">("");
  const [consent, setConsent] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioIdRef = useRef<string | null>(null);

  const safeIndex = shots.length > 0 ? Math.min(shotIndex, shots.length - 1) : 0;
  const activeShot = shots[safeIndex];
  const shotDurationMs = Math.max(1000, activeShot?.durationMs ?? 3000);
  const totalDialogueLines = useMemo(
    () => shots.reduce((sum, s) => sum + s.dialogue.filter((d) => d.text.trim().length > 0).length, 0),
    [shots],
  );

  useEffect(() => {
    if (!playing || !activeShot) return;
    let last = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const delta = (now - last) * speed;
      last = now;
      setElapsedMs((prev) => {
        const next = prev + delta;
        if (next >= shotDurationMs) {
          if (safeIndex + 1 < shots.length) {
            setShotIndex(safeIndex + 1);
            return 0;
          }
          setPlaying(false);
          return shotDurationMs;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, activeShot, safeIndex, shots.length, shotDurationMs, speed]);

  const activeDialogue = useMemo(() => {
    if (!activeShot) return null;
    return (
      activeShot.dialogue.find((line) => elapsedMs >= line.startMs && elapsedMs <= line.endMs)
      ?? activeShot.dialogue[0]
      ?? null
    );
  }, [activeShot, elapsedMs]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const nextAudioId = playing && !muted ? (activeDialogue?.audioId ?? null) : null;
    if (!nextAudioId) {
      if (!audio.paused) audio.pause();
      activeAudioIdRef.current = null;
      return;
    }
    if (activeAudioIdRef.current !== nextAudioId) {
      activeAudioIdRef.current = nextAudioId;
      audio.src = `/api/v1/assets/${nextAudioId}/content`;
      audio.playbackRate = speed;
      void audio.play().catch(() => undefined);
    }
  }, [playing, muted, activeDialogue?.audioId, speed]);

  if (!activeShot) return null;

  const progress = Math.min(1, elapsedMs / shotDurationMs);
  const videoId = activeShot.production.videoId ?? activeShot.production.previewVideoId ?? null;
  const imageId = activeShot.production.pictureId ?? activeShot.production.previewPictureId ?? null;
  const sourceBadge = activeShot.production.videoId
    ? (isId ? "Video Produksi" : "Production Video")
    : activeShot.production.previewVideoId
      ? (isId ? "Draft Preview (480p)" : "Draft Preview (480p)")
      : activeShot.production.pictureId
        ? (isId ? "Frame Produksi" : "Production Frame")
        : activeShot.production.previewPictureId
          ? (isId ? "Panel Animatik" : "Animatic Panel")
          : (isId ? "Wireframe (0 cr)" : "Wireframe (0 cr)");

  async function runSceneAction(kind: "sheet" | "dialogue") {
    if (busyAction) return;
    if (provider === "elevenlabs" && !consent) {
      notifyError(isId ? "Centang persetujuan pemrosesan AI terlebih dahulu." : "Check provider processing consent first.");
      return;
    }
    setBusyAction(kind);
    try {
      const endpoint =
        kind === "sheet"
          ? `/api/v1/scenes/${encodeURIComponent(scene.id)}/preview-sheet`
          : `/api/v1/scenes/${encodeURIComponent(scene.id)}/dialogue-batch`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(provider === "elevenlabs" ? { providerProcessingAccepted: true } : {}),
      });
      if (!res.ok) {
        const code = await requestError(res);
        notifyError(code || (isId ? "Gagal membuat preview scene." : "Failed to start scene preview."));
        return;
      }
      notifySuccess(
        kind === "sheet"
          ? (isId
              ? "Storyboard Sheet 1 gambar masuk antrean! Panel akan dipotong otomatis (0 kredit)."
              : "1-image Storyboard Sheet queued! Panels will auto-slice at 0 credits.")
          : (isId
              ? "Batch dialog seluruh scene (1 call) masuk antrean!"
              : "Full scene dialogue batch (1 call) queued!"),
      );
      onChanged();
    } catch {
      notifyError(isId ? "Gagal menghubungi server." : "Network error.");
    } finally {
      setBusyAction("");
    }
  }

  return (
    <section className={cardCss.card}>
      <div className={cardCss.cardTitle}>
        <span className={cardCss.cardTitleLabel}>
          <Icon name="play" size={14} />
          {isId ? "Preview Animatik Scene (0 cr · Hemat)" : "Scene Animatic Preview (0 cr · Fast)"}
        </span>
        <button
          type="button"
          className={css.tab}
          onClick={() => {
            setOpen((prev) => !prev);
            setPlaying(false);
          }}
        >
          {open ? (isId ? "Tutup Preview" : "Hide Preview") : (isId ? "Putar Animatik" : "Open Animatic")}
        </button>
      </div>

      {open && (
        <div className={css.stack} style={{ marginTop: 10 }}>
          <div
            style={{
              position: "relative",
              aspectRatio: "16 / 9",
              overflow: "hidden",
              borderRadius: 10,
              background: "#101214",
              border: "1px solid rgba(223, 190, 120, 0.24)",
            }}
          >
            {videoId ? (
              <video
                key={videoId}
                src={`/api/v1/assets/${videoId}/content`}
                autoPlay={playing}
                muted={muted}
                playsInline
                controls
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : imageId ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={`/api/v1/assets/${imageId}/content`}
                alt={activeShot.title}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  transform: cameraTransform(activeShot, progress),
                  transition: playing ? "none" : "transform 0.25s ease",
                  willChange: "transform",
                }}
              />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "grid",
                  placeItems: "center",
                  padding: 20,
                  textAlign: "center",
                  background: "radial-gradient(circle at 50% 35%, rgba(16, 37, 31, 0.9), #101214)",
                  transform: cameraTransform(activeShot, progress),
                  willChange: "transform",
                }}
              >
                <div style={{ maxWidth: 480 }}>
                  <span style={{ fontSize: 11.5, color: "#DFBE78", letterSpacing: "0.06em" }}>
                    {`SHOT ${safeIndex + 1}/${shots.length} · ${(shotDurationMs / 1000).toFixed(1)}s`}
                  </span>
                  <h3 style={{ margin: "6px 0", color: "#F1EFE7", fontSize: 18 }}>{activeShot.title}</h3>
                  <p style={{ margin: 0, color: "#8EC4A0", fontSize: 13 }}>{activeShot.action}</p>
                </div>
              </div>
            )}

            <div
              style={{
                position: "absolute",
                top: 10,
                left: 10,
                display: "flex",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(16, 18, 20, 0.82)",
                  border: "1px solid rgba(223, 190, 120, 0.45)",
                  color: "#DFBE78",
                }}
              >
                {sourceBadge}
              </span>
              {(activeShot.production.cameraAngle || activeShot.production.cameraMovement) && (
                <span
                  style={{
                    fontSize: 11,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: "rgba(16, 37, 31, 0.85)",
                    border: "1px solid rgba(142, 196, 160, 0.35)",
                    color: "#F1EFE7",
                  }}
                >
                  {[activeShot.production.cameraAngle, activeShot.production.cameraMovement].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>

            {activeDialogue && (
              <div
                style={{
                  position: "absolute",
                  left: 12,
                  right: 12,
                  bottom: 12,
                  padding: "6px 10px",
                  borderRadius: 8,
                  background: "rgba(16, 18, 20, 0.86)",
                  color: "#F1EFE7",
                  fontSize: 12.5,
                  textAlign: "center",
                }}
              >
                <strong>{`${activeDialogue.speaker}: `}</strong>
                {activeDialogue.text}
              </div>
            )}
          </div>

          <audio ref={audioRef} hidden />

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={css.primary}
              onClick={() => {
                if (!playing && safeIndex === shots.length - 1 && elapsedMs >= shotDurationMs) {
                  setShotIndex(0);
                  setElapsedMs(0);
                }
                setPlaying((prev) => !prev);
              }}
            >
              <Icon name={playing ? "pause" : "play"} size={14} />
              {playing ? (isId ? "Jeda" : "Pause") : (isId ? "Putar Scene" : "Play Scene")}
            </button>
            <button
              type="button"
              className={css.tab}
              onClick={() => {
                setPlaying(false);
                setShotIndex(Math.max(0, safeIndex - 1));
                setElapsedMs(0);
              }}
            >
              {isId ? "Sebelumnya" : "Prev"}
            </button>
            <button
              type="button"
              className={css.tab}
              onClick={() => {
                setPlaying(false);
                setShotIndex(Math.min(shots.length - 1, safeIndex + 1));
                setElapsedMs(0);
              }}
            >
              {isId ? "Berikutnya" : "Next"}
            </button>
            <button type="button" className={css.tab} onClick={() => setMuted((m) => !m)}>
              {muted ? (isId ? "Suara Mati" : "Muted") : (isId ? "Suara Aktif" : "Audio On")}
            </button>
            <select
              aria-label={isId ? "Kecepatan putar" : "Playback speed"}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value) || 1)}
              style={{ width: "auto", minWidth: 68 }}
            >
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
            </select>
            <span style={{ fontSize: 12, color: "var(--studio-muted)", marginLeft: "auto" }}>
              {`${safeIndex + 1}/${shots.length} · ${(elapsedMs / 1000).toFixed(1)}s / ${(shotDurationMs / 1000).toFixed(1)}s`}
            </span>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {editable && canGenerate && (
              <>
                {provider === "elevenlabs" && (
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, width: "100%" }}>
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                    <span>{isId ? "Setuju pemrosesan AI ElevenLabs untuk preview ini" : "Accept ElevenLabs AI processing for this preview"}</span>
                  </label>
                )}
                <button
                  type="button"
                  className={css.tab}
                  disabled={Boolean(busyAction)}
                  onClick={() => void runSceneAction("sheet")}
                >
                  <Icon name="sparkles" size={14} />
                  {busyAction === "sheet"
                    ? (isId ? "Memproses Sheet..." : "Generating Sheet...")
                    : (isId
                        ? `Storyboard Sheet 1 Gambar (${Math.min(shots.length, 6)} shot · ~8 cr)`
                        : `1-Image Storyboard Sheet (${Math.min(shots.length, 6)} shots · ~8 cr)`)}
                </button>
                {totalDialogueLines > 0 && (
                  <button
                    type="button"
                    className={css.tab}
                    disabled={Boolean(busyAction)}
                    onClick={() => void runSceneAction("dialogue")}
                  >
                    <Icon name="mic" size={14} />
                    {busyAction === "dialogue"
                      ? (isId ? "Memproses Dialog..." : "Batching Dialogue...")
                      : (isId
                          ? `Batch Dialog Scene (${totalDialogueLines} baris · 1 Call)`
                          : `Batch Scene Dialogue (${totalDialogueLines} lines · 1 Call)`)}
                  </button>
                )}
              </>
            )}
            {sequencerHref && (
              <Link className={css.tab} href={sequencerHref}>
                <Icon name="scissors" size={14} />
                {isId ? "Buka di Sequencer (Export MP4 0 cr)" : "Send to Sequencer (0 cr MP4 Export)"}
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
