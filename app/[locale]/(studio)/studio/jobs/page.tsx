import { getLocale, getMessages } from "next-intl/server";
import styles from "@/app/workspace.module.css";
import { getDatabase } from "@/db/client";
import { requireAccount } from "@/lib/auth/session";
import { jobView, pageInput } from "@/modules/generation/contracts";
import { listJobs } from "@/modules/generation/service";
import { JobList } from "./job-list";

export default async function JobsPage({ searchParams }: PageProps<"/[locale]/studio/jobs">) {
  const [locale, { generation: copy }, query] = await Promise.all([getLocale(), getMessages(), searchParams]);
  const account = await requireAccount(locale);
  const page = pageInput.safeParse(query);
  const jobs = await listJobs(getDatabase(), account.id, page.success ? page.data : { limit: 20 });
  const items = jobs.items.map((job) => jobView.parse({
    ...job, createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(),
    cancelRequestedAt: job.cancelRequestedAt?.toISOString() ?? null,
  }));
  return (
    <>
      <h1 className={styles.title}>{copy.jobs}</h1>
      <p className={styles.intro}>{copy.simulation}</p>
      <JobList initial={items} copy={copy} locale={locale} />
      {jobs.nextCursor && <a className={styles.breadcrumb} href={`?cursor=${jobs.nextCursor}`}>{copy.more}</a>}
    </>
  );
}
