"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { TableRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import workspace from "@/app/workspace.module.css";
import { parsePageParam } from "@/lib/pagination";
import type {
  AiProviderLogItem,
  AiProviderLogMetrics,
  AiProviderLogsPage,
} from "@/modules/admin/ai-provider-logs";
import {
  activeAiProviders,
  PROVIDER_DISPLAY_NAMES,
  type ActiveAiProvider,
} from "@/modules/generation/model-registry";
import {
  AI_PROVIDER_LOG_CATEGORIES,
  AI_PROVIDER_LOG_RANGES,
  AI_PROVIDER_LOG_STATUSES,
  aiProviderLogCategoryLabel,
  aiProviderLogFeatureLabel,
  aiProviderLogModeLabel,
  aiProviderLogOperationLabel,
  aiProviderLogRangeLabel,
  aiProviderLogStatusLabel,
  aiProviderLogStatusTone,
  formatLatencyMs,
} from "../admin-enum-labels";
import { AdminEmpty, AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";
import { ProviderLogDetailDialog } from "./provider-log-detail-dialog";
import { AiProviderLogo } from "./provider-logos";

function isActiveProvider(value: string): value is ActiveAiProvider {
  return (activeAiProviders as readonly string[]).includes(value);
}

function formatUsd(microUsd: number): string {
  return `$${(microUsd / 1_000_000).toFixed(microUsd >= 1_000_000 ? 2 : 4)}`;
}

function buildCompactMeta(row: AiProviderLogItem, isId: boolean, fmtLocale: string): string[] {
  const parts: string[] = [];
  if (row.inputTokens !== null || row.outputTokens !== null) {
    parts.push(`${((row.inputTokens ?? 0) + (row.outputTokens ?? 0)).toLocaleString(fmtLocale)} tok`);
  }
  const cost = row.actualCostMicroUsd ?? row.estimatedCostMicroUsd;
  if (row.providerMode === "live" && cost !== null && cost > 0) {
    parts.push(formatUsd(cost));
  }
  if (row.failoverAttempts > 0) {
    parts.push(`${row.failoverAttempts} ${isId ? "failover" : "failover"}`);
  }
  if (row.keyLabelSnapshot && row.providerMode === "live") {
    parts.push(row.keyLabelSnapshot);
  }
  if (row.metadata?.asyncMode && typeof row.metadata.pollCount === "number") {
    parts.push(`${row.metadata.pollCount} ${isId ? "poll" : "polls"}`);
  }
  if (row.errorCode) {
    parts.push(row.errorCode);
  }
  return parts;
}

export function ProviderLogsPanel({
  initialPage,
  locale,
  skipInitialFetch = true,
  onTotalChange,
}: {
  initialPage: AiProviderLogsPage;
  locale: string;
  skipInitialFetch?: boolean;
  onTotalChange?: (total: number) => void;
}) {
  const isId = locale === "id";
  const fmtLocale = isId ? "id" : "en";
  const { params, pushLocal } = useBrowseUrl();
  const provider = params.get("provider") ?? "";
  const mode = params.get("mode") ?? "";
  const category = params.get("category") ?? "";
  const status = params.get("status") ?? "";
  const range = params.get("range") ?? "7d";
  const page = parsePageParam(params.get("page"), initialPage.page);
  const { query: q, onSearch } = useLocalBrowseSearch("q");

  const [metrics, setMetrics] = useState<AiProviderLogMetrics>(initialPage.metrics);
  const [items, setItems] = useState<AiProviderLogItem[]>(initialPage.items);
  const [pagination, setPagination] = useState({
    page: initialPage.page,
    totalPages: initialPage.totalPages,
    total: initialPage.total,
    limit: initialPage.limit,
  });
  const [busy, setBusy] = useState(false);
  const [selectedRow, setSelectedRow] = useState<AiProviderLogItem | null>(null);
  const mountedRef = useRef(false);

  const buildQueryString = useCallback(
    (opts: {
      provider: string;
      mode: string;
      category: string;
      status: string;
      range: string;
      q: string;
      page?: number;
      format?: "csv";
    }) => {
      const qs = new URLSearchParams();
      if (opts.provider) qs.set("provider", opts.provider);
      if (opts.mode) qs.set("providerMode", opts.mode);
      if (opts.category) qs.set("category", opts.category);
      if (opts.status) qs.set("status", opts.status);
      if (opts.range) qs.set("range", opts.range);
      if (opts.q.trim()) qs.set("q", opts.q.trim());
      if (opts.page !== undefined) qs.set("page", String(opts.page));
      if (opts.format === "csv") {
        qs.set("format", "csv");
      } else {
        qs.set("limit", String(initialPage.limit));
      }
      return qs.toString();
    },
    [initialPage.limit],
  );

  const fetchLogs = useCallback(
    async (opts: {
      provider: string;
      mode: string;
      category: string;
      status: string;
      range: string;
      q: string;
      page: number;
    }) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/v1/admin/ai-providers/logs?${buildQueryString(opts)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { data?: AiProviderLogsPage };
        if (!json.data) return;
        setMetrics(json.data.metrics);
        setItems(json.data.items);
        setPagination({
          page: json.data.page,
          totalPages: json.data.totalPages,
          total: json.data.total,
          limit: json.data.limit,
        });
        onTotalChange?.(json.data.total);
      } finally {
        setBusy(false);
      }
    },
    [buildQueryString, onTotalChange],
  );

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      if (skipInitialFetch) return;
    }
    void fetchLogs({ provider, mode, category, status, range, q, page });
  }, [category, fetchLogs, mode, page, provider, q, range, skipInitialFetch, status]);

  const fmt = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Jakarta",
  });
  const totalTokens = metrics.totalInputTokens + metrics.totalOutputTokens;
  const csvHref = `/api/v1/admin/ai-providers/logs?${buildQueryString({
    provider,
    mode,
    category,
    status,
    range,
    q,
    format: "csv",
  })}`;

  return (
    <section className={styles.sectionStack}>
      <dl className={styles.metricGrid}>
        <div className={styles.metric}>
          <dt>
            <span>{isId ? "Total Panggilan" : "Total Requests"}</span>
            <Icon name="sparkles" size={15} />
          </dt>
          <dd className={styles.metricValue}>{metrics.totalCalls.toLocaleString(fmtLocale)}</dd>
          <dd className={styles.metricNote}>
            Live: {metrics.liveCalls.toLocaleString(fmtLocale)} · Mock: {metrics.mockCalls.toLocaleString(fmtLocale)}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt>
            <span>{isId ? "Rata-rata Response Time" : "Avg Response Time"}</span>
            <Icon name="clock" size={15} />
          </dt>
          <dd className={styles.metricValue}>
            {metrics.totalCalls > 0 ? formatLatencyMs(metrics.avgResponseTimeMs) : "—"}
          </dd>
          <dd className={styles.metricNote}>
            P95: {metrics.totalCalls > 0 ? formatLatencyMs(metrics.p95ResponseTimeMs) : "—"}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt>
            <span>{isId ? "Tingkat Keberhasilan" : "Success Rate"}</span>
            <Icon name="check" size={15} />
          </dt>
          <dd className={styles.metricValue}>
            {metrics.totalCalls > 0 ? `${metrics.successRatePct}%` : "—"}
          </dd>
          <dd className={styles.metricNote}>
            {isId ? "Gagal" : "Error"}: {metrics.errorCalls} · Timeout: {metrics.timeoutCalls} · {isId ? "Blokir" : "Blocked"}: {metrics.blockedCalls}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt>
            <span>{isId ? "Biaya Live & Failover" : "Live Cost & Failover"}</span>
            <Icon name="wallet" size={15} />
          </dt>
          <dd className={styles.metricValue}>{formatUsd(metrics.liveCostMicroUsd)}</dd>
          <dd className={styles.metricNote}>
            {totalTokens.toLocaleString(fmtLocale)} tok · Failover: {metrics.failoverCalls}
          </dd>
        </div>
      </dl>

      <div
        className={`${workspace.panel} ${styles.filterBar}`}
        role="search"
        aria-label={isId ? "Filter log provider AI" : "Filter AI provider logs"}
      >
        <select
          aria-label={isId ? "Filter provider" : "Filter provider"}
          value={provider}
          onChange={(e) => pushLocal({ provider: e.target.value || null }, true)}
        >
          <option value="">{isId ? "Semua provider" : "All providers"}</option>
          {activeAiProviders.map((p) => (
            <option key={p} value={p}>{PROVIDER_DISPLAY_NAMES[p]}</option>
          ))}
          <option value="mock">Mock</option>
        </select>

        <select
          aria-label={isId ? "Filter mode" : "Filter mode"}
          value={mode}
          onChange={(e) => pushLocal({ mode: e.target.value || null }, true)}
        >
          <option value="">{isId ? "Semua mode" : "All modes"}</option>
          <option value="live">Live</option>
          <option value="mock">Mock</option>
        </select>

        <select
          aria-label={isId ? "Filter kategori" : "Filter category"}
          value={category}
          onChange={(e) => pushLocal({ category: e.target.value || null }, true)}
        >
          <option value="">{isId ? "Semua kategori" : "All categories"}</option>
          {AI_PROVIDER_LOG_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>{aiProviderLogCategoryLabel(cat, isId)}</option>
          ))}
        </select>

        <select
          aria-label={isId ? "Filter status" : "Filter status"}
          value={status}
          onChange={(e) => pushLocal({ status: e.target.value || null }, true)}
        >
          <option value="">{isId ? "Semua status" : "All statuses"}</option>
          {AI_PROVIDER_LOG_STATUSES.map((st) => (
            <option key={st} value={st}>{aiProviderLogStatusLabel(st, isId)}</option>
          ))}
        </select>

        <select
          aria-label={isId ? "Rentang waktu" : "Time range"}
          value={range}
          onChange={(e) => pushLocal({ range: e.target.value === "7d" ? null : e.target.value }, true)}
        >
          {AI_PROVIDER_LOG_RANGES.map((r) => (
            <option key={r} value={r}>{aiProviderLogRangeLabel(r, isId)}</option>
          ))}
        </select>

        <div className={styles.searchField}>
          <Icon name="search" size={15} className={styles.searchFieldIcon} />
          <BrowseSearchInput
            query={q}
            onSearch={onSearch}
            label={isId ? "Cari log provider AI" : "Search AI provider logs"}
            placeholder={isId ? "Cari model, fitur, request ID, error, atau email..." : "Search model, feature, request ID, error, or email..."}
          />
        </div>

        <Tooltip content={isId ? "Muat ulang log" : "Refresh logs"} side="top">
          <button
            type="button"
            className={styles.iconActionBtn}
            aria-label={isId ? "Muat ulang log" : "Refresh logs"}
            disabled={busy}
            onClick={() => void fetchLogs({ provider, mode, category, status, range, q, page })}
          >
            <Icon name="refresh" size={15} />
          </button>
        </Tooltip>

        <a className={workspace.secondary} href={csvHref}>
          <Icon name="download" size={14} />CSV
        </a>
      </div>

      {busy ? (
        <TableRowsSkeleton label={isId ? "Memuat log provider AI…" : "Loading AI provider logs…"} cols={7} rows={8} />
      ) : items.length > 0 ? (
        <div className={styles.tableCard}>
          <table>
            <thead>
              <tr>
                <th scope="col">{isId ? "Waktu (UTC+7)" : "Time (UTC+7)"}</th>
                <th scope="col">Provider</th>
                <th scope="col">{isId ? "Model & Operasi" : "Model & Operation"}</th>
                <th scope="col">Status</th>
                <th scope="col" className={styles.tableAmount}>{isId ? "Response Time" : "Response Time"}</th>
                <th scope="col">Metadata</th>
                <th scope="col" className={styles.tableActionsCell}>{isId ? "Detail" : "Details"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => {
                const providerName = isActiveProvider(row.provider)
                  ? PROVIDER_DISPLAY_NAMES[row.provider]
                  : "Mock";
                const metaChips = buildCompactMeta(row, isId, fmtLocale);
                const latencyClass = row.status === "TIMEOUT" || row.responseTimeMs >= 30_000
                  ? styles.aiLogLatencySlow
                  : row.responseTimeMs >= 5_000
                    ? styles.aiLogLatencyWarn
                    : undefined;

                return (
                  <tr key={row.id}>
                    <td className={styles.tableDate}>{fmt.format(new Date(row.createdAt))}</td>
                    <td>
                      <div className={styles.aiLogProviderCell}>
                        <span className={styles.aiLogProviderRow}>
                          {isActiveProvider(row.provider) ? (
                            <AiProviderLogo provider={row.provider} size={15} />
                          ) : (
                            <Icon name="sparkles" size={14} />
                          )}
                          <span>{providerName}</span>
                        </span>
                        <span className={styles.tableSubtext}>
                          <AdminStatus tone={row.providerMode === "live" ? "success" : "warning"}>
                            {aiProviderLogModeLabel(row.providerMode, isId)}
                          </AdminStatus>
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className={styles.tableUserCell}>
                        <span className={styles.tableMono}>
                          {row.modelCode ?? aiProviderLogOperationLabel(row.operation, isId)}
                        </span>
                        <span className={styles.tableSubtext}>
                          {aiProviderLogOperationLabel(row.operation, isId)} · {aiProviderLogFeatureLabel(row.feature, isId)}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className={styles.tableUserCell}>
                        <AdminStatus tone={aiProviderLogStatusTone(row.status)}>
                          {aiProviderLogStatusLabel(row.status, isId)}
                        </AdminStatus>
                        {row.httpStatus !== null && (
                          <span className={styles.tableSubtext}>HTTP {row.httpStatus}</span>
                        )}
                      </div>
                    </td>
                    <td className={`${styles.tableAmount} ${latencyClass ?? ""}`}>
                      {formatLatencyMs(row.responseTimeMs)}
                    </td>
                    <td>
                      {metaChips.length > 0 ? (
                        <div className={styles.aiLogMetaStack}>
                          {metaChips.map((chip, idx) => (
                            <span key={`${row.id}-m-${idx}`}>{chip}</span>
                          ))}
                        </div>
                      ) : (
                        <span className={styles.tableSubtext}>—</span>
                      )}
                    </td>
                    <td className={styles.tableActionsCell}>
                      <Tooltip content={isId ? "Lihat detail metadata" : "Inspect metadata"} side="top">
                        <button
                          type="button"
                          className={styles.iconActionBtn}
                          aria-label={isId ? `Detail log ${providerName}` : `Inspect ${providerName} log`}
                          onClick={() => setSelectedRow(row)}
                        >
                          <Icon name="eye" size={15} />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <AdminEmpty
          icon="clock"
          title={isId ? "Belum ada log penggunaan provider AI" : "No AI provider usage logs yet"}
          description={
            isId
              ? "Catatan waktu penggunaan, response time, token, dan metadata panggilan provider AI (Live & Mock) akan muncul otomatis di sini."
              : "Timestamps, response times, tokens, and operational metadata from AI provider calls (Live & Mock) will appear here automatically."
          }
        />
      )}

      <StudioPagination
        local
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        pageSize={pagination.limit}
        itemCount={items.length}
      />

      <ProviderLogDetailDialog
        row={selectedRow}
        locale={locale}
        onClose={() => setSelectedRow(null)}
      />
    </section>
  );
}
