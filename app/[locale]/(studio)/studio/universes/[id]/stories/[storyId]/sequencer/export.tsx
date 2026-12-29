import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { Icon } from "@/app/studio-icon";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { FieldCaption } from "@/app/form-fields";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { RangePreview } from "./range-preview";
import { formatExportDuration } from "@/modules/plans/pricing-display";
import { sceneRange, type Media } from "@/modules/timeline/assembly";
import { durationMs, hasVisibleRange, type TimeRange } from "@/modules/timeline/composition";
import { timecode } from "@/modules/timeline/editing";
import { contentUrl, type EditorProps } from "./editor-types";
import { Modal, NumberField, Tool } from "./controls";
import { RequestError, requestData } from "./requests";
import type { TimelineState } from "./use-timeline";
import styles from "./editor.module.css";

const endpoint = "/api/v1/render/jobs";
const jobInfo = z.object({
  id: z.uuid(),
  outputAssetId: z.uuid(),
  status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED"]),
  createdAt: z.iso.datetime(),
  revision: z.number(),
  height: z.number(),
  range: z.object({ startMs: z.number(), endMs: z.number() }),
  retryJobId: z.uuid().nullable(),
  watermark: z.boolean().default(false),
});
const labels = { QUEUED: "queued", PROCESSING: "processing", COMPLETED: "completed", FAILED: "failed" } as const;
type Job = z.output<typeof jobInfo>;

export function useJobs({ storyId, owner }: EditorProps) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [trigger, setTrigger] = useState(0);
  const active = jobs.find((job) => job.status === "QUEUED" || job.status === "PROCESSING");
  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      try {
        const list = await requestData(`${endpoint}?storyId=${storyId}`, z.array(jobInfo));
        if (cancelled) return;
        setJobs(list);
        setFailed(false);
        setLoaded(true);
        if (list.some((job) => job.status === "QUEUED" || job.status === "PROCESSING")) {
          timer = window.setTimeout(refresh, 3000);
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
          setLoaded(true);
        }
      }
    }
    void refresh();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [owner, storyId, trigger]);
  function refresh(job?: Job) {
    if (job) setJobs((old) => [job, ...old.filter(({ id }) => id !== job.id)]);
    setTrigger((index) => index + 1);
  }
  const status = active ? labels[active.status] : undefined;
  return { jobs, loading: owner && !loaded, failed, refresh, status };
}

