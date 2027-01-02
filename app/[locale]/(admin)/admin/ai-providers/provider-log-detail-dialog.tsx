"use client";

import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import type { AiProviderLogItem } from "@/modules/admin/ai-provider-logs";
import {
  activeAiProviders,
  PROVIDER_DISPLAY_NAMES,
  type ActiveAiProvider,
} from "@/modules/generation/model-registry";
import {
  aiProviderLogCategoryLabel,
  aiProviderLogFeatureLabel,
  aiProviderLogModeLabel,
  aiProviderLogOperationLabel,
  aiProviderLogStatusLabel,
  aiProviderLogStatusTone,
  formatBytesCompact,
  formatLatencyMs,
} from "../admin-enum-labels";
import { AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";
import { AiProviderLogo } from "./provider-logos";

function isActiveProvider(value: string): value is ActiveAiProvider {
  return (activeAiProviders as readonly string[]).includes(value);
}

function formatMicroUsd(microUsd: number | null): string {
  if (microUsd === null) return "—";
  if (microUsd === 0) return "$0.0000";
  return `$${(microUsd / 1_000_000).toFixed(microUsd >= 100_000 ? 4 : 6)}`;
}

function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

export function ProviderLogDetailDialog({
  row,
  locale,
  onClose,
}: {
  row: AiProviderLogItem | null;
  locale: string;
  onClose: () => void;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const providerLabel = row
    ? isActiveProvider(row.provider)
      ? PROVIDER_DISPLAY_NAMES[row.provider]
      : (isId ? "Simulasi (Mock)" : "Simulation (Mock)")
    : "";

  const metaEntries = row
    ? Object.entries(row.metadata ?? {}).filter(([, value]) => value !== null && value !== undefined && value !== "")
    : [];

  return (
    <StudioActionDialog
      open={Boolean(row)}
      onClose={onClose}
      size="wide"
      className={styles.aiLogDetailDialog}
      title={isId ? "Detail Log Provider AI" : "AI Provider Log Details"}
      description={
        row
          ? `${providerLabel} · ${aiProviderLogOperationLabel(row.operation, isId)} · ${formatAppDateTime(row.createdAt, fmtLocale)}`
          : undefined
      }
    >
      {row && (
        <div className={styles.aiLogDetailBody}>
          <div className={styles.aiLogDetailHeader}>
            <div className={styles.aiLogProviderRow}>
              {isActiveProvider(row.provider) ? (
                <AiProviderLogo provider={row.provider} size={18} />
              ) : (
                <Icon name="sparkles" size={16} />
              )}
              <span>{providerLabel}</span>
              <span className={styles.aiModeSep} aria-hidden="true">·</span>
              <AdminStatus tone={row.providerMode === "live" ? "success" : "warning"}>
                {aiProviderLogModeLabel(row.providerMode, isId)}
              </AdminStatus>
            </div>
            <div className={styles.aiCardActions}>
              <AdminStatus tone={aiProviderLogStatusTone(row.status)}>
                {aiProviderLogStatusLabel(row.status, isId)}
                {row.httpStatus !== null ? ` (HTTP ${row.httpStatus})` : ""}
              </AdminStatus>
            </div>
          </div>

          <dl className={styles.aiKpiGrid}>
            <div className={styles.aiKpiTile}>
              <dt>{isId ? "Response Time" : "Response Time"}</dt>
              <dd>{formatLatencyMs(row.responseTimeMs)}</dd>
            </div>
            <div className={styles.aiKpiTile}>
              <dt>{isId ? "Mulai (UTC+7)" : "Started (UTC+7)"}</dt>
              <dd>{formatAppDateTime(row.startedAt, fmtLocale)}</dd>
            </div>
            <div className={styles.aiKpiTile}>
              <dt>{isId ? "Selesai (UTC+7)" : "Completed (UTC+7)"}</dt>
              <dd>{formatAppDateTime(row.completedAt, fmtLocale)}</dd>
            </div>
            <div className={styles.aiKpiTile}>
              <dt>{isId ? "Biaya (Aktual / Est.)" : "Cost (Actual / Est.)"}</dt>
              <dd>
                {row.actualCostMicroUsd !== null
                  ? formatMicroUsd(row.actualCostMicroUsd)
                  : formatMicroUsd(row.estimatedCostMicroUsd)}
              </dd>
            </div>
          </dl>

          {row.status !== "SUCCESS" && (row.errorCode || row.errorMessage) && (
            <p
              className={styles.notice}
              data-tone={row.status === "ERROR" ? "danger" : "warning"}
              role="status"
            >
              <strong>{row.errorCode ?? row.status}</strong>
              {row.errorCategory ? ` (${row.errorCategory})` : ""}
              {row.errorMessage ? ` — ${row.errorMessage}` : ""}
            </p>
          )}

          <dl className={styles.aiLogDetailGrid}>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Kategori & Operasi" : "Category & Operation"}</dt>
              <dd>
                {aiProviderLogCategoryLabel(row.category, isId)} · {aiProviderLogOperationLabel(row.operation, isId)}
              </dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Fitur" : "Feature"}</dt>
              <dd>{aiProviderLogFeatureLabel(row.feature, isId)}</dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Kode Model" : "Model Code"}</dt>
              <dd><code className={styles.tableMono}>{row.modelCode ?? "—"}</code></dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "ID Model Provider" : "Provider Model ID"}</dt>
              <dd><code className={styles.tableMono}>{row.providerModelId ?? "—"}</code></dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>Endpoint</dt>
              <dd><code className={styles.tableMono}>{row.endpoint ?? "—"}</code></dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Kredensial & Failover" : "Credential & Failover"}</dt>
              <dd>
                {row.keyLabelSnapshot ?? "—"}
                {row.keyPrefixSnapshot ? ` (${row.keyPrefixSnapshot})` : ""}
                {row.failoverAttempts > 0
                  ? ` · ${row.failoverAttempts} ${isId ? "failover" : "failover(s)"}`
                  : ""}
              </dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Token (Input / Output / Cache)" : "Tokens (In / Out / Cached)"}</dt>
              <dd>
                {row.inputTokens !== null || row.outputTokens !== null
                  ? `${(row.inputTokens ?? 0).toLocaleString(fmtLocale)} / ${(row.outputTokens ?? 0).toLocaleString(fmtLocale)}${row.cachedTokens ? ` (${row.cachedTokens.toLocaleString(fmtLocale)} cached)` : ""}`
                  : "—"}
              </dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>{isId ? "Pengguna / Aktor" : "User / Actor"}</dt>
              <dd>{row.ownerEmail ?? row.ownerName ?? (isId ? "Sistem" : "System")}</dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>Provider Request ID</dt>
              <dd><code className={styles.tableMono}>{row.providerRequestId ?? "—"}</code></dd>
            </div>
            <div className={styles.aiLogDetailItem}>
              <dt>Job ID</dt>
              <dd><code className={styles.tableMono}>{row.jobId ?? "—"}</code></dd>
            </div>
          </dl>

          {metaEntries.length > 0 && (
            <section className={styles.aiLogDetailSection}>
              <h4 className={styles.aiSectionSubhead}>
                {isId ? "Metadata Operasional" : "Operational Metadata"}
              </h4>
              <div className={styles.aiLogDetailMetaBox}>
                <dl className={styles.auditKvList}>
                  {metaEntries.map(([key, value]) => (
                    <div className={styles.auditKvPair} key={key}>
                      <dt>{key}</dt>
                      <dd>
                        {key === "outputBytes" && typeof value === "number"
                          ? formatBytesCompact(value)
                          : (key === "submitLatencyMs" || key === "pollDurationMs" || key === "downloadLatencyMs") && typeof value === "number"
                            ? formatLatencyMs(value)
                            : formatMetadataValue(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          )}

          <div className={styles.formActions}>
            <button type="button" className={workspace.secondary} onClick={onClose}>
              {isId ? "Tutup" : "Close"}
            </button>
          </div>
        </div>
      )}
    </StudioActionDialog>
  );
}
