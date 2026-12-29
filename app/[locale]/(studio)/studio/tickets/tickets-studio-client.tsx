"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl } from "@/app/browse-url";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { ChatThreadSkeleton, ListRowsSkeleton } from "@/app/studio-skeletons";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  supportTicketStatuses,
  type SupportTicketStatus,
  type UserTicketDetail,
  type UserTicketSummary,
} from "@/modules/support/ticket-contracts";
import { StudioHubEmpty, StudioHubHeader } from "../hub/studio-hub-ui";
import hub from "../hub/studio-hub-ui.module.css";
import { TicketCreateDialog } from "./ticket-create-dialog";
import css from "./tickets-studio.module.css";

const statusFilterOptions: ReadonlyArray<"all" | SupportTicketStatus> = ["all", ...supportTicketStatuses];

type TicketsStudioProps = {
  initialItems: UserTicketSummary[];
  initialPage: number;
  initialTotal: number;
  initialTotalPages: number;
  pageSize: number;
  initialDetail: UserTicketDetail | null;
  initialStatus: "all" | SupportTicketStatus;
  initialSearch: string;
  locale: string;
};

export function TicketsStudioClient(props: TicketsStudioProps) {
  const t = useTranslations("tickets");
  const { push, replace } = useBrowseUrl();
  const updateSearch = useCallback((value: string) => replace({ q: value || null }, true), [replace]);
  const [createOpen, setCreateOpen] = useState(false);
  const [searchReset, setSearchReset] = useState(0);

  function resetFilters() {
    setSearchReset((value) => value + 1);
    push({ q: null, status: null }, true);
  }

  return (
    <section className={css.page}>
      <StudioHubHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <button type="button" className={workspace.primary} aria-haspopup="dialog" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={15} />
            <span>{t("create")}</span>
          </button>
        }
      />

      <div className={hub.toolbar}>
        <nav className={hub.filterTabs} aria-label={t("title")}>
          {statusFilterOptions.map((key) => (
            <button
              type="button"
              key={key}
              className={hub.filterTab}
              aria-current={props.initialStatus === key ? "page" : undefined}
              onClick={() => push({ status: key === "all" ? null : key }, true)}
            >
              {key === "all" ? t("allStatuses") : t(`statuses.${key}`)}
            </button>
          ))}
        </nav>

        <div className={hub.searchForm}>
          <Icon name="search" size={14} className={hub.searchIcon} />
          <BrowseSearchInput
            key={searchReset}
            query={props.initialSearch}
            onSearch={updateSearch}
            label={t("searchPlaceholder")}
            placeholder={t("searchPlaceholder")}
          />
        </div>
      </div>

      <TicketResults
        key={`${props.initialStatus}:${props.initialSearch}:${props.initialPage}`}
        {...props}
        createOpen={createOpen}
        onCloseCreate={() => setCreateOpen(false)}
        onResetFilters={resetFilters}
      />
    </section>
  );
}

