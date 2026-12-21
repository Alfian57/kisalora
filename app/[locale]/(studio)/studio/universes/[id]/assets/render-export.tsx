"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { notifyError } from "@/lib/ui/toast";
import { legacyRenderInput } from "@/modules/render/contracts";
import { AudioAndCaptions, ClipEditor, type Caption, type Clip, type Media, type Track } from "./render-timeline";

const renderResponse = z.object({ data: z.object({
  id: z.uuid(), status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED"]),
  errorCode: z.string().nullable(), outputAssetId: z.uuid(),
}) });
type RenderJob = z.infer<typeof renderResponse>["data"];
const millis = (value: number) => Math.round(value * 1000);

export function RenderExport({ assets, copy, enabled, maxHeight, maxDuration, universeId }: {
  assets: Media[];
  copy: typeof messages.renderExport;
  enabled: boolean;
  maxHeight: number;
  maxDuration: number;
  universeId: string;
}) {
  const visuals = assets.filter((asset) => asset.assetType !== "audio");
  const audio = assets.filter((asset) => asset.assetType === "audio");
  const [clips, setClips] = useState<Clip[]>(() => visuals[0] ? [{
    key: "initial", assetId: visuals[0].id, start: 0, end: Math.min(5, (visuals[0].durationMs ?? 5000) / 1000),
  }] : []);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [job, setJob] = useState<RenderJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pollFailed, setPollFailed] = useState(false);
  const request = useRef<{ body: string; key: string } | null>(null);
  const duration = clips.reduce((total, clip) => total + Math.max(0, millis(clip.end) - millis(clip.start)), 0) / 1000;
  const jobId = job?.id;
  const pending = job?.status === "QUEUED" || job?.status === "PROCESSING";

  useEffect(() => {
    if (!jobId || !pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api/v1/render/jobs/${jobId}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const update = renderResponse.parse(await response.json()).data;
        if (controller.signal.aborted) return;
        setJob(update);
        setPollFailed(false);
        if (update.status === "COMPLETED" || update.status === "FAILED") return;
      } catch {
        if (!controller.signal.aborted) setPollFailed(true);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
    }
    timer = setTimeout(poll, 1500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [jobId, pending]);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    const payload = legacyRenderInput.safeParse({
      universeId, aspectRatio: form.get("ratio"), height: Number(form.get("height")),
      clips: clips.map((clip) => ({ assetId: clip.assetId, trimStartMs: millis(clip.start), trimEndMs: millis(clip.end) })),
      audio: tracks.map((track) => ({ assetId: track.assetId, startMs: millis(track.start), endMs: millis(track.end), gain: track.gain })),
      subtitles: captions.map((line) => ({ startMs: millis(line.start), endMs: millis(line.end), text: line.text })),
    });
    if (!payload.success || tracks.some((track) => {
      const sourceDuration = audio.find((asset) => asset.id === track.assetId)?.durationMs;
      return track.end > duration || (sourceDuration != null && millis(track.end) - millis(track.start) > sourceDuration);
    }) || captions.some((line) => line.end > duration)) {
      setError(copy.invalidTimeline);
      return;
    }
    const body = JSON.stringify(payload.data);
    if (request.current?.body !== body) request.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setJob(null);
    setPollFailed(false);
    try {
      const response = await fetch("/api/v1/render/jobs", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": request.current.key }, body,
      });
      if (!response.ok) {
        const code = z.object({ error: z.object({ code: z.string() }) }).safeParse(await response.json()).data?.error.code;
        if (code === "INVALID_TIMELINE") setError(copy.invalidTimeline);
        else if (code === "PLAN_LIMIT_REACHED" || code === "RENDER_LIMIT_REACHED") notifyError(copy.planLimit);
        else notifyError(copy.failed);
        return;
      }
      setJob(renderResponse.parse(await response.json()).data);
      request.current = null;
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${styles.panel} ${styles.section}`}>
    <h2 className={styles.cardTitle}>{copy.title}</h2>
    <p className={styles.cardText}>{copy.description}</p>
    {!enabled && <p>{copy.upgrade}</p>}
    {enabled && !visuals.length && <p>{copy.noVisual}</p>}
    {enabled && visuals.length > 0 && <form className={styles.form} onSubmit={start}>
      <fieldset className={styles.form} disabled={busy || pending}>
        <legend>{copy.timeline}</legend>
        <ClipEditor clips={clips} setClips={setClips} assets={visuals} copy={copy} limit={maxDuration} />
        <AudioAndCaptions tracks={tracks} setTracks={setTracks} captions={captions} setCaptions={setCaptions}
          assets={audio} copy={copy} duration={Number.isFinite(duration) ? duration : 0} />
        <label><FieldCaption required>{copy.aspectRatio}</FieldCaption>
          <select name="ratio" required><option>16:9</option><option>9:16</option><option>1:1</option></select>
        </label>
        <label><FieldCaption required>{copy.resolution}</FieldCaption>
          <select name="height" required><option value="720">720p</option>{maxHeight >= 1080 && <option value="1080">1080p</option>}</select>
        </label>
        <p>{copy.totalDuration} · {Number.isFinite(duration) ? duration : 0} / {maxDuration} s</p>
        {duration > maxDuration && <p className={styles.error}>{copy.planLimit}</p>}
        <button className={styles.primary} disabled={!clips.length || !Number.isFinite(duration) || duration <= 0 || duration > maxDuration} type="submit">{copy.start}</button>
      </fieldset>
      {job && <div role="status">
        <p>{copy.status[job.status]}</p>
        {job.status === "COMPLETED" && <a className={styles.secondary} href={`/api/v1/assets/${job.outputAssetId}/content?download`}>{copy.download}</a>}
        {job.status === "FAILED" && <p className={styles.error}>{copy.failed}</p>}
      </div>}
      {busy && <p role="status">{copy.working}</p>}
      {pollFailed && <p className={styles.error} role="status">{copy.statusFailed}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </form>}
  </section>;
}
