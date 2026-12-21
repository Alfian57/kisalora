import Link from "next/link";
import { getFormatter, getLocale, getMessages, getTranslations } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { Icon } from "@/app/studio-icon";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { jobView, pageInput } from "@/modules/generation/contracts";
import { listJobs } from "@/modules/generation/service";
import { listRenderJobs } from "@/modules/render/service";
import { getProjectHub } from "@/modules/universe/hub";
import { studioPath } from "@/modules/universe/preferences";
import { JobList } from "./job-list";

export const instant = false;

export default async function JobsPage({ searchParams }: PageProps<"/[locale]/studio/jobs">) {
  const [locale, { generation: copy, renderExport }, query, t, format] = await Promise.all([
    getLocale(), getMessages(), searchParams, getTranslations("hub"), getFormatter(),
  ]);
  const account = await requireAccount(locale);
  const page = pageInput.safeParse(query);
  const db = getDatabase();
  const [jobs, renders, { projects }] = await Promise.all([
    listJobs(db, account.id, page.success ? page.data : { limit: 20 }),
    listRenderJobs(db, account.id),
    getProjectHub(account.id),
  ]);
  const byProject = new Map(projects.filter((project) => !project.deletedAt).map((project) => [project.id, project.name]));
  const statuses = renderExport.status;
  const items = jobs.items.map((job) => jobView.parse({
    ...job, createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(),
    cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null,
  }));
  return (
    <>
      <h1 className={styles.title}>{copy.jobs}</h1>
      <p className={styles.intro}>{copy.simulation}</p>
      <section className={styles.panel} aria-label={t("renderHistory")}>
        <h2 className={styles.cardTitle}>{t("renderHistory")}</h2>
        {renders.length ? <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead><tr><th>{t("home")}</th><th>{t("export")}</th><th>{t("recent")}</th><th>{t("projectActions")}</th></tr></thead>
            <tbody>
              {renders.map((job) => {
                const project = byProject.get(job.universeId);
                const base = `/${locale}/studio/universes/${job.universeId}`;
                return <tr key={job.id}>
                  <td>{project || "—"}</td>
                  <td>{statuses[job.status]} · {job.height}p</td>
                  <td>{format.dateTime(job.updatedAt, { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td><div className={styles.actions}>
                    {project && job.storyId && <Link className={styles.secondary} href={studioPath(base, "export", job.storyId)}>
                      {t("renderOpen")}
                    </Link>}
                    {project && job.status === "COMPLETED" && <a className={styles.secondary}
                      href={`/api/v1/assets/${job.outputAssetId}/content?download`}>
                      <Icon name="download" />{renderExport.download}
                    </a>}
                  </div></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div> : <p className={styles.cardText}>{t("renderEmpty")}</p>}
      </section>
      <JobList initial={items} copy={copy} locale={locale} />
      {jobs.nextCursor && <a className={styles.breadcrumb} href={`?cursor=${jobs.nextCursor}`}>{copy.more}</a>}
    </>
  );
}
