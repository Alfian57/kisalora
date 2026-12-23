"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { terminalStatuses } from "@/modules/generation/contracts";
import type { PlanLimits } from "@/modules/plans/catalog";
import { Still } from "../creative-ui";
import { ResizableColumns } from "../resizable-panels";
import { AiPromptWorkbench } from "./ai-prompt-drawer";
import { SceneGeneratorPanel } from "./scene-generator-panel";
import css from "./ai-studio.module.css";

type StudioTab = "image" | "video" | "scene" | "voice" | "jobs";

export type JobFeedItem = {
  id: string;
  status: "QUEUED" | "PROCESSING" | "SAVING" | "COMPLETED" | "FAILED" | "CANCELLED" | "RECONCILIATION";
  modelCode: string;
  creditAmount: number;
  assetId: string | null;
  provider: "mock" | "fal";
  createdAt: string;
};

type Props = {
  universeId: string;
  path: string;
  editable: boolean;
  initialTab?: string;
  status: {
    available: boolean;
    providerMode: "off" | "mock" | "fal";
    workerOnline: boolean;
    availableCredits: number;
    planCode: string;
    limits: PlanLimits;
  };
  characters: Array<{ id: string; versionId: string; name: string; summary: string }>;
  places: Array<{ id: string; versionId: string; name: string; summary: string }>;
  worldStyle: string;
  stories: Array<{ value: string; label: string }>;
  images: Array<{ id: string; title: string }>;
  initialJobs: JobFeedItem[];
};

const validTabs: readonly StudioTab[] = ["image", "video", "scene", "voice", "jobs"];

