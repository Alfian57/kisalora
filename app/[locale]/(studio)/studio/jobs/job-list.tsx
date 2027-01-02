"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import { ConfirmationButton } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import type { Locale } from "@/i18n/routing";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type messages from "@/messages/en.json";
import { jobView, terminalStatuses } from "@/modules/generation/contracts";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { studioPath } from "@/modules/universe/preferences";
import { requestError } from "../studio-actions";
import jobsStyles from "./jobs.module.css";
import { useJobStatus } from "./use-job-status";

const generationResponse = z.object({ data: jobView });
const renderView = z.object({
  id: z.uuid(),
  status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED"]),
  outputAssetId: z.uuid(),
  updatedAt: z.iso.datetime(),
  outputReadyAt: z.iso.datetime().nullable(),
  errorCode: z.string().nullable().optional(),
  watermark: z.boolean().default(false),
});
const renderResponse = z.object({ data: renderView });
const startedRender = z.object({ data: z.object({ id: z.uuid() }) });
type GenerationJob = z.infer<typeof jobView>;
type RenderJob = z.infer<typeof renderView>;
type Project = { name: string; archived: boolean };
type JobCopy = typeof messages.jobsPage;

function generationActive(job: GenerationJob) {
  return !terminalStatuses.has(job.status);
}

function renderActive(job: RenderJob) {
  return job.status === "QUEUED" || job.status === "PROCESSING";
}

function JobCard({ title, project, status, statusCode, active, icon, updatedAt, locale, ui, error, children, actions }: {
  title: string;
  project?: Project;
  status: string;
  statusCode: string;
  active: boolean;
  icon: "sparkles" | "film";
  updatedAt: string;
  locale: Locale;
  ui: JobCopy;
  error?: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return <article className={jobsStyles.card}>
    <header className={jobsStyles.head}>
      <div className={jobsStyles.identity}>
        <Icon name={icon} size={20} className={jobsStyles.jobIcon} />
        <div>
          <h2 className={jobsStyles.cardTitle}>{title}</h2>
          <p className={jobsStyles.updated}>{project?.name ?? ui.unavailableProject}</p>
        </div>
      </div>
      <span className={jobsStyles.status} data-status={statusCode} data-active={active} role="status">{status}</span>
    </header>
    <div className={jobsStyles.details}>
      <p>{ui.updated} · <time dateTime={updatedAt}>{formatAppDateTime(updatedAt, locale)}</time></p>
      {children}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {actions && <div className={jobsStyles.actions}>{actions}</div>}
  </article>;
}

export function GenerationJobCard({ initial, project, copy, ui, locale }: {
  initial: GenerationJob;
  project?: Project;
  copy: typeof messages.generation;
  ui: JobCopy;
  locale: Locale;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [cannotCancel, setCannotCancel] = useState(false);
  const [copiedVoiceId, setCopiedVoiceId] = useState(false);
  const endpoint = `/api/v1/generation/jobs/${initial.id}`;
  const { job, setJob, error } = useJobStatus({ initial, schema: generationResponse, endpoint, active: generationActive,
    stopped: cancelling, copy: ui });
  const active = generationActive(job);
  const title = getModelRegistryEntry(job.modelCode)?.displayName
    ?? (job.modelCode === "image-reference" ? copy.referenceModel : job.modelCode.startsWith("video-") ? copy.video
      : job.modelCode.startsWith("voice-") ? copy.voice : copy.draft);

  async function cancel() {
    if (!generationActive(job) || job.cancelRequestedAt) return;
    if (cannotCancel) return ui.cannotCancel;
    setCancelling(true);
    try {
      const response = await fetch(`${endpoint}/cancel`, { method: "POST" });
      if (!response.ok) {
        if (await requestError(response) === "PROVIDER_JOB_CANNOT_CANCEL") {
          setCannotCancel(true);
          return ui.cannotCancel;
        }
        return copy.failed;
      }
      setJob(generationResponse.parse(await response.json()).data);
    } catch {
      return copy.failed;
    } finally {
      setCancelling(false);
    }
  }

  const canCancel = (job.status === "QUEUED" || job.status === "PROCESSING") && !job.cancelRequestedAt;
  const hasResult = Boolean(project && job.assetId && job.status === "COMPLETED");
  return <JobCard title={title} project={project} status={active && job.cancelRequestedAt ? copy.cancelRequested : copy.status[job.status]}
    icon="sparkles" statusCode={job.status} active={active} updatedAt={job.updatedAt} locale={locale} ui={ui} error={error}
    actions={(canCancel || hasResult) && <>
      {canCancel && <ConfirmationButton className={styles.secondary} disabled={cancelling || cannotCancel} label={copy.cancel}
        message={ui.cancelMessage} subject={project?.name} onConfirm={cancel} />}
      {hasResult && <Link className={styles.secondary} href={`/${locale}/studio/universes/${job.universeId}/assets?asset=${job.assetId}`}>
        {copy.openAssets}
      </Link>}
    </>}>
    <p className={styles.cardText}>
      {ui.provider} · {job.provider === "mock"
        ? copy.mock
        : job.provider === "elevenlabs"
          ? copy.providerElevenLabs
          : job.provider === "vertex"
            ? "Vertex AI"
            : job.provider === "alibaba"
              ? "Alibaba Model Studio"
              : job.provider === "nexabot"
                ? "NexaBot"
                : "LLM"}
    </p>
    {job.creditsReserved > 0 && <p>{copy.reserved} · {new Intl.NumberFormat(locale).format(job.creditsReserved)}</p>}
    {job.generatedVoiceId && (
      <p className={styles.cardText}>
        {ui.generatedVoiceId}: <code>{job.generatedVoiceId}</code>{" "}
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            void navigator.clipboard?.writeText(job.generatedVoiceId!).then(() => {
              setCopiedVoiceId(true);
              window.setTimeout(() => setCopiedVoiceId(false), 2000);
            });
          }}
        >
          {copiedVoiceId ? ui.voiceIdCopied : ui.copyVoiceId}
        </button>
      </p>
    )}
    {job.modelCode === "audio-voice-design" && hasResult && job.assetId && (
      <audio controls preload="none" src={`/api/v1/assets/${job.assetId}/content`} />
    )}
    {job.status === "FAILED" && (
      <p>
        {job.errorCode === "CONTENT_POLICY_VIOLATION"
          ? `${copy.contentPolicyViolation} ${copy.released}`
          : job.errorCode === "MODERATION_UNAVAILABLE"
            ? `${copy.moderationUnavailable} ${copy.released}`
            : job.errorCode === "UNSUPPORTED_VOICE"
              ? `${copy.unsupportedVoice} ${copy.released}`
              : copy.released}
      </p>
    )}
    {job.status === "CANCELLED" && <p>{ui.cancelled}</p>}
    {job.status === "RECONCILIATION" && <p>{copy.review}</p>}
    {cannotCancel && active && <p className={styles.cardText}>{ui.cannotCancel}</p>}
  </JobCard>;
}

