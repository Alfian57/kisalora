import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

export function RestrictedAdminShell({ copy }: { copy: Copy }) {
  const metrics = [copy.accounts, copy.universes, copy.images, copy.allMedia, copy.worker, copy.generationQueue];

  return <>
    <h1 className={workspace.title}>{copy.title}</h1>
    <section className={styles.section} aria-labelledby="restricted-admin-overview-title">
      <h2 className={workspace.cardTitle} id="restricted-admin-overview-title">{copy.operations}</h2>
      <dl className={workspace.grid}>
        {metrics.map((label) => <div className={workspace.panel} key={label}>
          <dt>{label}</dt><dd className={workspace.cardText}>—</dd>
        </div>)}
      </dl>
      <div className={styles.restrictedRows}>
        <div className={styles.restrictedPanel}><h3>{copy.failedJobs}</h3></div>
        <div className={styles.restrictedPanel}><h3>{copy.recentWebhooks}</h3></div>
      </div>
    </section>
  </>;
}
