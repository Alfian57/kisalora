"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { useBrowseUrl } from "@/app/browse-url";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import {
  formatNetworkReferenceLabel,
  refundEligibilityTiers,
  refundReasonCategories,
  refundRequestStatuses,
  type AdminRefundRequestItem,
  type RefundRequestStatus,
} from "@/modules/billing/refund-contracts";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";

type RefundsCopy = typeof messages.admin.refunds;
type ReasonsCopy = typeof messages.billing.refundReasons;
type StatusCopy = typeof messages.billing.refundStatus;

const syncSchema = z.object({
  id: z.uuid(),
  status: z.string(),
  networkReference: z.string().nullable(),
});

function statusTone(status: RefundRequestStatus): "success" | "warning" | "danger" | "neutral" {
  if (status === "REFUNDED") return "success";
  if (status === "PENDING_REVIEW" || status === "APPROVED_PROCESSING") return "warning";
  if (status === "REJECTED" || status === "FAILED") return "danger";
  return "neutral";
}

export function AdminRefundRequestsPanel({
  items,
  pagination,
  filters,
  copy,
  reasonsCopy,
  statusCopy,
  locale,
}: {
  items: AdminRefundRequestItem[];
  pagination: { page: number; totalPages: number; total: number; limit: number };
  filters: { status: string; reason: string; eligibility: string; q: string };
  copy: RefundsCopy;
  reasonsCopy: ReasonsCopy;
  statusCopy: StatusCopy;
  locale: "en" | "id";
}) {
  const router = useRouter();
  const { pushLocal } = useBrowseUrl();
  const [selected, setSelected] = useState<AdminRefundRequestItem | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState(filters.q);

  function updateFilter(next: Partial<typeof filters>) {
    pushLocal({ ...filters, ...next, page: "1" });
  }

  async function syncOne(item: AdminRefundRequestItem) {
    if (syncingId) return;
    setSyncingId(item.id);
    try {
      await adminRequest(`/api/v1/admin/refund-requests/${item.id}/sync`, { method: "POST" }, syncSchema);
      notifySuccess(copy.syncedToast);
      router.refresh();
    } catch {
      notifyError(copy.syncFailed);
    } finally {
      setSyncingId(null);
    }
  }

  const usd = (cents: number | null) =>
    cents === null
      ? "—"
      : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <section className={styles.sectionStack} aria-label={copy.queueTab}>
      <div className={styles.toolbarRow}>
        <div className={styles.directoryControls}>
          <select
            aria-label={copy.filterStatus}
            className={styles.accountStatusFilter}
            value={filters.status}
            onChange={(e) => updateFilter({ status: e.target.value })}
          >
            <option value="all">{copy.allStatuses}</option>
            {refundRequestStatuses.map((s) => (
              <option key={s} value={s}>{statusCopy.states[s]}</option>
            ))}
          </select>
          <select
            aria-label={copy.filterReason}
            className={styles.accountStatusFilter}
            value={filters.reason}
            onChange={(e) => updateFilter({ reason: e.target.value })}
          >
            <option value="all">{copy.allReasons}</option>
            {refundReasonCategories.map((cat) => (
              <option key={cat} value={cat}>{reasonsCopy[cat].label}</option>
            ))}
          </select>
          <select
            aria-label={copy.filterEligibility}
            className={styles.accountStatusFilter}
            value={filters.eligibility}
            onChange={(e) => updateFilter({ eligibility: e.target.value })}
          >
            <option value="all">{copy.allEligibility}</option>
            {refundEligibilityTiers.map((tier) => (
              <option key={tier} value={tier}>
                {tier === "STANDARD_ELIGIBLE" ? statusCopy.eligibilityStandard : statusCopy.eligibilityException}
              </option>
            ))}
          </select>
          <form
            className={styles.directorySearch}
            onSubmit={(e) => {
              e.preventDefault();
              updateFilter({ q: searchText.trim() });
            }}
          >
            <input
              aria-label={copy.searchPlaceholder}
              placeholder={copy.searchPlaceholder}
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </form>
        </div>
      </div>

      {items.length ? (
        <>
          <div className={styles.reviewList}>
            {items.map((item) => {
              const snap = item.eligibilitySnapshot;
              const canDecide = item.status === "PENDING_REVIEW" || item.status === "FAILED";
              const canSync = Boolean(item.dodoRefundId || (item.paymentMode === "mock" && item.status === "REFUNDED" && !item.networkReference));
              return (
                <article className={`${workspace.panel} ${styles.reviewCard}`} key={item.id}>
                  <header className={styles.itemHeader}>
                    <div>
                      <h2 className={`${workspace.cardTitle} ${styles.cardTitleReset}`}>{item.ownerEmail}</h2>
                      <p className={styles.cardSubtext}>
                        {formatAppDateTime(item.createdAt, locale)} · {item.paymentMode}
                      </p>
                    </div>
                    <div className={styles.refundHeaderBadges}>
                      <AdminStatus tone={item.eligibilityTier === "STANDARD_ELIGIBLE" ? "success" : "warning"}>
                        {item.eligibilityTier === "STANDARD_ELIGIBLE" ? copy.eligibleShort : copy.exceptionShort}
                      </AdminStatus>
                      <AdminStatus tone={statusTone(item.status)}>
                        {statusCopy.states[item.status]}
                      </AdminStatus>
                    </div>
                  </header>

                  <dl className={styles.moderationRecord}>
                    <div>
                      <dt>{copy.productAndAmount}</dt>
                      <dd>{snap.kind} · {snap.code} · {usd(snap.priceCents)}</dd>
                    </div>
                    <div>
                      <dt>{copy.usageAndAge}</dt>
                      <dd>
                        {snap.creditsUsed} / {snap.creditsTotal} cr · {snap.daysSincePurchase}d
                      </dd>
                    </div>
                    <div>
                      <dt>{statusCopy.reasonLabel}</dt>
                      <dd>{reasonsCopy[item.reasonCategory].label}</dd>
                    </div>
                    <div>
                      <dt>{copy.userMessage}</dt>
                      <dd>{item.reasonDetails}</dd>
                    </div>
                    {item.providerPaymentId && (
                      <div>
                        <dt>{copy.providerPaymentId}</dt>
                        <dd className={styles.refundMono}>{item.providerPaymentId}</dd>
                      </div>
                    )}
                    {item.dodoRefundId && (
                      <div>
                        <dt>{statusCopy.refundIdLabel}</dt>
                        <dd className={styles.refundMono}>{item.dodoRefundId}</dd>
                      </div>
                    )}
                    {item.networkReference && (
                      <div>
                        <dt>{formatNetworkReferenceLabel(item.networkReferenceType, locale)}</dt>
                        <dd className={styles.refundMono}>{item.networkReference}</dd>
                      </div>
                    )}
                  </dl>

                  {item.providerFailureMessage && (
                    <p className={styles.error} role="alert">
                      <strong>{item.providerFailureCode ?? "ERROR"}:</strong> {item.providerFailureMessage}
                    </p>
                  )}

                  {item.adminDecisionNote && (
                    <p className={styles.cardSubtext}>
                      <strong>{statusCopy.adminNoteLabel}:</strong> {item.adminDecisionNote}
                    </p>
                  )}

                  <div className={styles.formActions}>
                    {canSync && (
                      <button
                        className={workspace.secondary}
                        disabled={syncingId === item.id}
                        type="button"
                        onClick={() => void syncOne(item)}
                      >
                        <Icon name="refresh" size={14} />
                        {syncingId === item.id ? copy.working : copy.syncReference}
                      </button>
                    )}
                    {canDecide && (
                      <button
                        aria-haspopup="dialog"
                        className={workspace.primary}
                        type="button"
                        onClick={() => setSelected(item)}
                      >
                        {item.status === "FAILED" ? copy.retryOrReject : copy.reviewAction}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <StudioPagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            pageSize={pagination.limit}
            itemCount={items.length}
          />
        </>
      ) : (
        <AdminEmpty icon="wallet" title={copy.emptyTitle} description={copy.emptyDescription} />
      )}

      {selected && (
        <RefundDecisionDialog
          copy={copy}
          item={selected}
          locale={locale}
          reasonsCopy={reasonsCopy}
          onClose={() => setSelected(null)}
          onDone={() => {
            setSelected(null);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

function RefundDecisionDialog({
  item,
  copy,
  reasonsCopy,
  locale,
  onClose,
  onDone,
}: {
  item: AdminRefundRequestItem;
  copy: RefundsCopy;
  reasonsCopy: ReasonsCopy;
  locale: "en" | "id";
  onClose: () => void;
  onDone: () => void;
}) {
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");

  async function execute() {
    if (busy) return;
    const trimmed = note.trim();
    if (trimmed.length < 8) {
      setError(copy.noteTooShort);
      return;
    }
    if (decision === "approve" && !confirm) {
      setError(copy.confirmRequired);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = decision === "approve"
        ? { decision: "approve" as const, note: trimmed, confirm: true as const }
        : { decision: "reject" as const, note: trimmed };
      await adminRequest(
        `/api/v1/admin/refund-requests/${item.id}`,
        { method: "PATCH", body: JSON.stringify(payload) },
        z.object({ id: z.uuid(), status: z.string() }),
      );
      notifySuccess(decision === "approve" ? copy.approvedToast : copy.rejectedToast);
      onDone();
    } catch (err) {
      if (handleReauthError(err, async () => { await execute(); })) return;
      setError(err instanceof Error ? err.message : copy.decisionFailed);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void execute();
  }

  return (
    <>
      <StudioActionDialog
        open
        wide
        busy={busy}
        title={copy.decisionDialogTitle}
        description={`${item.ownerEmail} · ${reasonsCopy[item.reasonCategory].label}`}
        onClose={onClose}
      >
        <dl className={styles.moderationRecord}>
          <div>
            <dt>{copy.productAndAmount}</dt>
            <dd>
              {item.eligibilitySnapshot.kind} · {item.eligibilitySnapshot.code} · $
              {(item.eligibilitySnapshot.priceCents / 100).toFixed(2)} USD
            </dd>
          </div>
          <div>
            <dt>{copy.usageAndAge}</dt>
            <dd>
              {item.eligibilitySnapshot.creditsUsed} / {item.eligibilitySnapshot.creditsTotal} cr ·{" "}
              {item.eligibilitySnapshot.daysSincePurchase}d
            </dd>
          </div>
          <div>
            <dt>{copy.userMessage}</dt>
            <dd>{item.reasonDetails}</dd>
          </div>
        </dl>

        <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit}>
          <label>
            <FieldCaption required>{copy.decisionLabel}</FieldCaption>
            <select
              disabled={busy}
              value={decision}
              onChange={(e) => setDecision(e.target.value === "reject" ? "reject" : "approve")}
            >
              <option value="approve">{copy.decisionApprove}</option>
              <option value="reject">{copy.decisionReject}</option>
            </select>
          </label>

          <label>
            <FieldCaption required>{copy.decisionNoteLabel}</FieldCaption>
            <textarea
              disabled={busy}
              maxLength={500}
              minLength={8}
              placeholder={copy.decisionNotePlaceholder}
              required
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {decision === "approve" && (
            <label className={styles.refundConfirmRow}>
              <input
                checked={confirm}
                disabled={busy}
                type="checkbox"
                onChange={(e) => setConfirm(e.target.checked)}
              />
              <span>
                {item.paymentMode === "mock" ? copy.approveConfirmMock : copy.approveConfirmLive}
              </span>
            </label>
          )}

          {error && <p className={styles.error} role="alert">{error}</p>}

          <div className={styles.formActions}>
            <button className={workspace.secondary} disabled={busy} type="button" onClick={onClose}>
              {copy.cancel}
            </button>
            <button
              className={decision === "approve" ? workspace.danger : workspace.primary}
              disabled={busy}
              type="submit"
            >
              {busy ? copy.working : decision === "approve" ? copy.decisionApprove : copy.decisionReject}
            </button>
          </div>
        </form>
      </StudioActionDialog>
      {reauthDialog}
    </>
  );
}
