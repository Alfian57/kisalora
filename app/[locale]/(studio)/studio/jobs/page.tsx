import Link from "next/link";
import { getLocale, getMessages, getFormatter } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { portableOmission } from "@/modules/export/portable-coverage";
import { z } from "zod";
import { listExportJobsPage } from "@/modules/export/jobs";
import { jobView, pageInput } from "@/modules/generation/contracts";
import { listJobs } from "@/modules/generation/service";
import { listRenderHistory } from "@/modules/render/service";
import { listOwnedProjectLabels } from "@/modules/universe/service";
import styles from "@/app/workspace.module.css";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { GenerationJobCard, RenderJobCard } from "./job-list";
import jobsStyles from "./jobs.module.css";
import hub from "../hub/studio-hub-ui.module.css";
import { StudioHubHeader, StudioHubEmpty } from "../hub/studio-hub-ui";

export const instant = false;

export default async function JobsPage({ searchParams }: PageProps<"/[locale]/studio/jobs">) {
  const [locale, copy, query, format] = await Promise.all([getLocale(), getMessages(), searchParams, getFormatter()]);
  const account = await requireAccount(locale);
  const parsed = pageInput.safeParse(query);
  const page = parsed.success ? parsed.data : { limit: 20 };
  const view = query.view === "render" ? "render" : query.view === "exports" ? "exports" : "generation";
  const render = view === "render";
  const exportsView = view === "exports";
  const db = getDatabase();
  const [generation, renders, exportPage] = await Promise.all([
    view === "generation" ? listJobs(db, account.id, page) : undefined,
    render ? listRenderHistory(db, account.id, page) : undefined,
    exportsView ? listExportJobsPage(db, account.id, { page: page.page ?? 1, limit: page.limit }) : undefined,
  ]);
  const exportList = exportPage?.items;
  const items = renders?.items ?? generation?.items ?? [];
  const projects = await listOwnedProjectLabels(account.id, [...new Set(items.map(({ universeId }) => universeId))]);
  const byProject = new Map(projects.map((project) => [project.id, { name: project.name, archived: Boolean(project.archivedAt) }]));
  const base = `/${locale}/studio/jobs`;
  const copyJobs = copy.jobsPage;
  const copyExports = copy.exportQueue;
  const activePageData = exportsView ? exportPage : render ? renders : generation;
  function href(targetView: "generation" | "render" | "exports") {
    const params = new URLSearchParams();
    if (targetView !== "generation") params.set("view", targetView);
    if (page.limit !== 20) params.set("limit", String(page.limit));
    return params.size ? `${base}?${params}` : base;
  }

  return <div className={jobsStyles.page}>
    <StudioHubHeader title={copy.generation.jobs} description={copyJobs.description} />
    <nav className={hub.filterTabs} aria-label={copy.generation.jobs}>
      <Link className={hub.filterTab} aria-current={view === "generation" ? "page" : undefined} href={href("generation")}>
        <Icon name="sparkles" size={16} />{copyJobs.generation}
      </Link>
      <Link className={hub.filterTab} aria-current={render ? "page" : undefined} href={href("render")}>
        <Icon name="film" size={16} />{copyJobs.render}
      </Link>
      <Link className={hub.filterTab} aria-current={exportsView ? "page" : undefined} href={href("exports")}>
        <Icon name="download" size={16} />{copyExports.tabLabel}
      </Link>
    </nav>
    {exportsView ? (
      exportList && exportList.length > 0 ? (
        <div className={jobsStyles.list}>
          {exportList.map((job) => {
            const expired = job.status === "EXPIRED" || Boolean(job.expiresAt && job.expiresAt <= new Date());
            const omissions = z.array(portableOmission).safeParse(job.spec.omissions);
            const partial = omissions.success && omissions.data.length > 0;
            const kindLabel = job.kind === "portable_pack"
              ? copyExports.kindPortable
              : job.kind === "assets_zip"
                ? copyExports.kindAssets
                : copyExports.kindAccount;
            const status = expired ? "EXPIRED" : job.status;
            return (
              <article key={job.id} className={jobsStyles.card}>
                <div className={jobsStyles.head}>
                  <div className={jobsStyles.identity}>
                    <Icon name="download" size={20} className={jobsStyles.jobIcon} />
                    <div>
                      <h2 className={jobsStyles.cardTitle}>{kindLabel}</h2>
                      <p className={jobsStyles.updated}>{job.fileName ?? job.id.slice(0, 8)}</p>
                    </div>
                  </div>
                  <span className={jobsStyles.status} data-status={status}>
                    {status === "EXPIRED" ? copyExports.expiredStatus : copy.generation.status[status]}
                  </span>
                </div>
                <div className={jobsStyles.details}>
                  {job.bytes ? <p>{Math.max(1, Math.round(job.bytes / 1024)).toLocaleString(locale)} KB</p> : null}
                  {job.expiresAt && <p>{copyExports.expiresLabel} · {format.dateTime(job.expiresAt, { dateStyle: "medium", timeStyle: "short" })}</p>}
                  {job.errorCode && <p className={jobsStyles.errorText}>{job.errorCode}</p>}
                  {partial && <details className={jobsStyles.omissions}>
                    <summary>{copyExports.partialTitle} ({omissions.data.length})</summary>
                    <ul>{omissions.data.map((item) => <li key={item.assetId}>{item.title} · {copyExports.omissionReasons[item.reason]}</li>)}</ul>
                  </details>}
                </div>
                {(expired || job.status === "FAILED" || job.status === "COMPLETED") && (
                  <div className={jobsStyles.actions}>
                    {(expired || job.status === "FAILED") && <Link className={styles.secondary} href={job.universeId
                      ? `/${locale}/studio/universes/${job.universeId}/assets` : `/${locale}/studio/settings`}>{copyExports.recreate}</Link>}
                    {job.status === "COMPLETED" && !expired && <a className={styles.primary} href={`/api/v1/exports/${job.id}/download`}>
                      <Icon name="download" size={15} />{copyExports.downloadAction}
                    </a>}
                  </div>
                )}
              </article>
            );
          })}
        {exportPage && (
          <StudioPagination
            page={exportPage.page}
            totalPages={exportPage.totalPages}
            total={exportPage.total}
            pageSize={exportPage.limit}
            itemCount={exportPage.items.length}
          />
        )}
        </div>
      ) : (
        <StudioHubEmpty icon="download" title={copyExports.emptyTitle} description={copyExports.emptyHint} />
      )
    ) : (
      <>
        {!items.length && <StudioHubEmpty
          icon={render ? "film" : "sparkles"}
          title={page.cursor ? copyJobs.noOlder : render ? copyJobs.renderEmpty : copyJobs.generationEmpty}
          description={page.cursor ? copyJobs.latestHint : render ? copyJobs.renderHint : copyJobs.generationHint}
          action={!page.cursor ? <Link className={styles.secondary} href={`/${locale}/studio`}>{copy.hub.goToProjects}</Link> : undefined}
        />}
        {items.length > 0 && <div className={jobsStyles.list}>
          {generation?.items.map((job) => <GenerationJobCard key={`${job.id}:${job.updatedAt.toISOString()}`}
            initial={jobView.parse({ ...job, createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(),
              cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null })}
            project={byProject.get(job.universeId)} copy={copy.generation} ui={copyJobs} locale={locale} />)}
          {renders?.items.map((job) => <RenderJobCard key={`${job.id}:${job.updatedAt.toISOString()}:${job.hasRetry}`}
            initial={{ id: job.id, status: job.status, outputAssetId: job.outputAssetId, updatedAt: job.updatedAt.toISOString(),
              outputReadyAt: job.outputReadyAt?.toISOString() ?? null, watermark: Boolean(job.watermark) }}
            universeId={job.universeId} storyId={job.storyAvailable ? job.storyId : null} canRetryStory={!job.storyId || job.storyAvailable}
            height={job.height} hasRetry={job.hasRetry} latestHref={href("render")} project={byProject.get(job.universeId)}
            copy={copy.renderExport} ui={copyJobs} locale={locale} />)}
        </div>}
        {activePageData && (
          <StudioPagination
            page={activePageData.page}
            totalPages={activePageData.totalPages}
            total={activePageData.total}
            pageSize={activePageData.limit}
            itemCount={items.length}
          />
        )}
      </>
    )}
  </div>;
}
