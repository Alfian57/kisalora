"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { ListRowsSkeleton } from "@/app/studio-skeletons";
import { Tooltip } from "@/app/studio-tooltip";
import workspace from "@/app/workspace.module.css";
import { parsePageParam } from "@/lib/pagination";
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
  initialPagination,
  initialDetail,
  locale,
  title,
  description,
}: {
  currentAdminId: string;
  initialMetrics: AdminTicketMetrics;
  initialItems: AdminTicketSummary[];
  initialPagination: { page: number; totalPages: number; total: number; limit: number };
  initialDetail: AdminTicketDetail | null;
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const status = params.get("status") ?? "all";
  const priority = params.get("priority") ?? "all";
  const category = params.get("category") ?? "all";
  const page = parsePageParam(params.get("page"), initialPagination.page);
  const { query: q, onSearch } = useLocalBrowseSearch("q");

  const [metrics, setMetrics] = useState(initialMetrics);
  const [items, setItems] = useState(initialItems);
  const [pagination, setPagination] = useState(initialPagination);
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(
    params.get("ticket") ?? initialDetail?.id ?? initialItems[0]?.id ?? null,
  );
  const [detail, setDetail] = useState<AdminTicketDetail | null>(initialDetail);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const selectedRef = useRef<string | null>(initialDetail?.id ?? null);
  const detailRequest = useRef(0);
  const mountedFilterRef = useRef(false);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jakarta" });

  const fetchTickets = useCallback(async (opts: {
    status: string;
    priority: string;
    category: string;
    q: string;
    page: number;
  }) => {
    setBusy(true);
    try {
      const searchParams = new URLSearchParams();
      if (opts.status !== "all") searchParams.set("status", opts.status);
      if (opts.priority !== "all") searchParams.set("priority", opts.priority);
      if (opts.category !== "all") searchParams.set("category", opts.category);
      if (opts.q.trim()) searchParams.set("q", opts.q.trim());
      searchParams.set("page", String(opts.page));
      searchParams.set("limit", String(initialPagination.limit));
      const res = await fetch(`/api/v1/admin/tickets?${searchParams.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: {
          metrics: AdminTicketMetrics;
          items: AdminTicketSummary[];
          total: number;
          page: number;
          totalPages: number;
          limit: number;
        };
      };
      setMetrics(json.data.metrics);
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
    void fetchTickets({ status, priority, category, q, page });
  }, [category, fetchTickets, page, priority, q, status]);

  const openTicket = useCallback(async (ticketId: string, syncUrl = true) => {
    const request = ++detailRequest.current;
    selectedRef.current = ticketId;
    setSelectedId(ticketId);
    if (syncUrl) pushLocal({ ticket: ticketId });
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
  }, [pushLocal]);

  useEffect(() => {
    const urlTicket = params.get("ticket");
    if (urlTicket && urlTicket !== selectedRef.current) {
      void openTicket(urlTicket, false);
    }
  }, [openTicket, params]);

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
    void fetchTickets({ status, priority, category, q, page });
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading title={title} description={description} />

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

      <div className={`${workspace.panel} ${styles.filterBar}`} role="search" aria-label={title}>
        <select
          aria-label={isId ? "Status tiket" : "Ticket status"}
          value={status}
          onChange={(e) => pushLocal({ status: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua status" : "All statuses"}</option>
          <option value="active">{isId ? "Semua aktif" : "All active"}</option>
          {supportTicketStatuses.map((st) => (
            <option key={st} value={st}>{ticketStatusLabel(st, isId)}</option>
          ))}
        </select>

        <select
          aria-label={isId ? "Prioritas" : "Priority"}
          value={priority}
          onChange={(e) => pushLocal({ priority: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua prioritas" : "All priorities"}</option>
          {supportTicketPriorities.map((pr) => (
            <option key={pr} value={pr}>{ticketPriorityLabel(pr, isId)}</option>
          ))}
        </select>

        <select
          aria-label={isId ? "Kategori" : "Category"}
          value={category}
          onChange={(e) => pushLocal({ category: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua kategori" : "All categories"}</option>
          {supportTicketCategories.map((cat) => (
            <option key={cat} value={cat}>{ticketCategoryLabel(cat, isId)}</option>
          ))}
        </select>

        <div className={styles.searchField}>
          <Icon name="search" size={15} className={styles.searchFieldIcon} />
          <BrowseSearchInput
            query={q}
            onSearch={onSearch}
            label={isId ? "Cari tiket bantuan" : "Search support tickets"}
            placeholder={isId ? "Cari nomor tiket, subjek, nama, atau email..." : "Search ticket #, subject, name, or email..."}
          />
        </div>

        <Tooltip content={isId ? "Muat ulang tiket" : "Refresh tickets"} side="top">
          <button
            type="button"
            className={styles.iconActionBtn}
            aria-label={isId ? "Muat ulang tiket" : "Refresh tickets"}
            disabled={busy}
            onClick={() => void fetchTickets({ status, priority, category, q, page })}
          >
            <Icon name="refresh" size={15} />
          </button>
        </Tooltip>
      </div>

      <div className={styles.chatMonitorGrid}>
        <section className={styles.chatSessionList} aria-label={isId ? "Antrean tiket" : "Ticket queue"}>
          {busy ? (
            <ListRowsSkeleton label={isId ? "Memuat tiket bantuan…" : "Loading support tickets…"} rows={5} compact />
          ) : items.length ? (
            <>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`${workspace.panel} ${styles.chatSessionItem}`}
                  data-selected={selectedId === item.id ? "true" : undefined}
                  aria-current={selectedId === item.id ? "true" : undefined}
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
              <StudioPagination
                compact
                local
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.limit}
                itemCount={items.length}
              />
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
