import { useEffect, useState } from "react";
import { contentUrl } from "./editor-types";

export type FilmstripFrames = { durationMs: number; frames: string[] };

const CACHE_LIMIT = 24;
const FRAME_COUNT = 12;
const THUMB_WIDTH = 96;
const THUMB_HEIGHT = 54;

const cache = new Map<string, FilmstripFrames>();
const inflight = new Map<string, Promise<FilmstripFrames | null>>();
let queue: Promise<void> = Promise.resolve();

function remember(id: string, value: FilmstripFrames) {
  if (cache.has(id)) cache.delete(id);
  else if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(id, value);
}

function waitEvent(target: HTMLVideoElement, event: "loadeddata" | "seeked") {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      target.removeEventListener(event, onDone);
      target.removeEventListener("error", onError);
    };
    const onDone = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("Video decode failed")); };
    target.addEventListener(event, onDone, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

async function decodeFilmstrip(assetId: string): Promise<FilmstripFrames | null> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = contentUrl(assetId);
  try {
    await waitEvent(video, "loadeddata");
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const count = Math.max(2, Math.min(FRAME_COUNT, Math.ceil(video.duration * 1.5)));
    const frames: string[] = [];
    for (let i = 0; i < count; ++i) {
      const targetTime = Math.min(video.duration - 0.02, Math.max(0.001, (i + 0.5) / count * video.duration));
      if (Math.abs(video.currentTime - targetTime) > 0.01) {
        const seeking = waitEvent(video, "seeked");
        video.currentTime = targetTime;
        await seeking;
      }
      const ratio = Math.max(THUMB_WIDTH / video.videoWidth, THUMB_HEIGHT / video.videoHeight);
      const dw = video.videoWidth * ratio;
      const dh = video.videoHeight * ratio;
      ctx.clearRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
      ctx.drawImage(video, (THUMB_WIDTH - dw) / 2, (THUMB_HEIGHT - dh) / 2, dw, dh);
      frames.push(canvas.toDataURL("image/jpeg", 0.62));
    }
    const result = { durationMs: Math.round(video.duration * 1000), frames };
    remember(assetId, result);
    return result;
  } catch {
    return null;
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}

function requestFilmstrip(assetId: string): Promise<FilmstripFrames | null> {
  const hit = cache.get(assetId);
  if (hit) return Promise.resolve(hit);
  const existing = inflight.get(assetId);
  if (existing) return existing;
  const job = queue.then(() => decodeFilmstrip(assetId)).finally(() => { inflight.delete(assetId); });
  queue = job.then(() => undefined, () => undefined);
  inflight.set(assetId, job);
  return job;
}

export function useFilmstrip(assetId: string | null, enabled: boolean) {
  const [loaded, setLoaded] = useState<{ id: string; strip: FilmstripFrames } | null>(null);
  const cached = assetId ? cache.get(assetId) ?? null : null;
  useEffect(() => {
    if (!assetId || !enabled || cached) return;
    let cancelled = false;
    void requestFilmstrip(assetId).then((result) => {
      if (!cancelled && result) setLoaded({ id: assetId, strip: result });
    });
    return () => { cancelled = true; };
  }, [assetId, enabled, cached]);
  if (!assetId || !enabled) return null;
  return cached ?? (loaded?.id === assetId ? loaded.strip : null);
}
