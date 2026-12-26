"use client";

import { useRef, useState, type FormEvent } from "react";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import {
  supportTicketCategories,
  supportTicketPriorities,
  supportTicketStatuses,
  type AdminTicketDetail,
  type AdminTicketMetrics,
  type AdminTicketSummary,
} from "@/modules/support/ticket-contracts";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import {
  AdminTicketDetailPanel,
  ticketCategoryLabel,
  ticketPriorityLabel,
  ticketPriorityTone,
  ticketStatusLabel,
  ticketStatusTone,
} from "./ticket-detail-panel";
import styles from "./admin.module.css";

export function AdminTicketsConsole({
  currentAdminId,
  initialMetrics,
  initialItems,
  initialNextCursor,
  initialDetail,
  locale,
  title,
  description,
}: {
  currentAdminId: string;
  initialMetrics: AdminTicketMetrics;
  initialItems: AdminTicketSummary[];
  initialNextCursor: string | null;
  initialDetail: AdminTicketDetail | null;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const [metrics, setMetrics] = useState(initialMetrics);
  const [items, setItems] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [status, setStatus] = useState("all");
  const [priority, setPriority] = useState("all");
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialDetail?.id ?? initialItems[0]?.id ?? null);
  const [detail, setDetail] = useState<AdminTicketDetail | null>(initialDetail);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const selectedRef = useRef(selectedId);
  const detailRequest = useRef(0);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  async function fetchTickets(opts: { cursor?: string | null; append?: boolean } = {}) {
    setBusy(true);
    try {
      const params = new URLSearchParams();
      if (status !== "all") params.set("status", status);
      if (priority !== "all") params.set("priority", priority);
      if (category !== "all") params.set("category", category);
      if (q.trim()) params.set("q", q.trim());
      if (opts.cursor) params.set("cursor", opts.cursor);
      const res = await fetch(`/api/v1/admin/tickets?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: { metrics: AdminTicketMetrics; items: AdminTicketSummary[]; nextCursor: string | null };
      };
      setMetrics(json.data.metrics);
      setItems((prev) => (opts.append ? [...prev, ...json.data.items] : json.data.items));
      setNextCursor(json.data.nextCursor);
    } finally {
      setBusy(false);
    }
  }

  async function openTicket(ticketId: string) {
    const request = ++detailRequest.current;
    selectedRef.current = ticketId;
    setSelectedId(ticketId);
    setDetail(null);
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/v1/admin/tickets/${encodeURIComponent(ticketId)}`, { cache: "no-store" });
      if (request !== detailRequest.current) return;
      if (!res.ok) {
        setDetail(null);
        return;
      }
      const json = (await res.json()) as { data: AdminTicketDetail };
      if (request === detailRequest.current && selectedRef.current === json.data.id) setDetail(json.data);
    } finally {
      if (request === detailRequest.current) setLoadingDetail(false);
    }
  }

  function handleTicketUpdated(updated: AdminTicketDetail) {
    if (selectedRef.current === updated.id) setDetail(updated);
    const summary: AdminTicketSummary = {
      id: updated.id,
      ticketNumber: updated.ticketNumber,
      subject: updated.subject,
      category: updated.category,
      priority: updated.priority,
      status: updated.status,
      lastReplyRole: updated.lastReplyRole,
      messageCount: updated.messageCount,
      lastMessageAt: updated.lastMessageAt,
      resolvedAt: updated.resolvedAt,
      closedAt: updated.closedAt,
      createdAt: updated.createdAt,
      userId: updated.userId,
      userName: updated.userName,
      userEmail: updated.userEmail,
      assignedAdminId: updated.assignedAdminId,
      assignedAdminName: updated.assignedAdminName,
    };
    setItems((prev) => prev.map((row) => (row.id === summary.id ? summary : row)));
    void fetchTickets({ append: false });
  }

  function handleFilter(event: FormEvent) {
    event.preventDefault();
    void fetchTickets({ append: false });
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="ticket" title={title} description={description} />

      <dl className={styles.metricGrid}>
        <div className={styles.metric}>
          <dt><span>{isId ? "Terbuka & Diproses" : "Open & In Progress"}</span><Icon name="ticket" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.open + metrics.inProgress}</dd>
          <dd className={styles.metricNote}>
            {metrics.open} {isId ? "terbuka" : "open"} · {metrics.inProgress} {isId ? "diproses" : "in progress"}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Menunggu User" : "Waiting User"}</span><Icon name="clock" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.waitingUser}</dd>
          <dd className={styles.metricNote}>
            {isId ? "Sudah dibalas admin" : "Replied by support"}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Prioritas Mendesak" : "Urgent Active"}</span><Icon name="warning" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.urgentActive}</dd>
          <dd className={styles.metricNote}>
            {isId ? "Membutuhkan penanganan cepat" : "Needs priority attention"}
          </dd>
        </div>

        <div className={styles.metric}>
          <dt><span>{isId ? "Selesai & Ditutup" : "Resolved & Closed"}</span><Icon name="check" size={15} /></dt>
          <dd className={styles.metricValue}>{metrics.resolved + metrics.closed}</dd>
          <dd className={styles.metricNote}>
            {isId ? "Total tiket:" : "Total tickets:"} {metrics.total}
          </dd>
        </div>
      </dl>

      <form className={`${workspace.panel} ${styles.filterBar}`} onSubmit={handleFilter}>
        <select aria-label={isId ? "Status tiket" : "Ticket status"} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">{isId ? "Semua status" : "All statuses"}</option>
          <option value="active">{isId ? "Semua aktif" : "All active"}</option>
          {supportTicketStatuses.map((st) => (
            <option key={st} value={st}>{ticketStatusLabel(st, isId)}</option>
          ))}
        </select>

        <select aria-label={isId ? "Prioritas" : "Priority"} value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="all">{isId ? "Semua prioritas" : "All priorities"}</option>
          {supportTicketPriorities.map((pr) => (
            <option key={pr} value={pr}>{ticketPriorityLabel(pr, isId)}</option>
          ))}
        </select>

        <select aria-label={isId ? "Kategori" : "Category"} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">{isId ? "Semua kategori" : "All categories"}</option>
          {supportTicketCategories.map((cat) => (
            <option key={cat} value={cat}>{ticketCategoryLabel(cat, isId)}</option>
          ))}
        </select>

        <input
          type="search"
          placeholder={isId ? "Cari nomor tiket, subjek, nama, atau email..." : "Search ticket #, subject, name, or email..."}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />

        <button type="submit" className={workspace.primary} disabled={busy}>
          <Icon name="search" size={14} />
          {isId ? "Filter" : "Filter"}
        </button>

        <button
          type="button"
          className={workspace.secondary}
          disabled={busy}
          onClick={() => void fetchTickets({ append: false })}
        >
          <Icon name="refresh" size={14} />
          {isId ? "Muat ulang" : "Refresh"}
        </button>
      </form>

      <div className={styles.chatMonitorGrid}>
        <section className={styles.chatSessionList} aria-label={isId ? "Antrean tiket" : "Ticket queue"}>
          {items.length ? (
            <>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${workspace.panel} ${styles.chatSessionItem}`}
                  data-selected={selectedId === item.id ? "true" : undefined}
                  onClick={() => void openTicket(item.id)}
                >
                  <div className={styles.chatSessionTop}>
                    <strong>{item.ticketNumber}</strong>
                    <span className={styles.muted}>{fmt.format(new Date(item.lastMessageAt))}</span>
                  </div>
                  <p className={styles.chatSessionPreview}>{item.subject}</p>
                  <div className={styles.itemMetadata}>
                    <AdminStatus tone={ticketStatusTone(item.status)}>
                      {ticketStatusLabel(item.status, isId)}
                    </AdminStatus>
                    <AdminStatus tone={ticketPriorityTone(item.priority)}>
                      {ticketPriorityLabel(item.priority, isId)}
                    </AdminStatus>
                    <span className={styles.muted}>
                      {item.userName || item.userEmail || "User"}
                    </span>
                    <span className={styles.muted}>
                      {item.messageCount} {isId ? "pesan" : "msgs"}
                    </span>
                  </div>
                </button>
              ))}
              {nextCursor && (
                <button
                  type="button"
                  className={workspace.secondary}
                  disabled={busy}
                  onClick={() => void fetchTickets({ cursor: nextCursor, append: true })}
                >
                  {busy ? (isId ? "Memuat..." : "Loading...") : (isId ? "Muat tiket lainnya" : "Load more tickets")}
                </button>
              )}
            </>
          ) : (
            <AdminEmpty
              icon="ticket"
              title={isId ? "Belum ada tiket bantuan" : "No support tickets yet"}
              description={
                isId
                  ? "Tiket yang dibuat oleh pengguna melalui Studio akan muncul otomatis di sini."
                  : "Tickets submitted by users from Studio will appear here automatically."
              }
            />
          )}
        </section>

        <AdminTicketDetailPanel
          key={detail?.id ?? "none"}
          currentAdminId={currentAdminId}
          loading={loadingDetail}
          locale={locale}
          onUpdated={handleTicketUpdated}
          ticket={detail}
        />
      </div>
    </div>
  );
}
