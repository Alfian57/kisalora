import type messages from "@/messages/en.json";
import { AdminHeading } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

export function RestrictedAdminShell({ copy }: { copy: Copy }) {
  const metrics = [copy.accounts, copy.universes, copy.images, copy.allMedia];

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="home" title={copy.title} description={copy.overviewDescription} />
      <section className={styles.sectionStack} aria-labelledby="restricted-admin-overview-title">
        <h2 className={styles.sectionTitle} id="restricted-admin-overview-title">{copy.operations}</h2>
        <dl className={styles.metricGrid}>
          {metrics.map((label) => (
            <div className={styles.metric} key={label}>
              <dt>{label}</dt>
              <dd className={styles.metricValue}>—</dd>
            </div>
          ))}
        </dl>
        <div className={styles.restrictedRows}>
          <div className={styles.restrictedPanel}><h3>{copy.failedJobs}</h3></div>
          <div className={styles.restrictedPanel}><h3>{copy.recentWebhooks}</h3></div>
        </div>
      </section>
    </div>
  );
}
