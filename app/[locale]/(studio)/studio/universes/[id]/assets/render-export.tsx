"use client";

import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";

const renderResponse = z.object({ data: z.object({
  id: z.uuid(), status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED"]),
  errorCode: z.string().nullable(), outputAssetId: z.uuid(), outputReadyAt: z.string().nullable().optional(),
}) });
type RenderJob = z.infer<typeof renderResponse>["data"];
type Media = { id: string; name: string; assetType: "image" | "audio" | "video"; durationMs: number | null };

export function RenderExport({ assets, copy, enabled, maxHeight, universeId }: {
  assets: Media[];
  copy: typeof messages.renderExport;
  enabled: boolean;
  maxHeight: 720 | 1080;
  universeId: string;
}) {
  const visuals = assets.filter((asset) => asset.assetType === "image" || asset.assetType === "video");
  const audio = assets.filter((asset) => asset.assetType === "audio");
  const [visualId, setVisualId] = useState(visuals[0]?.id ?? "");
  const [audioId, setAudioId] = useState("");
  const [seconds, setSeconds] = useState(5);
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16" | "1:1">("16:9");
  const [height, setHeight] = useState<720 | 1080>(720);
  const [subtitle, setSubtitle] = useState("");
  const [job, setJob] = useState<RenderJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const visual = visuals.find((asset) => asset.id === visualId);
  const selectedAudio = audio.find((asset) => asset.id === audioId);
  const maxSeconds = Math.max(1, Math.min(60,
    visual?.assetType === "video" && visual.durationMs ? Math.floor(visual.durationMs / 1000) : 60,
    selectedAudio?.durationMs ? Math.floor(selectedAudio.durationMs / 1000) : 60,
  ));
  const clipSeconds = Math.min(seconds, maxSeconds);

  useEffect(() => {
    if (!job || job.status === "COMPLETED" || job.status === "FAILED") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api/v1/render/jobs/${job?.id}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const update = renderResponse.parse(await response.json()).data;
        if (!controller.signal.aborted) setJob(update);
      } catch {
        if (!controller.signal.aborted) setError(copy.statusFailed);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
    }
    timer = setTimeout(poll, 1500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [copy.statusFailed, job]);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!visual) return;
    setBusy(true);
    setError("");
    setJob(null);
    const durationMs = clipSeconds * 1000;
    try {
      const response = await fetch("/api/v1/render/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          universeId, aspectRatio, height,
          clips: [{ assetId: visual.id, trimStartMs: 0, trimEndMs: durationMs }],
          audio: selectedAudio ? [{ assetId: selectedAudio.id, startMs: 0, endMs: durationMs, gain: 1 }] : [],
          subtitles: subtitle.trim() ? [{ startMs: 0, endMs: durationMs, text: subtitle.trim() }] : [],
        }),
      });
      if (!response.ok) {
        const result: unknown = await response.json();
        const code = z.object({ error: z.object({ code: z.string() }) }).safeParse(result).data?.error.code;
        setError(code === "PLAN_LIMIT_REACHED" || code === "RENDER_LIMIT_REACHED" ? copy.planLimit : copy.failed);
        return;
      }
      setJob(renderResponse.parse(await response.json()).data);
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${styles.panel} ${styles.section}`}>
      <h2 className={styles.cardTitle}>{copy.title}</h2>
      <p className={styles.cardText}>{copy.description}</p>
      {!enabled && <p>{copy.upgrade}</p>}
      {enabled && (visuals.length === 0 ? <p>{copy.noVisual}</p> : (
        <form className={styles.form} onSubmit={start}>
          <label>{copy.clip}
            <select disabled={busy} required value={visualId} onChange={(event) => setVisualId(event.target.value)}>
              {visuals.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} · {copy[asset.assetType]}</option>)}
            </select>
          </label>
          <label>{copy.duration}
            <input disabled={busy} max={maxSeconds} min={1} required type="number" value={clipSeconds}
              onChange={(event) => setSeconds(Math.max(1, Math.min(maxSeconds, Number(event.target.value) || 1)))} />
          </label>
          <label>{copy.aspectRatio}
            <select disabled={busy} value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value as typeof aspectRatio)}>
              <option value="16:9">16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option>
            </select>
          </label>
          <label>{copy.resolution}
            <select disabled={busy} value={height} onChange={(event) => setHeight(Number(event.target.value) as 720 | 1080)}>
              <option value={720}>720p</option>{maxHeight === 1080 && <option value={1080}>1080p</option>}
            </select>
          </label>
          {audio.length > 0 && <label>{copy.audio}
            <select disabled={busy} value={audioId} onChange={(event) => setAudioId(event.target.value)}>
              <option value="">{copy.noAudio}</option>
              {audio.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select>
          </label>}
          <label>{copy.subtitle}
            <input disabled={busy} maxLength={500} value={subtitle} onChange={(event) => setSubtitle(event.target.value)} />
          </label>
          {job && <div role="status">
            <p>{copy.status[job.status]}</p>
            {job.status === "COMPLETED" && <a className={styles.secondary} href={`/api/v1/assets/${job.outputAssetId}/content?download`}>{copy.download}</a>}
            {job.status === "FAILED" && <p className={styles.error}>{copy.failed}</p>}
          </div>}
          {busy && <p role="status">{copy.working}</p>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.primary} disabled={busy || !visual} type="submit">{copy.start}</button>
        </form>
      ))}
    </section>
  );
}