export function RenderJobCard({ initial, universeId, storyId, height, hasRetry, canRetryStory, latestHref, project, copy, ui, locale }: {
  initial: RenderJob;
  universeId: string;
  storyId: string | null;
  height: number;
  hasRetry: boolean;
  canRetryStory: boolean;
  latestHref: string;
  project?: Project;
  copy: typeof messages.renderExport;
  ui: JobCopy;
  locale: Locale;
}) {
  const router = useRouter();
  const [retried, setRetried] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const endpoint = "/api/v1/render/jobs";
  const { job, setJob, error } = useJobStatus({ initial, schema: renderResponse, endpoint: `${endpoint}/${initial.id}`, active: renderActive, stopped: cancelling, copy: ui });
  const base = `/${locale}/studio/universes/${universeId}`;
  const active = renderActive(job);
  const ready = Boolean(project && job.status === "COMPLETED" && job.outputReadyAt);
  const canRetry = job.status === "FAILED" && Boolean(project && !project.archived) && !hasRetry && !retried && canRetryStory;

  async function cancelRender() {
    if (!renderActive(job) || cancelling) return;
    setCancelling(true);
    try {
      const response = await fetch(`${endpoint}/${job.id}/cancel`, { method: "POST" });
      if (!response.ok) return copy.failed;
      setJob(renderResponse.parse(await response.json()).data);
      router.refresh();
    } catch {
      return copy.failed;
    } finally {
      setCancelling(false);
    }
  }

  async function retry() {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": `retry:${job.id}` },
        body: JSON.stringify({ retryJobId: job.id }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        return code === "PLAN_LIMIT_REACHED" || code === "RENDER_LIMIT_REACHED" ? copy.planLimit : ui.retryFailed;
      }
      startedRender.parse(await response.json());
      setRetried(true);
      if (new URLSearchParams(window.location.search).has("cursor")) router.push(latestHref);
      else router.refresh();
    } catch {
      return ui.retryFailed;
    }
  }

  const title = job.watermark
    ? `MP4 · ${height}p · ${copy.watermarked}`
    : `MP4 · ${height}p`;

  return <JobCard title={title} project={project} status={copy.status[job.status]} active={active}
    icon="film" statusCode={job.status} locale={locale} updatedAt={job.updatedAt} ui={ui} error={error}
    actions={project && <>
      {active && <ConfirmationButton className={styles.secondary} disabled={cancelling} label={ui.cancelRender}
        message={ui.cancelRenderMessage} subject={project.name} onConfirm={cancelRender} />}
      {storyId && <Link className={styles.secondary} href={studioPath(base, "export", storyId)}>{ui.openTimeline}</Link>}
      {!storyId && <Link className={styles.secondary} href={`${base}/assets${ready ? `?asset=${job.outputAssetId}` : ""}`}>{ui.openProjectAssets}</Link>}
      {ready && <a className={styles.secondary} href={`/api/v1/assets/${job.outputAssetId}/content?download`}>
        <Icon name="download" size={16} />{copy.download}
      </a>}
      {canRetry && <ConfirmationButton className={styles.secondary} label={ui.retry} message={ui.retryMessage} onConfirm={retry} />}
    </>}>
    {job.status === "FAILED" && <p>{job.errorCode === "CANCELLED" ? ui.renderCancelled : copy.failed}</p>}
    {job.status === "COMPLETED" && !ready && <p className={styles.cardText}>{ui.outputUnavailable}</p>}
    {retried && <p role="status">{ui.renderQueued}</p>}
  </JobCard>;
}
