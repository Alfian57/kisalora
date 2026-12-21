import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

export function RestrictedAdminShell({ copy, locale }: { copy: Copy; locale: Locale }) {
  const metrics = [copy.accounts, copy.universes, copy.images, copy.allMedia, copy.worker, copy.generationQueue];

  return <div aria-hidden="true" className={styles.restrictedShell} inert>
    <header className={styles.header}>
      <a className={styles.brand} href={`/${locale}`}>Kisalora · {copy.title}</a>
      <nav aria-label={copy.locale} className={styles.headerActions}>
        <a href={`/${locale === "en" ? "id" : "en"}/admin`}>{locale === "en" ? "ID" : "EN"}</a>
        <a href={`/${locale}`}>{copy.home}</a>
        <span className={styles.restrictedSignOut}>{copy.signOut}</span>
      </nav>
    </header>
    <main className={workspace.content}>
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
    </main>
  </div>;
}