export function ExportDialog({ project, timeline, history, close, media }: {
  media: Map<string, Media>; project: EditorProps; timeline: TimelineState; history: ReturnType<typeof useJobs>; close: () => void;
}) {
  const t = useTranslations("editor");
  const locale = useLocale();
  const { limits, owner, storyId, projectId } = project;
  const { data, flush } = timeline;
  const max = limits.maxRenderSeconds;
  const duration = durationMs(data);
  const scenes = project.scenes.flatMap((scene) => {
    const range = sceneRange(scene, data);
    return range ? [{ ...scene, range }] : [];
  });
  const [scope, setScope] = useState("whole");
  const [sceneId, setSceneId] = useState(scenes[0]?.id);
  const [custom, setCustom] = useState<TimeRange>({ startMs: 0, endMs: max === null ? duration : Math.min(duration, max * 1000) });
  const [height, setHeight] = useState(limits.maxRenderHeight || 720);
  const [busy, setBusy] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const range = scope === "whole" ? { startMs: 0, endMs: duration }
    : scope === "section" ? scenes.find((scene) => scene.id === sceneId)?.range ?? custom : custom;
  const length = range.endMs - range.startMs;
  const invalid = length < 34 || range.endMs > duration || !hasVisibleRange(data, range);
  const canRender = limits.sequencer && limits.renders !== 0;
  const overDuration = max !== null && length > max * 1000;
  const warning = !owner ? t("ownerOnly") : !canRender ? t("upgrade") : project.archived ? t("readOnly")
    : invalid ? t("invalidRange") : overDuration ? t("overLimit", { max }) : "";
  const [w, h] = data.aspectRatio.split(":").map(Number);
  const outWidth = w < h ? height : 2 * Math.round(height * w / h / 2);
  const outHeight = w < h ? 2 * Math.round(height * h / w / 2) : height;

  async function cancelJob(jobId: string) {
    if (cancellingId) return;
    setCancellingId(jobId);
    setError("");
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
      if (!response.ok) {
        setError(t("error"));
        return;
      }
      history.refresh();
    } catch {
      setError(t("retryNetwork"));
    } finally {
      setCancellingId(null);
    }
  }

  async function submit(retryJobId?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = retryJobId ? undefined : await flush();
      if (!retryJobId && !saved) { setError(t("saveError")); return; }
      const wmTag = limits.renderWatermark ? "wm" : "clean";
      const key = retryJobId ? `retry:${retryJobId}`
        : `v2:${storyId}:${saved?.revision}:${range.startMs}:${range.endMs}:${height}:${wmTag}`;
      const body = retryJobId ? { retryJobId } : {
        schemaVersion: 2, storyId, universeId: projectId, revision: saved?.revision, height, range,
      };
      const job = await requestData(endpoint, jobInfo, "POST", body, key);
      history.refresh(job);
    } catch (error) {
      setError(!(error instanceof RequestError) || error.status >= 500 ? t("retryNetwork")
        : error.status === 403 ? t("renderLimit") : error.status === 409 ? t("conflict") : t("error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={t("export")} busy={busy} close={close} wide>
      {owner && canRender && <fieldset disabled={busy}>
        {limits.renderWatermark && (
          <div className={styles.watermarkNotice}>
            <p>{t("watermarkFreeNotice")}</p>
            <a href={`/${locale}/studio/billing`} className={styles.upgradeLink}>
              {t("upgradeForCleanExport")}
            </a>
          </div>
        )}
        <div className={styles.row}>
          <label><FieldCaption required>{t("scope")}</FieldCaption>
            <select required value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="whole">{t("whole")}</option>
              <option value="section" disabled={!scenes.length}>{t("section")}</option>
              <option value="range">{t("range")}</option>
            </select>
          </label>
          <label><FieldCaption required>{t("resolution")}</FieldCaption>
            <select required value={height} onChange={(event) => setHeight(Number(event.target.value))}>
              <option value={720}>720p</option>
              {limits.maxRenderHeight >= 1080 && <option value={1080}>1080p</option>}
            </select>
          </label>
        </div>
        {scope === "section" && <label><FieldCaption required>{t("section")}</FieldCaption>
          <select required value={sceneId} onChange={(event) => setSceneId(event.target.value)}>
            {scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.title}</option>)}
          </select>
        </label>}
        {scope === "range" && <>
          <NumberField label={t("start")} max={duration / 1000} value={range.startMs / 1000}
            change={(n) => setCustom({ ...range, startMs: Math.round(n * 1000) })} />
          <NumberField label={t("end")} max={duration / 1000} value={range.endMs / 1000}
            change={(n) => setCustom({ ...range, endMs: Math.round(n * 1000) })} />
        </>}
        {max === 30 && duration > 30_000 && <button type="button" className={styles.secondary}
          onClick={() => { setCustom({ startMs: 0, endMs: 30_000 }); setScope("range"); }}>{t("firstThirtySeconds")}</button>}
        <p>
          {limits.renders === null
            ? `${formatExportDuration(max, locale)} · ${locale === "id" ? "Ekspor tanpa batas" : "Unlimited exports"}`
            : t("limit", { max: formatExportDuration(max, locale), count: limits.renders })}
        </p>
        <strong>{outWidth} × {outHeight} · {data.fps ?? 30} fps · {timecode(range.startMs, true, data.fps)} – {timecode(range.endMs, true, data.fps)}</strong>
      </fieldset>}
      {owner && !invalid && (
        <RangePreview
          key={`${range.startMs}-${range.endMs}`}
          data={data}
          media={media}
          range={range}
          watermark={limits.renderWatermark}
        />
      )}
      {data.markers.some((marker) => marker.color === "#d86c52" && marker.timeMs >= range.startMs && marker.timeMs < range.endMs)
        && <p className={styles.warning}>{t("exportFootageReview")}</p>}
      {warning && <p className={styles.warning}>{warning}</p>}
      {error && <p role="alert" className={styles.warning}>{error}</p>}
      <div className={styles.modalActions}>
        <button disabled={busy || !!warning} className={styles.primary} onClick={() => submit()}>
          <Icon name="download" />{busy ? t("pending") : t("render")}
        </button>
      </div>
      {owner && <>
        <div className={styles.row}>
          <strong>{t("renders")}</strong><Tool name="refresh" label={t("retry")} onClick={() => history.refresh()} />
        </div>
        {history.failed ? <p role="alert">{t("error")}</p>
          : history.loading && !history.jobs.length ? (
            <ListRowsSkeleton label={t("pending")} rows={3} compact />
          )
          : !history.jobs.length && (
            <StudioHubEmpty embedded headingLevel={3} icon="download" title={t("renders")} description={t("noRenders")} />
          )}
        <ul className={styles.history}>
          {history.jobs.map((job) => (
            <li key={job.id}>
              <div>
                <strong>
                  {t(labels[job.status])} · {job.height}p · v{job.revision}
                  {job.watermark ? ` · ${t("watermarked")}` : ""}
                </strong>
                <span>{formatAppDateTime(job.createdAt, locale === "id" ? "id" : "en")} · {timecode(job.range.endMs - job.range.startMs)}</span>
              </div>
              {(job.status === "QUEUED" || job.status === "PROCESSING") && (
                <Tool
                  text
                  disabled={cancellingId === job.id}
                  name="close"
                  label={t("cancelRender")}
                  onClick={() => void cancelJob(job.id)}
                />
              )}
              {job.status === "COMPLETED" && <a href={contentUrl(job.outputAssetId) + "?download"}>
                <Icon name="download" />{t("download")}
              </a>}
              {job.status === "FAILED" && !history.jobs.some((retry) => retry.retryJobId === job.id) &&
                <Tool text disabled={!project.canEdit || busy} name="refresh" label={t("retry")} onClick={() => submit(job.id)} />}
            </li>
          ))}
        </ul>
      </>}
    </Modal>
  );
}
