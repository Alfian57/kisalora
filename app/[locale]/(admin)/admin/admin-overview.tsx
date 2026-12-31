import type { ReactNode } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import type { adminOperations } from "@/modules/admin/overview";
import { Icon, type IconName } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAdminQuantity, formatAdminStorage } from "./admin-format";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import { ReconciliationJobActions } from "./reconciliation-job-actions";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
type Operations = Awaited<ReturnType<typeof adminOperations>>;
type Fact = { label: string; value: ReactNode; note?: ReactNode };
type Activity = { id: string; title: ReactNode; detail: ReactNode; at: Date };

export function AdminOverview({ copy, locale, overview, statuses }: {
  copy: Copy;
  locale: Locale;
  overview: Operations;
  statuses: Readonly<Record<string, string>>;
}) {
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const bytes = formatAdminStorage(locale);
  const dollars = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "Asia/Jakarta" });
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Asia/Jakarta" });
  const heartbeat = overview.worker.lastSeenAt;
  const money = (value: number | null) => value === null ? copy.notAvailable : `${dollars.format(value / 1_000_000)} USD`;
  const budget = (value: number | null) => value === null
    ? <span className={styles.muted}>{copy.budgetNotSet}</span> : money(value);
  const jobStatus = (value: string) => statuses[value] ?? value;
  const count = (items: Array<{ status: string; total: number }>, unit: "jobs" | "renders") => items.length
    ? <ul className={styles.queueCounts}>{items.map(({ status, total }) => <li key={status}>
      <span>{jobStatus(status)}</span><strong>{quantity(unit, total)}</strong>
    </li>)}</ul>
    : quantity(unit, 0);
  const operationLabels = { running: copy.operationRunning, succeeded: copy.operationSucceeded, failed: copy.operationFailed };
  const latestWebhook = overview.billing.latestWebhook;

  function operation(state: Operations["storage"]["backups"]) {
    const recordedAt = state?.completedAtUtc ?? state?.startedAtUtc;
    return state ? <>
      <AdminStatus tone={state.status === "failed" ? "danger" : state.status === "succeeded" ? "success" : "warning"}>
        {operationLabels[state.status]}
      </AdminStatus>
      {recordedAt && <small><time dateTime={recordedAt}>{dateTime.format(new Date(recordedAt))} (UTC+7)</time></small>}
      {state.runId && <small><code>{state.runId}</code></small>}
    </> : <span className={styles.muted}>{copy.backupNotRecorded}</span>;
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading title={copy.title} description={copy.overviewDescription} />
      <dl className={styles.metricGrid}>
        <Metric icon="users" label={copy.accounts} value={quantity("accounts", overview.accounts)} note={copy.accountsScope} />
        <Metric icon="folder" label={copy.universes} value={quantity("universes", overview.universes)} note={copy.universesScope} />
        <Metric icon="drive" label={copy.allMedia} value={bytes(overview.media.bytes)} note={quantity("files", overview.media.files)} />
        <Metric
          icon="clock"
          label={copy.lastHeartbeat}
          value={heartbeat
            ? <time dateTime={heartbeat.toISOString()}>{clock.format(heartbeat)} (UTC+7)</time>
            : copy.heartbeatNotRecorded}
          note={heartbeat ? day.format(heartbeat) : copy.workerHeartbeatSource}
        />
      </dl>

      <OverviewPanel
        icon="jobs"
        title={copy.queue}
        id="admin-queue"
        facts={[
          { label: copy.generationQueue, value: count(overview.queue.generation, "jobs") },
          { label: copy.renderQueue, value: count(overview.queue.renders, "renders") },
          { label: copy.pendingOutbox, value: quantity("events", overview.queue.pendingOutbox) },
        ]}
      >
        <div className={styles.activityGrid}>
          <ActivityGroup
            title={copy.failedJobs}
            empty={copy.noFailures}
            format={dateTime}
            count={(total) => quantity("jobs", total)}
            items={overview.queue.generationFailures.map((job) => ({
              id: job.id,
              title: `${jobStatus(job.status)} · ${job.modelCode}`,
              detail: `${job.id.slice(0, 8)} · ${job.errorCode ?? copy.notAvailable}`,
              at: job.createdAt,
            }))}
          />
          <ActivityGroup
            title={copy.failedRenders}
            empty={copy.noFailures}
            format={dateTime}
            count={(total) => quantity("renders", total)}
            items={overview.queue.renderFailures.map((job) => ({
              id: job.id,
              title: jobStatus(job.status),
              detail: `${job.id.slice(0, 8)} · ${job.errorCode ?? copy.notAvailable}`,
              at: job.createdAt,
            }))}
          />
          <ActivityGroup
            title={copy.recentJobs}
            empty={copy.emptyActivity}
            format={dateTime}
            count={(total) => quantity("jobs", total)}
            items={overview.queue.recentJobs.map((job) => ({
              id: job.id,
              title: `${jobStatus(job.status)} · ${job.modelCode}`,
              detail: `${job.id.slice(0, 8)} · ${quantity("attempts", job.attempts)} · ${job.errorCode ?? copy.notAvailable}`,
              at: job.updatedAt,
            }))}
          />
          <ActivityGroup
            title={copy.recentRenders}
            empty={copy.emptyActivity}
            format={dateTime}
            count={(total) => quantity("renders", total)}
            items={overview.queue.recentRenders.map((job) => ({
              id: job.id,
              title: jobStatus(job.status),
              detail: `${job.id.slice(0, 8)} · ${job.errorCode ?? copy.notAvailable}`,
              at: job.updatedAt,
            }))}
          />
        </div>
        {overview.queue.reconciliationJobs.length > 0 && (
          <section className={`${styles.activity} ${styles.reconciliationSection}`} aria-label={copy.reconciliationQueueTitle}>
            <header className={styles.activityHeading}>
              <h3>{copy.reconciliationQueueTitle}</h3>
              <span>{quantity("jobs", overview.queue.reconciliationJobs.length)}</span>
            </header>
            <ul className={styles.activityItems}>
              {overview.queue.reconciliationJobs.map((job) => (
                <li key={job.id} className={styles.reconciliationItem}>
                  <div>
                    <strong>{job.modelCode} ({job.providerMode})</strong>
                    <p>{job.id.slice(0, 8)} · {job.errorCode ?? copy.notAvailable}</p>
                  </div>
                  <ReconciliationJobActions
                    job={job}
                    copy={{
                      releaseJob: copy.releaseJob,
                      recoverJob: copy.recoverJob,
                      reconciliationNotePlaceholder: copy.reconciliationNotePlaceholder,
                      requestFailed: copy.requestFailed,
                      reconciliationResolved: copy.reconciliationResolved,
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </OverviewPanel>

      <div className={styles.healthGrid}>
        <OverviewPanel
          icon="sliders"
          title={copy.providerSpend}
          id="admin-provider"
          paired
          metadata={<dl className={styles.sectionMetadata}><dt>{copy.generationProvider}</dt><dd>{overview.provider.generationMode}</dd></dl>}
          facts={[
            { label: copy.costTodayLabel, value: money(overview.provider.estimatedSpendTodayMicroUsd) },
            { label: copy.dailyBudget, value: budget(overview.provider.dailyBudgetMicroUsd) },
            { label: copy.costThisMonthLabel, value: money(overview.provider.estimatedSpendMonthMicroUsd) },
            { label: copy.monthlyBudget, value: budget(overview.provider.monthlyBudgetMicroUsd) },
          ]}
        >
          <dl className={`${styles.panelFacts} ${styles.providerBreakdownFacts}`}>
            {(["elevenlabs", "vertex", "alibaba"] as const).map((providerKey) => {
              const p = overview.provider.byProvider[providerKey];
              const label = providerKey === "elevenlabs"
                ? "ElevenLabs"
                : providerKey === "vertex"
                  ? "Vertex AI"
                  : "Alibaba Model Studio";
              const monthTotal = p.monthCommittedMicroUsd + p.monthReservedMicroUsd;
              const todayTotal = p.todayCommittedMicroUsd + p.todayReservedMicroUsd;
              return (
                <div key={providerKey}>
                  <dt>
                    {label}{" "}
                    <AdminStatus tone={p.enabled ? "success" : "warning"}>
                      {p.enabled ? (locale === "id" ? "Aktif" : "Active") : (locale === "id" ? "Nonaktif" : "Off")}
                    </AdminStatus>
                  </dt>
                  <dd>{money(todayTotal)} / {money(monthTotal)}</dd>
                  <dd className={styles.factNote}>
                    {copy.dailyBudget}: {budget(p.dailyBudgetMicroUsd)} · {copy.monthlyBudget}: {budget(p.monthlyBudgetMicroUsd)}
                  </dd>
                </div>
              );
            })}
          </dl>
        </OverviewPanel>

        <OverviewPanel
          icon="drive"
          title={copy.mediaAndRecovery}
          id="admin-storage"
          paired
          metadata={<dl className={styles.sectionMetadata}><dt>{copy.storageBackendLabel}</dt><dd>{overview.storage.backend.toUpperCase()}</dd></dl>}
          facts={[
            { label: copy.images, value: quantity("images", overview.images), note: bytes(overview.imageBytes) },
            {
              label: copy.storageDisk,
              value: overview.storage.disk
                ? (
                  <>
                    <dl className={styles.diskUsage}>
                      <div><dt>{copy.diskUsed}</dt><dd>{bytes(overview.storage.disk.usedBytes)} ({overview.storage.disk.usedPercent}%)</dd></div>
                      <div><dt>{copy.diskFree}</dt><dd>{bytes(overview.storage.disk.freeBytes)}</dd></div>
                    </dl>
                    {overview.storage.disk.alertLevel !== "ok" && (
                      <AdminStatus tone={overview.storage.disk.alertLevel === "critical" ? "danger" : "warning"}>
                        {overview.storage.disk.alertLevel === "critical" ? copy.diskCriticalAlert : copy.diskWarningAlert}
                      </AdminStatus>
                    )}
                  </>
                )
                : copy.notAvailable,
            },
            {
              label: copy.lastBackup,
              value: (
                <>
                  {operation(overview.storage.backups)}
                  {overview.storage.backupStale && <AdminStatus tone="warning">{copy.backupStaleAlert}</AdminStatus>}
                </>
              ),
            },
            { label: copy.restoreDrill, value: operation(overview.storage.restore) },
            {
              label: copy.housekeepingLabel,
              value: overview.storage.housekeeping
                ? (
                  <time dateTime={overview.storage.housekeeping.lastRunAt}>
                    {dateTime.format(new Date(overview.storage.housekeeping.lastRunAt))} (UTC+7)
                  </time>
                )
                : copy.notAvailable,
              note: overview.storage.housekeeping && copy.housekeepingBrief
                .replace("{checked}", String(overview.storage.housekeeping.checkedAssets))
                .replace("{missing}", String(overview.storage.housekeeping.missingAssets))
                .replace("{orphans}", String(overview.storage.housekeeping.orphanKeysDetected)),
            },
          ]}
        />
      </div>

      <OverviewPanel
        icon="wallet"
        title={copy.webhooks}
        id="admin-payments"
        facts={[
          { label: copy.paymentModeLabel, value: overview.provider.paymentMode },
          { label: copy.webhookCount, value: quantity("events", overview.billing.webhookCount) },
          { label: copy.webhookFailures, value: quantity("events", overview.billing.webhookFailureCount) },
          {
            label: copy.latestWebhook,
            value: latestWebhook?.eventType ?? copy.notAvailable,
            note: latestWebhook && (
              <span className={styles.itemMetadata}>
                <span>{latestWebhook.paymentMode}</span>
                <time dateTime={latestWebhook.receivedAt.toISOString()}>{dateTime.format(latestWebhook.receivedAt)} (UTC+7)</time>
              </span>
            ),
          },
          {
            label: copy.lastReconciliation,
            value: overview.billing.reconciliation
              ? (
                <time dateTime={overview.billing.reconciliation.lastRunAt}>
                  {dateTime.format(new Date(overview.billing.reconciliation.lastRunAt))} (UTC+7)
                </time>
              )
              : copy.notAvailable,
            note: overview.billing.reconciliation && (
              <span className={styles.itemMetadata}>
                <span>{overview.billing.reconciliation.mode}</span>
                <span>
                  {copy.reconcileBrief
                    .replace("{fulfilled}", String(overview.billing.reconciliation.fulfilledIntents))
                    .replace("{renewals}", String(overview.billing.reconciliation.syncedRenewals))
                    .replace("{errors}", String(overview.billing.reconciliation.errors))}
                </span>
              </span>
            ),
          },
        ]}
      >
        <div className={styles.activityGrid}>
          <ActivityGroup
            title={copy.recentWebhooks}
            empty={copy.emptyActivity}
            format={dateTime}
            count={(total) => quantity("events", total)}
            items={overview.billing.recentWebhooks.map((event) => ({
              id: event.eventId,
              title: event.eventType,
              detail: event.paymentMode,
              at: event.receivedAt,
            }))}
          />
          <ActivityGroup
            title={copy.failedWebhooks}
            empty={copy.noWebhookFailures}
            format={dateTime}
            count={(total) => quantity("events", total)}
            items={overview.billing.failedWebhooks.map((event) => ({
              id: event.eventId,
              title: event.failureCode,
              detail: `${event.eventId.slice(0, 8)} · ${event.paymentMode} · ${quantity("attempts", event.attempts)}`,
              at: event.lastSeenAt,
            }))}
          />
        </div>
      </OverviewPanel>
    </div>
  );
}

function Metric({ icon, label, value, note }: {
  icon: IconName; label: string; value: ReactNode; note: string;
}) {
  return (
    <div className={styles.metric}>
      <dt><span>{label}</span><Icon name={icon} size={15} /></dt>
      <dd className={styles.metricValue}>{value}</dd>
      <dd className={styles.metricNote}>{note}</dd>
    </div>
  );
}

function OverviewPanel({ icon, title, id, facts, metadata, children, paired }: {
  icon: IconName; title: string; id: string; facts: Fact[];
  metadata?: ReactNode; children?: ReactNode; paired?: boolean;
}) {
  return (
    <section className={`${workspace.panel} ${styles.overviewPanel}`} aria-labelledby={id}>
      <header className={styles.panelHeader}>
        <h2 id={id} className={styles.panelTitle}><Icon name={icon} size={18} />{title}</h2>
        {metadata}
      </header>
      <dl className={styles.panelFacts} data-paired={paired || undefined}>
        {facts.map(({ label, value, note }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            {note && <dd className={styles.factNote}>{note}</dd>}
          </div>
        ))}
      </dl>
      {children}
    </section>
  );
}

function ActivityGroup({ title, empty, items, format, count }: {
  title: string; empty: string; items: Activity[]; format: Intl.DateTimeFormat; count: (total: number) => string;
}) {
  return (
    <section className={styles.activity}>
      <header className={styles.activityHeading}>
        <h3>{title}</h3>
        {!!items.length && <span>{count(items.length)}</span>}
      </header>
      {items.length ? (
        <ul aria-label={title} className={styles.activityItems} tabIndex={0}>
          {items.map(({ id, title: itemTitle, detail, at }) => (
            <li key={id}>
              <div><strong>{itemTitle}</strong><p>{detail}</p></div>
              <time dateTime={at.toISOString()}>{format.format(at)} (UTC+7)</time>
            </li>
          ))}
        </ul>
      ) : (
        <AdminEmpty icon="clock" title={empty} compact />
      )}
    </section>
  );
}