export function AiStudioWorkspace({
  universeId,
  path,
  editable,
  initialTab,
  status,
  characters,
  places,
  worldStyle,
  stories,
  images,
  initialJobs,
}: Props) {
  const t = useTranslations("aiStudio");
  const router = useRouter();
  const [tab, setTab] = useState<StudioTab>(
    validTabs.includes(initialTab as StudioTab) ? (initialTab as StudioTab) : "image",
  );
  const [promptDraft, setPromptDraft] = useState("");
  const [selectedRef, setSelectedRef] = useState(images[0]?.id ?? "");
  const [jobs, setJobs] = useState<JobFeedItem[]>(initialJobs);
  const [credits, setCredits] = useState(status.availableCredits);
  const [workerOnline, setWorkerOnline] = useState(status.workerOnline);
  const [approvedIds, setApprovedIds] = useState<Set<string>>(() => new Set());
  const [promptNonce, setPromptNonce] = useState(0);

  const hasActiveJobs = jobs.some((job) => !terminalStatuses.has(job.status));

  const refreshQueue = useCallback(async () => {
    try {
      const [jobsRes, statusRes] = await Promise.all([
        fetch("/api/v1/generation/jobs?limit=30"),
        fetch(`/api/v1/generation/status?universeId=${universeId}`),
      ]);
      if (jobsRes.ok) {
        const json = (await jobsRes.json()) as { data?: Array<JobFeedItem & { universeId: string }> };
        if (Array.isArray(json.data)) {
          setJobs(json.data.filter((item) => item.universeId === universeId).slice(0, 20));
        }
      }
      if (statusRes.ok) {
        const json = (await statusRes.json()) as { data?: { availableCredits: number; workerOnline: boolean } };
        if (json.data) {
          setCredits(json.data.availableCredits);
          setWorkerOnline(json.data.workerOnline);
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [universeId]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => { void refreshQueue(); }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, refreshQueue]);

  function injectContext(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setPromptDraft((prev) => (prev.trim() ? `${prev.trim()}\n${clean}` : clean).slice(0, 2000));
    setPromptNonce((v) => v + 1);
  }

  async function approveAsset(assetId: string) {
    const res = await fetch(`/api/v1/asset-versions/${assetId}/approve`, { method: "POST" });
    if (!res.ok) {
      notifyError(t("jobFailed"));
      return;
    }
    setApprovedIds((prev) => new Set(prev).add(assetId));
    notifySuccess(t("approvedBadge"));
    router.refresh();
  }

  async function cancelJob(jobId: string) {
    const res = await fetch(`/api/v1/generation/jobs/${jobId}/cancel`, { method: "POST" });
    if (!res.ok) {
      notifyError(t("jobFailed"));
      return;
    }
    notifySuccess(t("jobCancelled"));
    await refreshQueue();
  }

  const provider = status.providerMode === "fal" ? "fal" as const : "mock" as const;

  return (
    <section className={css.workspace}>
      <header className={css.toolbar}>
        <div className={css.toolbarTitle}>
          <Icon name="sparkles" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.tabs} role="tablist" aria-label={t("title")}>
          {(["image", "video", "scene", "voice", "jobs"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              className={css.tab}
              aria-pressed={tab === entry}
              onClick={() => setTab(entry)}
            >
              <Icon
                name={
                  entry === "image" ? "image"
                    : entry === "video" ? "film"
                      : entry === "scene" ? "storyboard"
                        : entry === "voice" ? "mic" : "history"
                }
                size={14}
              />
              {t(`tabs.${entry}`)}
            </button>
          ))}
        </div>

        <div className={css.metaPills}>
          <span className={`${css.pill} ${css.pillGold}`}>
            <Icon name="sparkles" size={12} />{t("creditsBadge", { count: credits })}
          </span>
          <span className={css.pill}>{t("planBadge", { plan: status.planCode })}</span>
          <span className={`${css.pill} ${provider === "fal" ? css.pillGreen : css.pillGold}`}>
            {provider === "fal" ? t("providerFal") : t("providerMock")}
          </span>
          <span
            className={`${css.pill} ${workerOnline ? css.pillGreen : css.pillWarn}`}
            title={workerOnline ? t("workerOnline") : t("workerOffline")}
          >
            {workerOnline ? t("workerOnline") : t("workerOfflineShort")}
          </span>
        </div>
      </header>

      <ResizableColumns
        storageKey="ai-studio"
        left={{
          title: t("contextPanel"),
          icon: "layers",
          defaultWidth: 278,
          minWidth: 210,
          maxWidth: 420,
          content: (
            <div className={css.formGrid}>
              {worldStyle && (
                <div className={css.contextGroup}>
                  <h3>{t("worldStyleHeading")}</h3>
                  <div className={css.contextItem}>
                    <small>{worldStyle}</small>
                    <button type="button" className={css.chip} onClick={() => injectContext(`Style: ${worldStyle}`)}>
                      + {t("insertContext")}
                    </button>
                  </div>
                </div>
              )}

              <div className={css.contextGroup}>
                <h3>{t("charactersHeading")} ({characters.length})</h3>
                {characters.map((ch) => (
                  <div key={ch.id} className={css.contextItem}>
                    <div className={css.contextItemHead}>
                      <strong>{ch.name}</strong>
                      <button
                        type="button"
                        className={css.chip}
                        onClick={() => injectContext(`${ch.name}: ${ch.summary}`)}
                      >
                        + Prompt
                      </button>
                    </div>
                    {ch.summary && <small>{ch.summary}</small>}
                  </div>
                ))}
              </div>

              <div className={css.contextGroup}>
                <h3>{t("placesHeading")} ({places.length})</h3>
                {places.map((pl) => (
                  <div key={pl.id} className={css.contextItem}>
                    <div className={css.contextItemHead}>
                      <strong>{pl.name}</strong>
                      <button
                        type="button"
                        className={css.chip}
                        onClick={() => injectContext(`${pl.name}: ${pl.summary}`)}
                      >
                        + Prompt
                      </button>
                    </div>
                    {pl.summary && <small>{pl.summary}</small>}
                  </div>
                ))}
              </div>

              <div className={css.contextGroup}>
                <h3>{t("referencesHeading")} ({images.length})</h3>
                {images.length > 0 ? (
                  <div className={css.refGrid}>
                    {images.slice(0, 12).map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        className={css.refTile}
                        data-selected={selectedRef === img.id || undefined}
                        onClick={() => { setSelectedRef(img.id); setPromptNonce((v) => v + 1); }}
                      >
                        <span className={css.refThumb}>
                          <Still id={img.id} alt={img.title} />
                        </span>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {img.title}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className={css.muted}>{t("noReferences")}</p>
                )}
              </div>
            </div>
          ),
        }}
        center={
          <div className={css.stage}>
            <p className={css.muted}>{t("subtitle")}</p>
            {!workerOnline && tab !== "scene" && (
              <div className={css.workerNotice} role="status">
                <Icon name="clock" size={14} />
                <span>{t("workerOffline")}</span>
              </div>
            )}

            {(tab === "image" || tab === "video" || tab === "voice") && (
              <AiPromptWorkbench
                key={`${tab}-${promptNonce}`}
                universeId={universeId}
                path={path}
                planCode={status.planCode}
                limits={status.limits}
                provider={provider}
                editable={editable}
                images={images}
                fixedKind={tab === "voice" ? "audio" : tab}
                initialPrompt={promptDraft}
                initialReference={selectedRef}
                onPromptChange={setPromptDraft}
                onJobCreated={() => { void refreshQueue(); }}
                onSwitchToImage={() => setTab("image")}
              />
            )}

            {tab === "scene" && (
              <SceneGeneratorPanel
                path={path}
                planCode={status.planCode}
                enabled={status.limits.aiSceneGenerator}
                editable={editable}
                stories={stories}
                locations={places.map((p) => ({ value: p.versionId, label: p.name }))}
                characters={characters.map((c) => ({ value: c.versionId, label: c.name }))}
              />
            )}

            {tab === "jobs" && (
              <div className={css.queueList}>
                {jobs.length === 0 ? (
                  <p className={css.muted}>{t("emptyQueue")}</p>
                ) : (
                  jobs.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      path={path}
                      approved={job.assetId ? approvedIds.has(job.assetId) : false}
                      onApprove={approveAsset}
                      onCancel={cancelJob}
                    />
                  ))
                )}
              </div>
            )}
          </div>
        }
        right={{
          title: `${t("queuePanel")} (${jobs.length})`,
          icon: "history",
          defaultWidth: 332,
          minWidth: 250,
          maxWidth: 480,
          content: (
            <div className={css.queueList}>
              {jobs.length === 0 ? (
                <p className={css.muted}>{t("emptyQueue")}</p>
              ) : (
                jobs.map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    path={path}
                    approved={job.assetId ? approvedIds.has(job.assetId) : false}
                    onApprove={approveAsset}
                    onCancel={cancelJob}
                  />
                ))
              )}
            </div>
          ),
        }}
      />
    </section>
  );
}

