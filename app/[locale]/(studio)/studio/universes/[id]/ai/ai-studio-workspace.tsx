"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { StudioHubEmpty } from "@/app/[locale]/(studio)/studio/hub/studio-hub-ui";
import { useBrowseUrl } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { MediaPreviewSkeleton } from "@/app/studio-skeletons";
import { parsePageParam } from "@/lib/pagination";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { terminalStatuses } from "@/modules/generation/contracts";
import type { AiCapabilityFlags } from "@/modules/generation/provider-availability";
import type { PlanLimits } from "@/modules/plans/catalog";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { ResizableColumns } from "../resizable-panels";
import { AiPromptWorkbench } from "./ai-prompt-drawer";
import { AudioLabPanel } from "./audio-lab-panel";
import { SceneGeneratorPanel } from "./scene-generator-panel";
import {
  UniverseContextPanel,
  type ContextEntityItem,
  type ContextRelationshipItem,
} from "./universe-context-panel";
import css from "./ai-studio.module.css";

type StudioTab = "image" | "video" | "scene" | "voice" | "audioLab";

export type JobFeedItem = {
  id: string;
  status: "QUEUED" | "PROCESSING" | "SAVING" | "COMPLETED" | "FAILED" | "CANCELLED" | "RECONCILIATION";
  modelCode: string;
  creditAmount: number;
  assetId: string | null;
  provider: "mock" | "elevenlabs" | "vertex" | "alibaba" | "nexabot" | "openrouter" | "direct";
  createdAt: string;
  approvedAt: string | null;
  cancelRequestedAt: string | null;
};

type Props = {
  universeId: string;
  path: string;
  editable: boolean;
  creativeConfig: NormalizedCreativeConfig;
  initialTab?: string;
  initialPrompt?: string;
  initialRefs?: string[];
  status: {
    available: boolean;
    providerMode: "off" | "mock" | "live";
    workerOnline: boolean;
    restrictedMediaAllowed: boolean;
    availableCredits: number;
    planCode: string;
    limits: PlanLimits;
    models?: Array<{ code: string }>;
    capabilities?: AiCapabilityFlags;
  };
  characters: ContextEntityItem[];
  places: ContextEntityItem[];
  worldEntries: ContextEntityItem[];
  relationships: ContextRelationshipItem[];
  worldStyleTitle: string;
  worldStyle: string;
  stories: Array<{ value: string; label: string }>;
  images: Array<{ id: string; title: string }>;
  videos?: Array<{ id: string; title: string }>;
  audios?: Array<{ id: string; title: string }>;
  voiceOptions?: Array<{ id: string; label: string; group: "project" | "curated" }>;
  initialJobs: JobFeedItem[];
  initialJobsPagination: { page: number; totalPages: number; total: number; limit: number };
};

const validTabs: readonly StudioTab[] = ["image", "video", "scene", "voice", "audioLab"];