function TicketResults({
  initialItems,
  initialPage,
  initialTotal,
  initialTotalPages,
  pageSize,
  initialDetail,
  initialStatus,
  initialSearch,
  locale,
  createOpen,
  onCloseCreate,
  onResetFilters,
}: TicketsStudioProps & { createOpen: boolean; onCloseCreate: () => void; onResetFilters: () => void }) {
  const t = useTranslations("tickets");
  const [items, setItems] = useState<UserTicketSummary[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [totalPages, setTotalPages] = useState(initialTotalPages);
  const statusFilter = initialStatus;
  const [loadingList, setLoadingList] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(initialDetail?.id ?? initialItems[0]?.id ?? null);
  const [detail, setDetail] = useState<UserTicketDetail | null>(initialDetail);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const selectedRef = useRef(selectedId);
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const replyText = selectedId ? drafts[selectedId] ?? "" : "";
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);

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

  async function fetchList() {
    const request = ++listRequest.current;
    setLoadingList(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (initialSearch) params.set("q", initialSearch);
      params.set("page", String(initialPage));
      params.set("limit", String(pageSize));
      const res = await fetch(`/api/v1/tickets?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data: { items: UserTicketSummary[]; total: number; totalPages: number };
      };
      if (request !== listRequest.current) return;
      setItems(json.data.items);
      setTotal(json.data.total);
      setTotalPages(json.data.totalPages);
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
    void fetchList();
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

  const filtered = statusFilter !== "all" || Boolean(initialSearch.trim());
  const resetAction = (
    <button type="button" className={workspace.secondary} onClick={onResetFilters}>
      {t("resetFilters")}
    </button>
  );

  return (
    <>
      {!items.length && !detail && !loadingDetail && !loadingList ? (
        <StudioHubEmpty
          icon={filtered ? "search" : "ticket"}
          title={filtered ? t("noMatches") : t("emptyTitle")}
          description={filtered ? undefined : t("emptyBody")}
          action={filtered ? resetAction : undefined}
        />
      ) : (
        <div className={css.split}>
          <div className={css.listPanel}>
            {loadingList && !items.length ? (
              <ListRowsSkeleton label={t("loading")} rows={5} compact />
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={css.ticketRow}
                  data-active={selectedId === item.id || undefined}
                  aria-pressed={selectedId === item.id}
                  onClick={() => void loadDetail(item.id)}
                >
                  <div className={css.rowTop}>
                    <span className={css.ticketCode}>{item.ticketNumber}</span>
                    <span className={css.statusText} data-status={item.status}>
                      {t(`statuses.${item.status}`)}
                    </span>
                  </div>
                  <strong className={css.ticketSubject}>{item.subject}</strong>
                  <div className={css.rowMeta}>
                    <span>{t(`categories.${item.category}`)}</span>
                    <span aria-hidden="true" className={css.metaDivider}>·</span>
                    <span>{t("messagesCount", { count: item.messageCount })}</span>
                    <span aria-hidden="true" className={css.metaDivider}>·</span>
                    <span>{fmt.format(new Date(item.lastMessageAt))}</span>
                  </div>
                </button>
              ))
            )}

            {!items.length && !loadingList && (
              <StudioHubEmpty embedded icon="search" title={t("noMatches")} action={filtered ? resetAction : undefined} />
            )}

            <StudioPagination
              compact
              page={initialPage}
              totalPages={totalPages}
              total={total}
              pageSize={pageSize}
              itemCount={items.length}
            />
          </div>

          <div className={css.detailPanel}>
            {loadingDetail ? (
              <ChatThreadSkeleton label={t("loading")} />
            ) : !detail || detail.id !== selectedId ? (
              <StudioHubEmpty
                embedded
                icon="ticket"
                title={t("selectPromptTitle")}
                description={t("selectPromptBody")}
                action={selectedId && items.some((row) => row.id === selectedId) ? (
                  <button type="button" className={workspace.secondary} onClick={() => void loadDetail(selectedId)}>
                    {items.find((row) => row.id === selectedId)?.ticketNumber}
                  </button>
                ) : undefined}
              />
            ) : (
              <>
                <header className={css.detailHead}>
                  <div className={css.detailHeadMeta}>
                    <span className={css.ticketCode}>{detail.ticketNumber}</span>
                    <h2>{detail.subject}</h2>
                    <div className={css.detailMeta}>
                      <span className={css.statusText} data-status={detail.status}>
                        {t(`statuses.${detail.status}`)}
                      </span>
                      <span aria-hidden="true" className={css.metaDivider}>·</span>
                      <span className={css.detailMetaText} data-priority={detail.priority}>
                        {t(`priorities.${detail.priority}`)}
                      </span>
                      <span aria-hidden="true" className={css.metaDivider}>·</span>
                      <span className={css.detailMetaText}>{t(`categories.${detail.category}`)}</span>
                    </div>
                  </div>

                  {detail.status === "closed" ? (
                    detail.canReopen !== false ? (
                      <button
                        type="button"
                        className={workspace.secondary}
                        disabled={updatingStatus}
                        onClick={() => void handleStatusAction("reopen")}
                      >
                        <Icon name="refresh" size={14} />
                        <span>{t("reopenTicket")}</span>
                      </button>
                    ) : null
                  ) : (
                    <button
                      type="button"
                      className={workspace.secondary}
                      disabled={updatingStatus}
                      onClick={() => void handleStatusAction("close")}
                    >
                      <Icon name="check" size={14} />
                      <span>{t("closeTicket")}</span>
                    </button>
                  )}
                </header>

                <div className={css.thread}>
                  {detail.messages.map((msg) => (
                    <article key={msg.id} className={css.messageCard} data-role={msg.authorRole}>
                      <header className={css.messageHead}>
                        <span className={css.messageAuthor}>
                          <Icon name={msg.authorRole === "admin" ? "ticket" : "user"} size={14} />
                          <span>{msg.authorRole === "admin" ? t("supportTeam") : t("you")}</span>
                        </span>
                        <time className={css.messageTime} dateTime={msg.createdAt}>
                          {fmt.format(new Date(msg.createdAt))}
                        </time>
                      </header>
                      <p className={css.messageBody}>{msg.body}</p>
                    </article>
                  ))}
                </div>

                {detail.status === "closed" ? (
                  <p className={css.closedBanner}>
                    {detail.reopenBlockedReason === "locked_by_admin"
                      ? t("closedLockedNotice")
                      : detail.reopenBlockedReason === "window_expired"
                        ? t("reopenWindowExpiredNotice")
                        : t("closedNotice")}
                  </p>
                ) : (
                  <form className={css.replyForm} onSubmit={handleReply}>
                    <label className="studioField">
                      <FieldCaption required>{t("replyLabel")}</FieldCaption>
                      <textarea
                        rows={3}
                        required
                        minLength={2}
                        maxLength={4000}
                        disabled={sendingReply}
                        value={replyText}
                        placeholder={t("replyPlaceholder")}
                        className={css.replyTextarea}
                        onChange={(e) => setDrafts((previous) => ({ ...previous, [detail.id]: e.target.value }))}
                      />
                    </label>
                    <div className={css.replyActions}>
                      <button type="submit" className={workspace.primary} disabled={sendingReply || !replyText.trim()}>
                        {sendingReply ? t("sending") : t("sendReply")}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <TicketCreateDialog
        open={createOpen}
        onClose={onCloseCreate}
        onCreated={(created) => syncSummary(created, true)}
      />
    </>
  );
}