function JobCard({
  job,
  path,
  approved,
  onApprove,
  onCancel,
}: {
  job: JobFeedItem;
  path: string;
  approved: boolean;
  onApprove: (assetId: string) => Promise<void>;
  onCancel: (jobId: string) => Promise<void>;
}) {
  const t = useTranslations("aiStudio");
  const isVideo = job.modelCode.startsWith("video");
  const isAudio = job.modelCode.startsWith("voice");
  const mediaSrc = job.assetId ? `/api/v1/assets/${job.assetId}/content` : null;

  return (
    <article className={css.jobCard}>
      <div className={css.jobHead}>
        <strong>{job.modelCode}</strong>
        <span className={`${css.pill} ${job.status === "COMPLETED" ? css.pillGreen : css.pillGold}`}>
          {t(`status.${job.status}`)}
        </span>
      </div>
      <small className={css.muted}>
        {job.provider === "fal" ? t("providerFal") : t("providerMock")} · {job.creditAmount} cr
      </small>
      {mediaSrc && job.status === "COMPLETED" && (
        <div className={css.jobMedia}>
          {isVideo ? (
            <video controls preload="metadata" src={mediaSrc} />
          ) : isAudio ? (
            <audio controls src={mediaSrc} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaSrc} alt={job.modelCode} />
          )}
        </div>
      )}
      <div className={css.actions}>
        {!terminalStatuses.has(job.status) && (
          <button type="button" className={css.btn} onClick={() => onCancel(job.id)}>
            {t("cancelJob")}
          </button>
        )}
        {job.assetId && job.status === "COMPLETED" && (
          <>
            <Link className={css.btn} href={`${path}/assets?asset=${job.assetId}`}>
              {t("openInMedia")}
            </Link>
            <button
              type="button"
              className={css.primaryBtn}
              disabled={approved}
              onClick={() => onApprove(job.assetId!)}
            >
              <Icon name="check" size={13} />
              {approved ? t("approvedBadge") : t("approveMedia")}
            </button>
          </>
        )}
      </div>
    </article>
  );
}
