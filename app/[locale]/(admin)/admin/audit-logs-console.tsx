"use client";

import { useState, type FormEvent } from "react";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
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
  initialNextCursor,
  locale,
  title,
  description,
}: {
  initialItems: AuditLogRow[];
  initialNextCursor: string | null;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const [items, setItems] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [entityType, setEntityType] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  async function fetchLogs(opts: { cursor?: string | null; append?: boolean } = {}) {
    setBusy(true);
    try {
      const params = new URLSearchParams();
      if (entityType) params.set("entityType", entityType);
      if (q.trim()) params.set("q", q.trim());
      if (opts.cursor) params.set("cursor", opts.cursor);
      const res = await fetch(`/api/v1/admin/audit-logs?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { data: { items: AuditLogRow[]; nextCursor: string | null } };
      setItems((prev) => (opts.append ? [...prev, ...json.data.items] : json.data.items));
      setNextCursor(json.data.nextCursor);
    } finally {
      setBusy(false);
    }
  }

  function handleFilter(event: FormEvent) {
    event.preventDefault();
    void fetchLogs({ append: false });
  }

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="clock" title={title} description={description} />

      <form className={`${workspace.panel} ${styles.filterBar}`} onSubmit={handleFilter}>
        <select aria-label={isId ? "Kategori entitas" : "Entity type"} value={entityType} onChange={(e) => setEntityType(e.target.value)}>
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
        </select>
        <input
          type="search"
          aria-label={isId ? "Cari log perubahan" : "Search change logs"}
          placeholder={isId ? "Cari aksi, aktor, atau detail..." : "Search action, actor, or details..."}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" className={workspace.primary} disabled={busy}>
          <Icon name="search" size={14} />{isId ? "Filter" : "Filter"}
        </button>
        <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void fetchLogs({ append: false })}>
          <Icon name="refresh" size={14} />{isId ? "Muat ulang" : "Refresh"}
        </button>
      </form>

      {items.length ? (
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
                  <td style={{ whiteSpace: "nowrap" }}>{fmt.format(new Date(row.createdAt))} (UTC+7)</td>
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

      {nextCursor && (
        <div className={styles.formActions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void fetchLogs({ cursor: nextCursor, append: true })}>
            {busy ? (isId ? "Memuat..." : "Loading...") : (isId ? "Muat lebih banyak" : "Load more")}
          </button>
        </div>
      )}
    </div>
  );
}
