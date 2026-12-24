"use client";

import { useState, type FormEvent } from "react";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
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

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="clock" title={title} description={description} />

      <form className={workspace.panel} onSubmit={handleFilter} style={{ display: "flex", gap: 8, padding: 12, flexWrap: "wrap", alignItems: "center" }}>
        <select aria-label={isId ? "Kategori entitas" : "Entity type"} value={entityType} onChange={(e) => setEntityType(e.target.value)}>
          <option value="">{isId ? "Semua kategori" : "All categories"}</option>
          <option value="plan">plan</option>
          <option value="generation_model">generation_model</option>
          <option value="voucher">voucher</option>
          <option value="project_template">project_template</option>
          <option value="credit_grant">credit_grant</option>
          <option value="billing_review">billing_review</option>
          <option value="portfolio_comment">portfolio_comment</option>
          <option value="portfolio_report">portfolio_report</option>
          <option value="mcp">mcp</option>
        </select>
        <input
          type="search"
          placeholder={isId ? "Cari aksi, aktor, atau detail..." : "Search action, actor, or details..."}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" className={workspace.primary} disabled={busy}>
          <Icon name="search" size={14} />{isId ? "Filter" : "Filter"}
        </button>
      </form>

      {items.length ? (
        <div className={workspace.panel} style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: 10 }}>{isId ? "Waktu (UTC)" : "Time (UTC)"}</th>
                <th style={{ textAlign: "left", padding: 10 }}>{isId ? "Aksi" : "Action"}</th>
                <th style={{ textAlign: "left", padding: 10 }}>{isId ? "Entitas" : "Entity"}</th>
                <th style={{ textAlign: "left", padding: 10 }}>{isId ? "Aktor" : "Actor"}</th>
                <th style={{ textAlign: "left", padding: 10 }}>{isId ? "Detail Perubahan" : "Change Details"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} style={{ borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                  <td style={{ padding: 10, whiteSpace: "nowrap" }}>{fmt.format(new Date(row.createdAt))} UTC</td>
                  <td style={{ padding: 10 }}><AdminStatus tone="neutral">{row.action}</AdminStatus></td>
                  <td style={{ padding: 10, whiteSpace: "nowrap" }}>{row.entityType}</td>
                  <td style={{ padding: 10 }}>{row.actorEmail ?? row.actorName ?? "system"}</td>
                  <td style={{ padding: 10, maxWidth: 420 }}>
                    <details>
                      <summary>{String(row.details.summary ?? row.entityId.slice(0, 8))}</summary>
                      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 11, margin: "6px 0 0" }}>
                        {JSON.stringify(row.details, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <AdminEmpty icon="clock" title={isId ? "Belum ada log perubahan" : "No change logs yet"} />
      )}

      {nextCursor && (
        <div>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void fetchLogs({ cursor: nextCursor, append: true })}>
            {isId ? "Muat lebih banyak" : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
}
