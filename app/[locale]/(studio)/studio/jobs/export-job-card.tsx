"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { z } from "zod";
import { ConfirmationButton } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import styles from "@/app/workspace.module.css";
import type { Locale } from "@/i18n/routing";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type messages from "@/messages/en.json";
import { portableOmission } from "@/modules/export/portable-coverage";
import jobsStyles from "./jobs.module.css";

const exportJobView = z.object({
  id: z.uuid(),
  kind: z.enum(["portable_pack", "assets_zip", "account_export"]),
  status: z.enum(["QUEUED", "PROCESSING", "COMPLETED", "FAILED", "EXPIRED"]),
  universeId: z.uuid().nullable(),
  fileName: z.string().nullable(),
  bytes: z.number().nullable(),
  errorCode: z.string().nullable(),
  expiresAt: z.string().nullable(),
  spec: z.record(z.string(), z.unknown()).default({}),
});

export type ExportJobCardData = z.infer<typeof exportJobView>;

export function ExportJobCard({
  initial,
  locale,
  copyExports,
  generationStatuses,
  ui,
}: {
  initial: ExportJobCardData;
  locale: Locale;
  copyExports: typeof messages.exportQueue;
  generationStatuses: typeof messages.generation.status;
  ui: typeof messages.jobsPage;
}) {
  const [job, setJob] = useState<ExportJobCardData>(initial);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  const active = job.status === "QUEUED" || job.status === "PROCESSING";

  useEffect(() => {
    if (!active || cancelling) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/exports/${encodeURIComponent(job.id)}`, { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { data?: unknown };
        const parsed = exportJobView.safeParse(json.data);
        if (parsed.success && !cancelled) setJob(parsed.data);
      } catch {
        // Retry on next interval
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, cancelling, job.id]);

  async function cancelExport() {
    if (!active || cancelling) return;
    setCancelling(true);
    setError("");
    try {
      const res = await fetch(`/api/v1/exports/${encodeURIComponent(job.id)}/cancel`, {
        method: "POST",
      });
      if (!res.ok) {
        return copyExports.errorGeneric;
      }
      const json = (await res.json()) as { data?: unknown };
      const parsed = exportJobView.safeParse(json.data);
      if (parsed.success) {
        setJob(parsed.data);
      } else {
        setJob((prev) => ({ ...prev, status: "EXPIRED", errorCode: "CANCELLED" }));
      }
    } catch {
      return copyExports.errorGeneric;
    } finally {
      setCancelling(false);
    }
  }

  const expired = job.status === "EXPIRED" || Boolean(job.expiresAt && new Date(job.expiresAt) <= new Date());
  const omissions = z.array(portableOmission).safeParse(job.spec.omissions);
  const partial = omissions.success && omissions.data.length > 0;
  const kindLabel = job.kind === "portable_pack"
    ? copyExports.kindPortable
    : job.kind === "assets_zip"
      ? copyExports.kindAssets
      : copyExports.kindAccount;
  const status = expired ? "EXPIRED" : job.status;
  const statusLabel = status === "EXPIRED" ? copyExports.expiredStatus : generationStatuses[status];

  return (
    <article className={jobsStyles.card}>
      <div className={jobsStyles.head}>
        <div className={jobsStyles.identity}>
          <Icon name="download" size={20} className={jobsStyles.jobIcon} />
          <div>
            <h2 className={jobsStyles.cardTitle}>{kindLabel}</h2>
            <p className={jobsStyles.updated}>{job.fileName ?? job.id.slice(0, 8)}</p>
          </div>
        </div>
        <span className={jobsStyles.status} data-status={status} data-active={active} role="status">
          {statusLabel}
        </span>
      </div>
      <div className={jobsStyles.details}>
        {job.bytes ? <p>{`${Math.max(1, Math.round(job.bytes / 1024)).toLocaleString(locale)} KB`}</p> : null}
        {job.expiresAt && (
          <p>{`${copyExports.expiresLabel} · ${formatAppDateTime(job.expiresAt, locale)}`}</p>
        )}
        {job.errorCode === "CANCELLED" ? (
          <p>{ui.exportCancelled}</p>
        ) : job.errorCode ? (
          <p className={jobsStyles.errorText}>{job.errorCode}</p>
        ) : null}
        {partial && (
          <details className={jobsStyles.omissions}>
            <summary>{`${copyExports.partialTitle} (${omissions.data.length})`}</summary>
            <ul>
              {omissions.data.map((item) => (
                <li key={item.assetId}>{`${item.title} · ${copyExports.omissionReasons[item.reason]}`}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {(active || expired || job.status === "FAILED" || job.status === "COMPLETED") && (
        <div className={jobsStyles.actions}>
          {active && (
            <ConfirmationButton
              className={styles.secondary}
              disabled={cancelling}
              label={ui.cancelExport}
              message={ui.cancelExportMessage}
              onConfirm={cancelExport}
            />
          )}
          {(expired || job.status === "FAILED") && (
            <Link
              className={styles.secondary}
              href={job.universeId ? `/${locale}/studio/universes/${job.universeId}/assets` : `/${locale}/studio/settings`}
            >
              {copyExports.recreate}
            </Link>
          )}
          {job.status === "COMPLETED" && !expired && (
            <a className={styles.primary} href={`/api/v1/exports/${job.id}/download`}>
              <Icon name="download" size={15} />
              {copyExports.downloadAction}
            </a>
          )}
        </div>
      )}
    </article>
  );
}
