import Link from "next/link";
import { getLocale, getMessages, getFormatter } from "next-intl/server";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { portableOmission } from "@/modules/export/portable-coverage";
import { z } from "zod";
import { listExportJobs } from "@/modules/export/jobs";
import { jobView, pageInput } from "@/modules/generation/contracts";
import { listJobs } from "@/modules/generation/service";
import { listRenderHistory } from "@/modules/render/service";
import { listOwnedProjectLabels } from "@/modules/universe/service";
import styles from "@/app/workspace.module.css";
import { Icon } from "@/app/studio-icon";
import { GenerationJobCard, RenderJobCard } from "./job-list";
import jobsStyles from "./jobs.module.css";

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
  const [generation, renders, exportList] = await Promise.all([
    view === "generation" ? listJobs(db, account.id, page) : undefined,
    render ? listRenderHistory(db, account.id, page) : undefined,
    exportsView ? listExportJobs(db, account.id) : undefined,
  ]);
  const items = renders?.items ?? generation?.items ?? [];
  const projects = await listOwnedProjectLabels(account.id, [...new Set(items.map(({ universeId }) => universeId))]);
  const byProject = new Map(projects.map((project) => [project.id, { name: project.name, archived: Boolean(project.archivedAt) }]));
  const base = `/${locale}/studio/jobs`;
  const copyJobs = copy.jobsPage;
  const copyExports = copy.exportQueue;
  const nextCursor = renders?.nextCursor ?? generation?.nextCursor;
  function href(targetView: "generation" | "render" | "exports", cursor?: string) {
    const params = new URLSearchParams();
    if (targetView !== "generation") params.set("view", targetView);
    if (page.limit !== 20) params.set("limit", String(page.limit));
    if (cursor) params.set("cursor", cursor);
    return params.size ? `${base}?${params}` : base;
  }

  return <>
    <h1 className={styles.title}>{copy.generation.jobs}</h1>
    <p className={styles.intro}>{copyJobs.description}</p>
    <nav className={jobsStyles.tabs} aria-label={copy.generation.jobs}>
      <Link aria-current={view === "generation" ? "page" : undefined} href={href("generation")}>
        <Icon name="sparkles" size={16} />{copyJobs.generation}
      </Link>
      <Link aria-current={render ? "page" : undefined} href={href("render")}>
        <Icon name="film" size={16} />{copyJobs.render}
      </Link>
      <Link aria-current={exportsView ? "page" : undefined} href={href("exports")}>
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
            return (
              <article key={job.id} className={styles.panel} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                <div>
                  <strong>{kindLabel}</strong>
                  <p style={{ margin: "0.25rem 0 0", fontSize: "0.86rem", opacity: 0.8 }}>
                    {job.fileName ?? job.id.slice(0, 8)} · {expired ? "EXPIRED" : job.status}{partial ? ` · ${copyExports.partialTitle}` : ""}
                    {job.errorCode ? ` · ${job.errorCode}` : ""}
                    {job.bytes ? ` · ${Math.max(1, Math.round(job.bytes / 1024))} KB` : ""}
                  </p>
                  {job.expiresAt && <p>{copyExports.expiresLabel} {format.dateTime(job.expiresAt, { dateStyle: "medium", timeStyle: "short" })}</p>}
                  {partial && <ul>{omissions.data.map((item) => <li key={item.assetId}>{item.title} · {copyExports.omissionReasons[item.reason]}</li>)}</ul>}
                  {(expired || job.status === "FAILED") && <Link href={job.universeId
                    ? `/${locale}/studio/universes/${job.universeId}/assets` : `/${locale}/studio/settings`}>{copyExports.recreate}</Link>}
                </div>
                {job.status === "COMPLETED" && !expired && (
                  <a className={styles.primary} href={`/api/v1/exports/${job.id}/download`}>
                    {copyExports.downloadAction}
                  </a>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <section className={jobsStyles.empty}>
          <span className={jobsStyles.emptyIcon} aria-hidden="true">
            <Icon name="download" size={22} />
          </span>
          <h2 className={jobsStyles.emptyTitle}>{copyExports.emptyTitle}</h2>
          <p className={jobsStyles.emptyText}>{copyExports.emptyHint}</p>
        </section>
      )
    ) : (
      <>
    {!items.length && <section className={jobsStyles.empty}>
      <span className={jobsStyles.emptyIcon} aria-hidden="true">
        <Icon name={render ? "film" : "sparkles"} size={22} />
      </span>
      <h2 className={jobsStyles.emptyTitle}>{page.cursor ? copyJobs.noOlder : render ? copyJobs.renderEmpty : copyJobs.generationEmpty}</h2>
      <p className={jobsStyles.emptyText}>{page.cursor ? copyJobs.latestHint : render ? copyJobs.renderHint : copyJobs.generationHint}</p>
      {!page.cursor && <Link className={`${styles.secondary} ${jobsStyles.emptyAction}`} href={`/${locale}/studio`}>{copy.hub.goToProjects}</Link>}
    </section>}
    <div className={jobsStyles.list}>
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
    </div>
    {(page.cursor || nextCursor) && <nav className={jobsStyles.pagination} aria-label={copyJobs.historyNavigation}>
      {page.cursor && <Link className={styles.secondary} href={href(render ? "render" : "generation")}>{copyJobs.latest}</Link>}
      {nextCursor && <Link className={styles.secondary} href={href(render ? "render" : "generation", nextCursor)}>{copy.generation.more}</Link>}
    </nav>}
      </>
    )}
  </>;
}