export function AiStudioWorkspace({
  universeId,
  path,
  editable,
  creativeConfig,
  initialTab,
  initialPrompt = "",
  initialRefs = [],
  status,
  characters,
  places,
  worldEntries,
  relationships,
  worldStyleTitle,
  worldStyle,
  stories,
  images,
  videos = [],
  audios = [],
  voiceOptions = [],
  initialJobs,
  initialJobsPagination,
}: Props) {
  const t = useTranslations("aiStudio");
  const router = useRouter();
  const { params, pushLocal } = useBrowseUrl();
  const urlTab = params.get("tab");
  const tab: StudioTab = validTabs.includes(urlTab as StudioTab)
    ? (urlTab as StudioTab)
    : validTabs.includes(initialTab as StudioTab)
      ? (initialTab as StudioTab)
      : "image";

  function selectTab(next: StudioTab) {
    if (next === tab && urlTab === next) return;
    pushLocal({ tab: next });
  }
  const [promptDraft, setPromptDraft] = useState(initialPrompt);
  const [scenePromptDraft, setScenePromptDraft] = useState(initialPrompt);
  const [selectedRefs, setSelectedRefs] = useState<string[]>(initialRefs);
  const [referenceLimit, setReferenceLimit] = useState(6);
  const [jobs, setJobs] = useState<JobFeedItem[]>(initialJobs);
  const [jobsPagination, setJobsPagination] = useState(initialJobsPagination);
  const [approvedIds, setApprovedIds] = useState<Set<string>>(() => new Set());

  const urlJobsPage = parsePageParam(params.get("jobsPage"), initialJobsPagination.page);
  const hasActiveJobs = jobs.some((job) => !terminalStatuses.has(job.status));

  const refreshQueue = useCallback(async (targetPage = urlJobsPage) => {
    try {
      const jobsRes = await fetch(
        `/api/v1/generation/jobs?limit=${initialJobsPagination.limit}&page=${targetPage}&universeId=${encodeURIComponent(universeId)}`,
        { cache: "no-store" },
      );
      if (jobsRes.ok) {
        const json = (await jobsRes.json()) as {
          data?: JobFeedItem[];
          meta?: { total?: number; page?: number; totalPages?: number; limit?: number };
        };
        if (Array.isArray(json.data)) {
          setJobs(json.data);
          if (json.meta && typeof json.meta.total === "number" && typeof json.meta.totalPages === "number") {
            setJobsPagination({
              page: json.meta.page ?? targetPage,
              totalPages: json.meta.totalPages,
              total: json.meta.total,
              limit: json.meta.limit ?? initialJobsPagination.limit,
            });
          }
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [universeId, urlJobsPage, initialJobsPagination.limit]);

  useEffect(() => {
    if (urlJobsPage === jobsPagination.page) return;
    const timer = window.setTimeout(() => { void refreshQueue(urlJobsPage); }, 0);
    return () => window.clearTimeout(timer);
  }, [urlJobsPage, jobsPagination.page, refreshQueue]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => { void refreshQueue(urlJobsPage); }, 2500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, refreshQueue, urlJobsPage]);

  const activePromptDraft = tab === "scene" ? scenePromptDraft : promptDraft;
  const maxRefsForTab = tab === "voice" ? 0 : tab === "scene" ? 6 : referenceLimit;
  const activeRefsForTab = tab === "voice" ? [] : selectedRefs;

  function toggleContextSnippet(snippet: string) {
    const clean = snippet.trim();
    if (!clean) return;
    const setter = tab === "scene" ? setScenePromptDraft : setPromptDraft;
    setter((prev) => {
      if (prev.includes(clean)) {
        const lines = prev.split("\n").filter((line) => line.trim() !== clean);
        const joined = lines.join("\n").trim();
        if (joined !== prev.trim()) return joined;
        return prev.replace(clean, "").replace(/\n{3,}/g, "\n\n").trim();
      }
      return (prev.trim() ? `${prev.trim()}\n${clean}` : clean).slice(0, 2000);
    });
  }

  function toggleReference(imageId: string) {
    setSelectedRefs((prev) => {
      if (prev.includes(imageId)) return prev.filter((id) => id !== imageId);
      if (prev.length >= maxRefsForTab) return prev;
      return [...prev, imageId];
    });
  }

  async function approveAsset(assetId: string) {
    const res = await fetch(`/api/v1/asset-versions/${assetId}/approve`, { method: "POST" });
    if (!res.ok) {
      notifyError(t("approveFailed"));
      return;
    }
    setApprovedIds((prev) => new Set(prev).add(assetId));
    notifySuccess(t("approvedBadge"));
    router.refresh();
  }

  async function cancelJob(jobId: string) {
    const res = await fetch(`/api/v1/generation/jobs/${jobId}/cancel`, { method: "POST" });
    if (!res.ok) {
      notifyError(t("cancelFailed"));
      return;
    }
    const { data } = await res.json() as { data: JobFeedItem };
    setJobs((previous) => previous.map((job) => job.id === data.id ? data : job));
    notifySuccess(data.status === "CANCELLED" ? t("jobCancelled") : t("cancelRequested"));
    await refreshQueue();
  }

  const provider = status.providerMode === "live" ? "live" as const : "mock" as const;

  return (
    <section className={css.workspace}>
      <header className={css.toolbar}>
        <div className={css.toolbarTitle}>
          <Icon name="sparkles" size={18} />
          <h1>{t("title")}</h1>
        </div>

        <div className={css.tabs} role="tablist" aria-label={t("title")} data-tour="ai-tabs">
          {(["image", "video", "scene", "voice", "audioLab"] as const).map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              className={css.tab}
              aria-selected={tab === entry}
              onClick={() => selectTab(entry)}
            >
              <Icon
                name={
                  entry === "image" ? "image"
                    : entry === "video" ? "film"
                      : entry === "scene" ? "storyboard"
                        : entry === "audioLab" ? "sliders" : "mic"
                }
                size={14}
              />
              {t(`tabs.${entry}`)}
            </button>
          ))}
        </div>
      </header>

      <ResizableColumns
        storageKey="ai-studio"
        left={{
          tourId: "ai-context",
          title: t("contextPanel"),
          icon: "layers",
          defaultWidth: 304,
          minWidth: 230,
          maxWidth: 440,
          content: (
            <div>
              <UniverseContextPanel
                path={path}
                activeTab={tab === "audioLab" ? "voice" : tab}
                promptDraft={activePromptDraft}
                worldStyleTitle={worldStyleTitle}
                worldStyle={worldStyle}
                characters={characters}
                places={places}
                worldEntries={worldEntries}
                relationships={relationships}
                images={images}
                selectedRefIds={activeRefsForTab}
                maxRefs={maxRefsForTab}
                onTogglePromptSnippet={toggleContextSnippet}
                onToggleReference={toggleReference}
                onClearReferences={() => setSelectedRefs([])}
              />
            </div>
          ),
        }}
        center={
          <div className={css.stage} data-tour="ai-workbench">
            {(tab === "image" || tab === "video" || tab === "voice") && (
              <AiPromptWorkbench
                key={tab}
                universeId={universeId}
                path={path}
                planCode={status.planCode}
                limits={status.limits}
                provider={provider}
                editable={editable}
                images={images}
                fixedKind={tab === "voice" ? "audio" : tab}
                promptExpandAvailable={status.capabilities?.promptExpand ?? true}
                externalPrompt={promptDraft}
                externalReferences={activeRefsForTab}
                onPromptChange={setPromptDraft}
                onReferencesChange={setSelectedRefs}
                onReferenceLimitChange={setReferenceLimit}
                onJobCreated={() => { void refreshQueue(); }}
                onSwitchToImage={() => selectTab("image")}
              />
            )}

            {tab === "audioLab" && (
              <AudioLabPanel
                universeId={universeId}
                path={path}
                planCode={status.planCode}
                limits={status.limits}
                provider={provider}
                editable={editable}
                videos={videos}
                audios={audios}
                voiceOptions={voiceOptions}
                restrictedMediaAllowed={status.restrictedMediaAllowed}
                availableModelCodes={status.models?.map((m) => m.code)}
                onJobCreated={() => { void refreshQueue(); }}
              />
            )}

            {tab === "scene" && (
              <SceneGeneratorPanel
                path={path}
                planCode={status.planCode}
                enabled={status.limits.aiSceneGenerator}
                editable={editable}
                creativeConfig={creativeConfig}
                stories={stories}
                locations={places.map((p) => ({ value: p.versionId, label: p.name }))}
                characters={characters.map((c) => ({ value: c.versionId, label: c.name }))}
                externalPrompt={scenePromptDraft}
                onPromptChange={setScenePromptDraft}
              />
            )}
          </div>
        }
        right={{
          tourId: "ai-queue",
          title: `${t("queuePanel")} (${jobsPagination.total})`,
          icon: "history",
          defaultWidth: 332,
          minWidth: 250,
          maxWidth: 480,
          content: (
            <div className={css.queueList}>
              {jobs.length === 0 ? (
                <StudioHubEmpty embedded headingLevel={3} icon="history" title={t("queuePanel")} description={t("emptyQueue")} />
              ) : (
                <>
                  {jobs.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      path={path}
                      approved={Boolean(job.approvedAt || (job.assetId && approvedIds.has(job.assetId)))}
                      onApprove={approveAsset}
                      onCancel={cancelJob}
                    />
                  ))}
                  <StudioPagination
                    compact
                    local
                    paramName="jobsPage"
                    page={jobsPagination.page}
                    totalPages={jobsPagination.totalPages}
                    total={jobsPagination.total}
                    pageSize={jobsPagination.limit}
                    itemCount={jobs.length}
                    onPageChange={(nextPage) => { void refreshQueue(nextPage); }}
                  />
                </>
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
  const isAudio = job.modelCode.startsWith("voice") || job.modelCode.startsWith("audio");
  const mediaSrc = job.assetId ? `/api/v1/assets/${job.assetId}/content` : null;

  return (
    <article className={css.jobCard}>
      <div className={css.jobHead}>
        <strong>{job.modelCode}</strong>
        <span className={job.status === "COMPLETED" ? css.statusDone : css.statusActive}>
          {job.cancelRequestedAt && !terminalStatuses.has(job.status) ? t("cancelRequested") : t(`status.${job.status}`)}
        </span>
      </div>
      <small className={css.muted}>
        {job.provider === "mock"
          ? t("providerMock")
          : job.provider === "elevenlabs"
            ? t("providerElevenLabs")
            : job.provider === "vertex"
              ? "Vertex AI"
              : job.provider === "alibaba"
                ? "Alibaba Model Studio"
                : job.provider === "nexabot"
                  ? "NexaBot"
                  : "LLM"} · {job.creditAmount} cr
      </small>
      {!terminalStatuses.has(job.status) && (
        <div className={css.jobMedia}>
          <MediaPreviewSkeleton
            kind={isAudio ? "audio" : isVideo ? "video" : "image"}
            label={t(`status.${job.status}`)}
          />
        </div>
      )}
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
        {(job.status === "QUEUED" || job.status === "PROCESSING") && !job.cancelRequestedAt && (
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
