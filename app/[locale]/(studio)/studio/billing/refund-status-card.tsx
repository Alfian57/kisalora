"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import {
  formatNetworkReferenceLabel,
  type RefundRequestSummaryDTO,
} from "@/modules/billing/refund-contracts";
import css from "./billing.module.css";

type StatusCopy = typeof messages.billing.refundStatus;
type ReasonsCopy = typeof messages.billing.refundReasons;

const refundSyncResponseSchema = z.object({
  data: z.object({
    id: z.uuid(),
    status: z.string(),
    networkReference: z.string().nullable(),
  }),
});

export function RefundStatusCard({
  request,
  copy,
  reasonsCopy,
  locale,
  cancelLabel,
}: {
  request: RefundRequestSummaryDTO;
  copy: StatusCopy;
  reasonsCopy: ReasonsCopy;
  locale: "en" | "id";
  cancelLabel: string;
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [copied, setCopied] = useState(false);

  const statusTone =
    request.status === "REFUNDED"
      ? "PAID"
      : request.status === "REJECTED" || request.status === "FAILED"
        ? "REFUNDED"
        : request.status === "WITHDRAWN"
          ? "CANCELLED"
          : "PENDING";

  async function copyReference() {
    if (!request.networkReference) return;
    try {
      await navigator.clipboard.writeText(request.networkReference);
      setCopied(true);
      notifySuccess(copy.referenceCopied);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notifyError(copy.copyFailed);
    }
  }

  async function syncReference() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/v1/billing/refund-requests/${request.id}/sync-reference`, {
        method: "POST",
        cache: "no-store",
      });
      if (!res.ok) {
        notifyError(copy.syncFailed);
        return;
      }
      const parsed = refundSyncResponseSchema.safeParse(await res.json());
      if (parsed.success && parsed.data.data.networkReference) {
        notifySuccess(copy.referenceUpdated);
      } else {
        notifySuccess(copy.referenceStillPending);
      }
      router.refresh();
    } catch {
      notifyError(copy.syncFailed);
    } finally {
      setSyncing(false);
    }
  }

  async function withdrawRequest() {
    if (withdrawing) return;
    setWithdrawing(true);
    try {
      const res = await fetch(`/api/v1/billing/refund-requests/${request.id}/withdraw`, {
        method: "POST",
        cache: "no-store",
      });
      if (!res.ok) {
        notifyError(copy.withdrawFailed);
        return;
      }
      notifySuccess(copy.withdrawnDone);
      setConfirmWithdraw(false);
      router.refresh();
    } catch {
      notifyError(copy.withdrawFailed);
    } finally {
      setWithdrawing(false);
    }
  }

  const refLabel = formatNetworkReferenceLabel(request.networkReferenceType, locale);

  return (
    <section className={css.refundStatusCard} aria-labelledby={`refund-status-${request.id}`}>
      <header className={css.refundStatusHead}>
        <div>
          <h2 className={css.refundStatusTitle} id={`refund-status-${request.id}`}>
            {copy.title}
          </h2>
          <p className={css.refundStatusSub}>
            {formatAppDateTime(request.createdAt, locale)}
          </p>
        </div>
        <span className={css.statusIndicator} data-status={statusTone} role="status">
          {copy.states[request.status]}
        </span>
      </header>

      <dl className={css.summaryList}>
        <div className={css.summaryRow}>
          <dt>{copy.reasonLabel}</dt>
          <dd>{reasonsCopy[request.reasonCategory].label}</dd>
        </div>
        <div className={css.summaryRow}>
          <dt>{copy.eligibilityLabel}</dt>
          <dd>
            {request.eligibilityTier === "STANDARD_ELIGIBLE"
              ? copy.eligibilityStandard
              : copy.eligibilityException}
          </dd>
        </div>
        {request.dodoRefundId && (
          <div className={css.summaryRow}>
            <dt>{copy.refundIdLabel}</dt>
            <dd className={css.monoText}>{request.dodoRefundId}</dd>
          </div>
        )}
        {request.completedAt && (
          <div className={css.summaryRow}>
            <dt>{copy.processedAtLabel}</dt>
            <dd>{formatAppDateTime(request.completedAt, locale)}</dd>
          </div>
        )}
      </dl>

      <p className={css.refundNoteText}>{copy.originalMethodNotice}</p>

      {request.adminDecisionNote && (
        <div className={css.refundDecisionBox}>
          <strong>{copy.adminNoteLabel}</strong>
          <p>{request.adminDecisionNote}</p>
        </div>
      )}

      {(request.status === "REFUNDED" || request.status === "APPROVED_PROCESSING") && (
        <div className={css.networkRefBox}>
          <div className={css.networkRefMeta}>
            <span className={css.networkRefLabel}>{refLabel}</span>
            {request.networkReference ? (
              <div className={css.promoCodeBox}>
                <code className={css.networkRefCode}>{request.networkReference}</code>
                <button className={css.promoCopyBtn} type="button" onClick={() => void copyReference()}>
                  <Icon name={copied ? "check" : "copy"} size={13} />
                  <span>{copied ? copy.copied : copy.copy}</span>
                </button>
              </div>
            ) : (
              <p className={css.networkRefPending}>{copy.referencePending}</p>
            )}
            <p className={css.networkRefHint}>{copy.referenceHint}</p>
          </div>
          {!request.networkReference && (
            <button
              className={workspace.secondary}
              disabled={syncing}
              type="button"
              onClick={() => void syncReference()}
            >
              <Icon name="refresh" size={14} />
              <span>{syncing ? copy.checkingReference : copy.checkReference}</span>
            </button>
          )}
        </div>
      )}

      {request.status === "PENDING_REVIEW" && (
        <div className={css.checkoutActions}>
          <button
            className={workspace.secondary}
            disabled={withdrawing}
            type="button"
            onClick={() => setConfirmWithdraw(true)}
          >
            {copy.withdrawAction}
          </button>
        </div>
      )}

      {confirmWithdraw && (
        <ConfirmationDialog
          title={copy.withdrawAction}
          label={copy.withdrawAction}
          message={copy.withdrawConfirm}
          cancelLabel={cancelLabel}
          onConfirm={async () => {
            await withdrawRequest();
          }}
          onClose={() => setConfirmWithdraw(false)}
        />
      )}
    </section>
  );
}
