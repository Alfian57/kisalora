"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useBrowseUrl } from "@/app/browse-url";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { requestError } from "../../(studio)/studio/studio-actions";
import workspace from "@/app/workspace.module.css";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { notifySuccess } from "@/lib/ui/toast";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.portfolio;
type QueueItem = { id: string; slug: string; displayName: string; createdAt: string };
type CommentItem = QueueItem & { body: string };
type ReportItem = QueueItem & { reason: string; details: string };
type Action = "approved" | "rejected" | "reviewed" | "dismissed";

type Queue = "comments" | "reports";

type QueuePagination = { page: number; pageSize: number; total: number; totalPages: number };

export function PortfolioModeration({
  comments,
  commentsPagination,
  reports,
  reportsPagination,
  copy,
  locale,
  admin,
}: {
  comments: CommentItem[];
  commentsPagination: QueuePagination;
  reports: ReportItem[];
  reportsPagination: QueuePagination;
  copy: Copy;
  admin: typeof messages.admin;
  locale: Locale;
}) {
  const { params, pushLocal } = useBrowseUrl();
  const requested = params.get("tab");
  const [defaultQueue] = useState<Queue>(!commentsPagination.total && reportsPagination.total ? "reports" : "comments");
  const active: Queue = requested === "comments" || requested === "reports"
    ? requested
    : defaultQueue;
  const uid = useId();
  const commentsTab = useRef<HTMLButtonElement>(null);
  const reportsTab = useRef<HTMLButtonElement>(null);
  const count = new Intl.NumberFormat(locale);
  const tabs = [
    {
      id: "comments",
      label: admin.moderationComments,
      icon: "script",
      items: comments,
      pagination: commentsPagination,
      paramName: "page",
      empty: admin.noPendingComments,
      emptyDescription: admin.noPendingCommentsDescription,
    },
    {
      id: "reports",
      label: admin.moderationReports,
      icon: "warning",
      items: reports,
      pagination: reportsPagination,
      paramName: "reportsPage",
      empty: admin.noPendingReports,
      emptyDescription: admin.noPendingReportsDescription,
    },
  ] as const;

  function selectTab(queue: Queue) {
    pushLocal({ tab: queue });
  }

  function switchTab(event: KeyboardEvent<HTMLButtonElement>, current: Queue) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? tabs[0] : event.key === "End" || current === "comments" ? tabs[1] : tabs[0];
    selectTab(next.id);
    (next.id === "comments" ? commentsTab : reportsTab).current?.focus();
  }

  return (
    <section className={styles.sectionStack}>
      <div className={styles.reviewTabs} role="tablist" aria-label={admin.navModeration}>
        {tabs.map(({ id, label, icon, pagination }) => (
          <button
            key={id}
            ref={id === "comments" ? commentsTab : reportsTab}
            role="tab"
            type="button"
            id={`${uid}-${id}`}
            aria-controls={`${uid}-${id}-items`}
            aria-selected={active === id}
            tabIndex={active === id ? 0 : -1}
            onClick={() => selectTab(id)}
            onKeyDown={(event) => switchTab(event, id)}
          >
            <Icon name={icon} size={15} />
            <span>{label}</span>
            <span className={styles.reviewTabCount}>{count.format(pagination.total)}</span>
          </button>
        ))}
      </div>

      {tabs.map(({ id, icon, items, pagination, paramName, empty, emptyDescription }) => (
        <div
          key={id}
          id={`${uid}-${id}-items`}
          role="tabpanel"
          aria-labelledby={`${uid}-${id}`}
          tabIndex={active === id ? 0 : -1}
          hidden={active !== id}
        >
          {items.length ? (
            <>
              <div className={styles.reviewList}>
                {items.map((item) => (
                  <ModerationCard key={item.id} item={item} copy={copy} admin={admin} locale={locale} />
                ))}
              </div>
              <StudioPagination
                paramName={paramName}
                page={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.pageSize}
                itemCount={items.length}
              />
            </>
          ) : (
            <AdminEmpty icon={icon} title={empty} description={emptyDescription} />
          )}
        </div>
      ))}
    </section>
  );
}

function ModerationCard({ item, copy, admin, locale }: {
  item: CommentItem | ReportItem;
  copy: Copy;
  admin: typeof messages.admin;
  locale: Locale;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [decided, setDecided] = useState(false);
  const [error, setError] = useState("");
  const comment = "body" in item;
  const reasons: Record<string, string> = {
    spam: copy.spam,
    copyright: copy.copyright,
    harassment: copy.harassment,
    privacy: copy.privacyReason,
    other: copy.other,
  };

  async function decide(status: Action) {
    if (submitting.current || decided) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/v1/admin/portfolio", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: comment ? "comment" : "report", id: item.id, status }),
      });
      if (!response.ok) {
        setError(await requestError(response) === "MODERATION_CONFLICT" ? copy.moderationConflict : copy.moderationFailed);
        return;
      }
      setDecided(true);
      notifySuccess(copy.saved);
      router.refresh();
    } catch {
      setError(copy.moderationFailed);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <article className={`${workspace.panel} ${styles.moderationCard}`} aria-busy={pending}>
      <header className={styles.itemHeader}>
        <div>
          <h2 className={`${workspace.cardTitle} ${styles.cardTitleReset}`}>{item.displayName || item.slug}</h2>
          <p className={`${styles.muted} ${styles.itemMetadata}`}>
            {item.displayName && <span>{item.slug}</span>}
            <time dateTime={item.createdAt}>
              {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(item.createdAt))} (UTC+7)
            </time>
          </p>
        </div>
        <AdminStatus tone={comment ? "neutral" : "warning"}>
          {comment ? admin.commentType : `${admin.reportType} · ${reasons[item.reason] ?? copy.other}`}
        </AdminStatus>
      </header>
      {comment && <p className={styles.moderationText}>{item.body}</p>}
      {!comment && item.details && <p className={styles.moderationText}>{item.details}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <footer className={styles.moderationActions}>
        {decided ? (
          <p className={styles.status} role="status">{copy.saved}</p>
        ) : (
          <div className={styles.formActions}>
            <button
              className={workspace.secondary}
              disabled={pending}
              onClick={() => void decide(comment ? "rejected" : "dismissed")}
              type="button"
            >
              {comment ? copy.reject : copy.dismiss}
            </button>
            <button
              className={workspace.primary}
              disabled={pending}
              onClick={() => void decide(comment ? "approved" : "reviewed")}
              type="button"
            >
              {pending ? copy.working : comment ? copy.approve : copy.markReviewed}
            </button>
          </div>
        )}
      </footer>
    </article>
  );
}
