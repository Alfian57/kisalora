"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { AccountLookup } from "./account-lookup";
import { BillingReviews } from "./billing-reviews";
import { ModelSettings, PlanCatalogControls } from "./catalog-controls";
import type { AdminModelVersion, AdminOverviewData, AdminPlanVersion } from "./admin-types";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

const auth = createAuthClient();
type Copy = typeof messages.admin;

export function AdminConsole({ children, copy, locale, models, overview, plans, paymentMode }: {
  children: ReactNode;
  copy: Copy;
  locale: Locale;
  models: AdminModelVersion[];
  overview: AdminOverviewData;
  plans: AdminPlanVersion[];
  paymentMode: string;
}) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const number = new Intl.NumberFormat(locale);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const formatBytes = (bytes: number) => `${number.format(bytes / (bytes >= 1_000_000_000 ? 1_000_000_000 : 1_000_000))} ${bytes >= 1_000_000_000 ? "GB" : "MB"}`;
  const formatDate = (value: Date | string | null | undefined) => value ? dateTime.format(new Date(value)) : copy.notAvailable;
  const money = (microUsd: number | null) => microUsd === null ? copy.notAvailable
    : `$${number.format(microUsd / 1_000_000)} USD`;
  const statusCounts = (items: Array<{ status: string; total: number }>) => items
    .map((item) => `${item.status}: ${number.format(item.total)}`).join(" · ") || "0";

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await auth.signOut();
    } finally {
      router.replace(`/${locale}/sign-in`);
      router.refresh();
    }
  }

  return <>
    <header className={styles.header}>
      <a className={styles.brand} href={`/${locale}`}>Kisalora · {copy.title}</a>
      <nav aria-label={copy.locale} className={styles.headerActions}>
        <a href={`/${locale === "en" ? "id" : "en"}/admin`}>{locale === "en" ? "ID" : "EN"}</a>
        <a href={`/${locale}`}>{copy.home}</a>
        <button className={styles.signOut} disabled={signingOut} onClick={() => void signOut()} type="button">{copy.signOut}</button>
      </nav>
    </header>
    <h1 className={workspace.title}>{copy.title}</h1>
    <section className={styles.section} aria-labelledby="admin-overview-title">
      <h2 className={workspace.cardTitle} id="admin-overview-title">{copy.operations}</h2>
      <dl className={workspace.grid}>
        <Metric label={copy.accounts} value={number.format(overview.accounts)} />
        <Metric label={copy.universes} value={number.format(overview.universes)} />
        <Metric label={copy.images} value={`${number.format(overview.images)} · ${formatBytes(overview.imageBytes)}`} />
        <Metric label={copy.allMedia} value={`${number.format(overview.media.files)} · ${formatBytes(overview.media.bytes)}`} />
        <Metric label={copy.worker} value={`${copy.lastHeartbeat}: ${formatDate(overview.worker.lastSeenAt)}`} />
        <Metric label={copy.generationQueue} value={statusCounts(overview.queue.generation)} />
        <Metric label={copy.renderQueue} value={statusCounts(overview.queue.renders)} />
        <Metric label={copy.pendingOutbox} value={number.format(overview.queue.pendingOutbox)} />
        <Metric label={copy.generationProvider} value={overview.provider.generationMode} />
        <Metric label={copy.paymentProvider} value={overview.provider.paymentMode} />
        <Metric label={copy.estimatedSpendToday} value={`${money(overview.provider.estimatedSpendTodayMicroUsd)} / ${money(overview.provider.dailyBudgetMicroUsd)}`} />
        <Metric label={copy.estimatedSpendMonth} value={`${money(overview.provider.estimatedSpendMonthMicroUsd)} / ${money(overview.provider.monthlyBudgetMicroUsd)}`} />
        <Metric label={copy.webhookCount} value={number.format(overview.billing.webhookCount)} />
        <Metric label={copy.webhookFailures} value={number.format(overview.billing.webhookFailureCount)} />
        <Metric label={copy.latestWebhook} value={overview.billing.latestWebhook
          ? `${overview.billing.latestWebhook.eventType} · ${overview.billing.latestWebhook.paymentMode} · ${formatDate(overview.billing.latestWebhook.receivedAt)}`
          : copy.notAvailable} />
        <Metric label={copy.storageDisk} value={overview.storage.disk
          ? `${copy.diskUsed}: ${formatBytes(overview.storage.disk.usedBytes)} · ${copy.diskFree}: ${formatBytes(overview.storage.disk.freeBytes)}`
          : copy.notAvailable} />
        <Metric label={copy.lastBackup} value={formatOperational(overview.storage.backups, formatDate, copy.backupMissing)} />
        <Metric label={copy.restoreDrill} value={formatOperational(overview.storage.restore, formatDate, copy.restoreMissing)} />
      </dl>
      <div className={styles.failureGrid}>
        <section aria-labelledby="generation-failure-title">
          <h3 id="generation-failure-title">{copy.failedJobs}</h3>
          {!overview.queue.generationFailures.length && <p>{copy.noFailures}</p>}
          {overview.queue.generationFailures.map((job) => <p className={styles.failure} key={job.id}>
            {job.id.slice(0, 8)} · {job.status} · {job.modelCode} · {job.errorCode ?? copy.notAvailable} · {formatDate(job.createdAt)}
          </p>)}
        </section>
        <section aria-labelledby="render-failure-title">
          <h3 id="render-failure-title">{copy.failedRenders}</h3>
          {!overview.queue.renderFailures.length && <p>{copy.noFailures}</p>}
          {overview.queue.renderFailures.map((job) => <p className={styles.failure} key={job.id}>
            {job.id.slice(0, 8)} · {job.status} · {job.errorCode ?? copy.notAvailable} · {formatDate(job.createdAt)}
          </p>)}
        </section>
      </div>
      <div className={styles.failureGrid}>
        <section aria-labelledby="recent-generation-title">
          <h3 id="recent-generation-title">{copy.recentJobs}</h3>
          {overview.queue.recentJobs.map((job) => <p className={styles.failure} key={job.id}>
            {job.id.slice(0, 8)} · {job.status} · {job.modelCode} · {copy.attempts}: {job.attempts} · {job.errorCode ?? copy.notAvailable} · {formatDate(job.updatedAt)}
          </p>)}
        </section>
        <section aria-labelledby="recent-render-title">
          <h3 id="recent-render-title">{copy.recentRenders}</h3>
          {overview.queue.recentRenders.map((job) => <p className={styles.failure} key={job.id}>
            {job.id.slice(0, 8)} · {job.status} · {job.errorCode ?? copy.notAvailable} · {formatDate(job.updatedAt)}
          </p>)}
        </section>
        <section aria-labelledby="recent-webhook-title">
          <h3 id="recent-webhook-title">{copy.recentWebhooks}</h3>
          {overview.billing.recentWebhooks.map((event) => <p className={styles.failure} key={event.eventId}>
            {event.eventType} · {event.paymentMode} · {formatDate(event.receivedAt)}
          </p>)}
        </section>
        <section aria-labelledby="failed-webhook-title">
          <h3 id="failed-webhook-title">{copy.failedWebhooks}</h3>
          {!overview.billing.failedWebhooks.length && <p>{copy.noWebhookFailures}</p>}
          {overview.billing.failedWebhooks.map((event) => <p className={styles.failure} key={event.eventId}>
            {event.eventId.slice(0, 8)} · {event.paymentMode} · {event.failureCode} · {copy.attempts}: {event.attempts} · {formatDate(event.lastSeenAt)}
          </p>)}
        </section>
      </div>
    </section>
    <AccountLookup copy={copy} locale={locale} />
    <PlanCatalogControls catalog={{ paymentMode, plans }} copy={copy} />
    <ModelSettings copy={copy} models={models} />
    <BillingReviews copy={copy} reviews={overview.billing.openReviews} />
    {children}
  </>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className={workspace.panel}><dt>{label}</dt><dd className={workspace.cardText}>{value}</dd></div>;
}

function formatOperational(
  state: AdminOverviewData["storage"]["backups"],
  formatDate: (value: Date | string | null | undefined) => string,
  missing: string,
) {
  if (!state) return missing;
  return `${state.status}${state.runId ? ` · ${state.runId}` : ""} · ${formatDate(state.completedAtUtc ?? state.startedAtUtc)}`;
}
