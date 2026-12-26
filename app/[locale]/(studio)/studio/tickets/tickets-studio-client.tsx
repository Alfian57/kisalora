"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  supportTicketStatuses,
  type SupportTicketStatus,
  type UserTicketDetail,
  type UserTicketSummary,
} from "@/modules/support/ticket-contracts";
import { TicketCreateDialog } from "./ticket-create-dialog";
import css from "./tickets-studio.module.css";

const statusFilterOptions: ReadonlyArray<"all" | SupportTicketStatus> = ["all", ...supportTicketStatuses];

export function TicketsStudioClient({
  initialItems,
  initialNextCursor,
  initialDetail,
  locale,
}: {
  initialItems: UserTicketSummary[];
  initialNextCursor: string | null;
  initialDetail: UserTicketDetail | null;
  locale: string;
}) {
  const t = useTranslations("tickets");
  const [items, setItems] = useState<UserTicketSummary[]>(initialItems);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [statusFilter, setStatusFilter] = useState<"all" | SupportTicketStatus>("all");
  const [search, setSearch] = useState("");
  const [loadingList, setLoadingList] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialDetail?.id ?? initialItems[0]?.id ?? null);
  const [detail, setDetail] = useState<UserTicketDetail | null>(initialDetail);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const selectedRef = useRef(selectedId);
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const replyText = selectedId ? drafts[selectedId] ?? "" : "";
  const [hasSearched, setHasSearched] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const loadDetail = useCallback(async (ticketId: string) => {
    const request = ++detailRequest.current;
    selectedRef.current = ticketId;
    setSelectedId(ticketId);
    setDetail(null);
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/v1/tickets/${encodeURIComponent(ticketId)}`, { cache: "no-store" });
      if (request !== detailRequest.current) return;
      if (!res.ok) {
        notifyError(t("errorGeneric"));
        return;
      }
      const json = (await res.json()) as { data: UserTicketDetail };
      if (request === detailRequest.current && selectedRef.current === json.data.id) setDetail(json.data);
    } catch {
      notifyError(t("errorGeneric"));
    } finally {
      if (request === detailRequest.current) setLoadingDetail(false);
    }
  }, [t]);

  async function fetchList(opts: {
    status?: "all" | SupportTicketStatus;
    q?: string;
    cursor?: string | null;
    append?: boolean;
  } = {}) {
    const request = ++listRequest.current;
    setLoadingList(true);
    setHasSearched(true);
    try {
      const nextStatus = opts.status ?? statusFilter;
      const nextQ = opts.q ?? search;
      const params = new URLSearchParams();
      if (nextStatus !== "all") params.set("status", nextStatus);
      if (nextQ.trim()) params.set("q", nextQ.trim());
      if (opts.cursor) params.set("cursor", opts.cursor);
      const res = await fetch(`/api/v1/tickets?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { data: { items: UserTicketSummary[]; nextCursor: string | null } };
      if (request !== listRequest.current) return;
      setItems((prev) => (opts.append ? [...prev, ...json.data.items] : json.data.items));
      setNextCursor(json.data.nextCursor);
    } finally {
      if (request === listRequest.current) setLoadingList(false);
    }
  }

  function syncSummary(updated: UserTicketDetail, select = false) {
    const summary: UserTicketSummary = {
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
    };
    setItems((prev) => statusFilter === "all" || summary.status === statusFilter
      ? [summary, ...prev.filter((row) => row.id !== summary.id)]
      : prev.filter((row) => row.id !== summary.id));
    if (select) {
      detailRequest.current += 1;
      selectedRef.current = updated.id;
      setSelectedId(updated.id);
      setLoadingDetail(false);
    }
    if (selectedRef.current === updated.id) setDetail(updated);
    void fetchList({ append: false });
  }

  async function handleReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || detail.id !== selectedId || !replyText.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      const res = await fetch(`/api/v1/tickets/${encodeURIComponent(detail.id)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: replyText.trim() }),
      });
      if (!res.ok) {
        notifyError(t("errorGeneric"));
        return;
      }
      const json = (await res.json()) as { data: UserTicketDetail };
      setDrafts((previous) => ({ ...previous, [detail.id]: "" }));
      syncSummary(json.data);
      notifySuccess(t("replySuccess"));
    } catch {
      notifyError(t("errorGeneric"));
    } finally {
      setSendingReply(false);
    }
  }

  async function handleStatusAction(action: "close" | "reopen") {
    if (!detail || detail.id !== selectedId || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      const res = await fetch(`/api/v1/tickets/${encodeURIComponent(detail.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        notifyError(t("errorGeneric"));
        return;
      }
      const json = (await res.json()) as { data: UserTicketDetail };
      syncSummary(json.data);
      notifySuccess(action === "close" ? t("closedSuccess") : t("reopenedSuccess"));
    } catch {
      notifyError(t("errorGeneric"));
    } finally {
      setUpdatingStatus(false);
    }
  }

  const hasAny = hasSearched || items.length > 0 || statusFilter !== "all" || Boolean(search.trim());

  return (
    <section className={css.page}>
      <header className={css.header}>
        <div className={css.headerMeta}>
          <h1>{t("title")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <button type="button" className={css.primaryBtn} onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={15} />
          {t("create")}
        </button>
      </header>

      {!hasAny ? (
        <div className={css.emptyState}>
          <span className={css.emptyIcon}>
            <Icon name="ticket" size={22} />
          </span>
          <h2>{t("emptyTitle")}</h2>
          <p>{t("emptyBody")}</p>
          <button type="button" className={css.primaryBtn} onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={15} />
            {t("create")}
          </button>
        </div>
      ) : (
        <>
          <div className={css.toolbar}>
            <div className={css.filterTabs} role="group" aria-label={t("title")}>
              {statusFilterOptions.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={css.filterTab}
                  aria-pressed={statusFilter === key}
                  onClick={() => {
                    setStatusFilter(key);
                    void fetchList({ status: key, append: false });
                  }}
                >
                  {key === "all" ? t("allStatuses") : t(`statuses.${key}`)}
                </button>
              ))}
            </div>

            <form
              className={css.searchForm}
              onSubmit={(e) => {
                e.preventDefault();
                void fetchList({ append: false });
              }}
            >
              <Icon name="search" size={14} />
              <input
                type="search"
                value={search}
                placeholder={t("searchPlaceholder")}
                aria-label={t("searchPlaceholder")}
                onChange={(e) => setSearch(e.target.value)}
              />
            </form>
          </div>

          <div className={css.split}>
            <div className={css.listPanel}>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={css.ticketRow}
                  data-active={selectedId === item.id || undefined}
                  onClick={() => void loadDetail(item.id)}
                >
                  <div className={css.rowTop}>
                    <span className={css.ticketCode}>{item.ticketNumber}</span>
                    <span className={css.statusPill} data-status={item.status}>
                      {t(`statuses.${item.status}`)}
                    </span>
                  </div>
                  <strong className={css.ticketSubject}>{item.subject}</strong>
                  <div className={css.rowMeta}>
                    <span>{t(`categories.${item.category}`)}</span>
                    <span>·</span>
                    <span>{t("messagesCount", { count: item.messageCount })}</span>
                    <span>·</span>
                    <span>{fmt.format(new Date(item.lastMessageAt))}</span>
                  </div>
                </button>
              ))}

              {!items.length && !loadingList && (
                <p style={{ margin: "18px 8px", textAlign: "center", color: "var(--studio-muted)", fontSize: 13 }}>
                  {t("noMatches")}
                </p>
              )}

              {nextCursor && (
                <button
                  type="button"
                  className={css.secondaryBtn}
                  disabled={loadingList}
                  onClick={() => void fetchList({ cursor: nextCursor, append: true })}
                >
                  {t("loadMore")}
                </button>
              )}
            </div>

            <div className={css.detailPanel}>
              {loadingDetail ? (
                <div className={css.emptyState} style={{ border: 0 }}>
                  <p>{t("loading")}</p>
                </div>
              ) : !detail || detail.id !== selectedId ? (
                <div className={css.emptyState} style={{ border: 0 }}>
                  <span className={css.emptyIcon}>
                    <Icon name="ticket" size={22} />
                  </span>
                  <h3>{t("selectPromptTitle")}</h3>
                  <p>{t("selectPromptBody")}</p>
                  {selectedId && items.some((row) => row.id === selectedId) && (
                    <button type="button" className={css.secondaryBtn} onClick={() => void loadDetail(selectedId)}>
                      {items.find((row) => row.id === selectedId)?.ticketNumber}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <header className={css.detailHead}>
                    <div className={css.detailHeadMeta}>
                      <span className={css.ticketCode}>{detail.ticketNumber}</span>
                      <h2>{detail.subject}</h2>
                      <div className={css.detailChips}>
                        <span className={css.statusPill} data-status={detail.status}>
                          {t(`statuses.${detail.status}`)}
                        </span>
                        <span className={css.priorityPill} data-priority={detail.priority}>
                          {t(`priorities.${detail.priority}`)}
                        </span>
                        <span className={css.priorityPill}>{t(`categories.${detail.category}`)}</span>
                      </div>
                    </div>

                    {detail.status === "closed" ? (
                      <button
                        type="button"
                        className={css.secondaryBtn}
                        disabled={updatingStatus}
                        onClick={() => void handleStatusAction("reopen")}
                      >
                        <Icon name="refresh" size={14} />
                        {t("reopenTicket")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={css.secondaryBtn}
                        disabled={updatingStatus}
                        onClick={() => void handleStatusAction("close")}
                      >
                        <Icon name="check" size={14} />
                        {t("closeTicket")}
                      </button>
                    )}
                  </header>

                  <div className={css.thread}>
                    {detail.messages.map((msg) => (
                      <article key={msg.id} className={css.messageCard} data-role={msg.authorRole}>
                        <div className={css.messageHead}>
                          <span className={css.messageAuthor}>
                            <Icon name={msg.authorRole === "admin" ? "ticket" : "user"} size={14} />
                            {msg.authorRole === "admin" ? t("supportTeam") : t("you")}
                          </span>
                          <span className={css.messageTime}>{fmt.format(new Date(msg.createdAt))}</span>
                        </div>
                        <p className={css.messageBody}>{msg.body}</p>
                      </article>
                    ))}
                  </div>

                  {detail.status === "closed" ? (
                    <div className={css.closedBanner}>
                      <span>{t("closedNotice")}</span>
                      <button
                        type="button"
                        className={css.secondaryBtn}
                        disabled={updatingStatus}
                        onClick={() => void handleStatusAction("reopen")}
                      >
                        {t("reopenTicket")}
                      </button>
                    </div>
                  ) : (
                    <form className={css.replyForm} onSubmit={handleReply}>
                      <textarea
                        rows={3}
                        required
                        minLength={2}
                        maxLength={4000}
                        disabled={sendingReply}
                        value={replyText}
                        placeholder={t("replyPlaceholder")}
                        aria-label={t("replyPlaceholder")}
                        onChange={(e) => setDrafts((previous) => ({ ...previous, [detail.id]: e.target.value }))}
                      />
                      <div className={css.replyActions}>
                        <button type="submit" className={css.primaryBtn} disabled={sendingReply || !replyText.trim()}>
                          <Icon name="arrowRight" size={14} />
                          {sendingReply ? t("sending") : t("sendReply")}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}

      <TicketCreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => syncSummary(created, true)}
      />
    </section>
  );
}
