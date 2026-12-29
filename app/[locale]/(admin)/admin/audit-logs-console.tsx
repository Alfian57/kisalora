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
import { AdminEmpty, AdminHeading } from "./admin-ui";
import styles from "./admin.module.css";

export type AuditLogRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, string | number | boolean | null>;
  createdAt: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
};

function formatDetailValue(value: string | number | boolean | null): string {
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

function AuditDetailsInline({ row }: { row: AuditLogRow }) {
  const summary =
    typeof row.details.summary === "string" && row.details.summary.trim()
      ? row.details.summary.trim()
      : null;
  const entries = Object.entries(row.details).filter(
    ([key, value]) => key !== "summary" && value !== null && value !== "",
  );

  return (
    <div className={styles.auditDetailsCell}>
      {summary && <p className={styles.auditSummaryLine}>{summary}</p>}
      {entries.length > 0 ? (
        <dl className={styles.auditKvList}>
          {entries.map(([key, value]) => (
            <div className={styles.auditKvPair} key={key}>
              <dt>{key}</dt>
              <dd>{formatDetailValue(value)}</dd>
            </div>
          ))}
        </dl>
      ) : !summary ? (
        <span className={styles.auditEntityCode}>{row.entityId}</span>
      ) : null}
    </div>
  );
}

export function AuditLogsConsole({
  initialItems,
  initialPagination,
  locale,
  title,
  description,
}: {
  initialItems: AuditLogRow[];
  initialPagination: { page: number; totalPages: number; total: number; limit: number };
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const entityType = params.get("entityType") ?? "";
  const page = parsePageParam(params.get("page"), initialPagination.page);
  const { query: q, onSearch } = useLocalBrowseSearch("q");

  const [items, setItems] = useState(initialItems);
  const [pagination, setPagination] = useState(initialPagination);
  const [busy, setBusy] = useState(false);
  const mountedFilterRef = useRef(false);

  const fetchLogs = useCallback(async (opts: {
    entityType: string;
    q: string;
    page: number;
  }) => {
    setBusy(true);
    try {
      const searchParams = new URLSearchParams();
      if (opts.entityType) searchParams.set("entityType", opts.entityType);
      if (opts.q.trim()) searchParams.set("q", opts.q.trim());
      searchParams.set("page", String(opts.page));
      searchParams.set("limit", String(initialPagination.limit));
      const res = await fetch(`/api/v1/admin/audit-logs?${searchParams.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: { items: AuditLogRow[]; total: number; page: number; totalPages: number; limit: number };
      };
      setItems(json.data.items);
      setPagination({
        page: json.data.page,
        totalPages: json.data.totalPages,
        total: json.data.total,
        limit: json.data.limit,
      });
    } finally {
      setBusy(false);
    }
  }, [initialPagination.limit]);

  useEffect(() => {
    if (!mountedFilterRef.current) {
      mountedFilterRef.current = true;
      return;
    }
    void fetchLogs({ entityType, q, page });
  }, [entityType, fetchLogs, page, q]);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

  return (
    <div className={styles.pageStack}>
      <AdminHeading title={title} description={description} />

      <div className={`${workspace.panel} ${styles.filterBar}`} role="search" aria-label={title}>
        <select
          aria-label={isId ? "Kategori entitas" : "Entity type"}
          value={entityType}
          onChange={(e) => pushLocal({ entityType: e.target.value || null }, true)}
        >
          <option value="">{isId ? "Semua kategori" : "All categories"}</option>
          <option value="plan">plan</option>
          <option value="generation_model">generation_model</option>
          <option value="elevenlabs_api_key">elevenlabs_api_key</option>
          <option value="voucher">voucher</option>
          <option value="credit_reset_schedule">credit_reset_schedule</option>
          <option value="credit_topup_pack">credit_topup_pack</option>
          <option value="project_template">project_template</option>
          <option value="credit_grant">credit_grant</option>
          <option value="billing_review">billing_review</option>
          <option value="portfolio_comment">portfolio_comment</option>
          <option value="portfolio_report">portfolio_report</option>
          <option value="mcp">mcp</option>
          <option value="account">account</option>
          <option value="registration_policy">registration_policy</option>
        </select>

        <div className={styles.searchField}>
          <Icon name="search" size={15} className={styles.searchFieldIcon} />
          <BrowseSearchInput
            query={q}
            onSearch={onSearch}
            label={isId ? "Cari log perubahan" : "Search change logs"}
            placeholder={isId ? "Cari aksi, aktor, atau detail..." : "Search action, actor, or details..."}
          />
        </div>

        <Tooltip content={isId ? "Muat ulang log" : "Refresh logs"} side="top">
          <button
            type="button"
            className={styles.iconActionBtn}
            aria-label={isId ? "Muat ulang log" : "Refresh logs"}
            disabled={busy}
            onClick={() => void fetchLogs({ entityType, q, page })}
          >
            <Icon name="refresh" size={15} />
          </button>
        </Tooltip>
      </div>

      {busy ? (
        <TableRowsSkeleton label={isId ? "Memuat log perubahan…" : "Loading change logs…"} cols={5} rows={8} />
      ) : items.length ? (
        <div className={styles.tableCard}>
          <table>
            <thead>
              <tr>
                <th scope="col">{isId ? "Waktu (UTC+7)" : "Time (UTC+7)"}</th>
                <th scope="col">{isId ? "Aksi" : "Action"}</th>
                <th scope="col">{isId ? "Entitas" : "Entity"}</th>
                <th scope="col">{isId ? "Aktor" : "Actor"}</th>
                <th scope="col">{isId ? "Detail Perubahan" : "Change Details"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td className={styles.tableDate}>{fmt.format(new Date(row.createdAt))} (UTC+7)</td>
                  <td><span className={styles.auditActionCode}>{row.action}</span></td>
                  <td><span className={styles.auditEntityCode}>{row.entityType}</span></td>
                  <td>{row.actorEmail ?? row.actorName ?? "system"}</td>
                  <td><AuditDetailsInline row={row} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <AdminEmpty icon="clock" title={isId ? "Belum ada log perubahan" : "No change logs yet"} />
      )}

      <StudioPagination
        local
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        pageSize={pagination.limit}
        itemCount={items.length}
      />
    </div>
  );
}
