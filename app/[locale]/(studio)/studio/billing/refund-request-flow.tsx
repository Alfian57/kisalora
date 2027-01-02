"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import workspace from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import {
  refundReasonCategories,
  type CheckoutRefundEligibilityDTO,
  type RefundAlternativeAction,
  type RefundReasonCategory,
} from "@/modules/billing/refund-contracts";
import css from "./billing.module.css";

type FlowCopy = typeof messages.billing.refundFlow;
type ReasonsCopy = typeof messages.billing.refundReasons;

function sendRetentionEvent(payload: {
  checkoutIntentId: string;
  eventType: "FLOW_OPENED" | "REASON_SELECTED" | "ALTERNATIVE_CHOSEN";
  reasonCategory?: RefundReasonCategory;
  alternativeAction?: RefundAlternativeAction;
}) {
  void fetch("/api/v1/billing/refund-retention-events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => undefined);
}

export function RefundRequestFlow({
  eligibility,
  productName,
  locale,
  copy,
  reasonsCopy,
}: {
  eligibility: CheckoutRefundEligibilityDTO;
  productName: string;
  locale: "en" | "id";
  copy: FlowCopy;
  reasonsCopy: ReasonsCopy;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reason, setReason] = useState<RefundReasonCategory | null>(null);
  const [details, setDetails] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [error, setError] = useState("");

  function openFlow() {
    setStep(1);
    setReason(null);
    setDetails("");
    setAcknowledged(false);
    setError("");
    setOpen(true);
    sendRetentionEvent({
      checkoutIntentId: eligibility.intentId,
      eventType: "FLOW_OPENED",
    });
  }

  function closeFlow() {
    if (busy || cancelBusy) return;
    setOpen(false);
  }

  function advanceToSolutions() {
    if (!reason) {
      setError(copy.selectReasonError);
      return;
    }
    setError("");
    setStep(2);
    sendRetentionEvent({
      checkoutIntentId: eligibility.intentId,
      eventType: "REASON_SELECTED",
      reasonCategory: reason,
    });
  }

  function chooseKeepPlan() {
    sendRetentionEvent({
      checkoutIntentId: eligibility.intentId,
      eventType: "ALTERNATIVE_CHOSEN",
      reasonCategory: reason ?? undefined,
      alternativeAction: "keep_plan",
    });
    notifySuccess(copy.keptPlanToast);
    setOpen(false);
  }

  function chooseSupportTicket() {
    sendRetentionEvent({
      checkoutIntentId: eligibility.intentId,
      eventType: "ALTERNATIVE_CHOSEN",
      reasonCategory: reason ?? undefined,
      alternativeAction: "open_support_ticket",
    });
    setOpen(false);
  }

  async function chooseCancelAutoRenew() {
    if (cancelBusy) return;
    setCancelBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/billing/cancel", {
        method: "POST",
        cache: "no-store",
      });
      if (!res.ok) {
        setError(copy.cancelAutoRenewFailed);
        return;
      }
      sendRetentionEvent({
        checkoutIntentId: eligibility.intentId,
        eventType: "ALTERNATIVE_CHOSEN",
        reasonCategory: reason ?? undefined,
        alternativeAction: "cancel_auto_renew",
      });
      notifySuccess(copy.cancelAutoRenewDone);
      setOpen(false);
      router.refresh();
    } catch {
      setError(copy.cancelAutoRenewFailed);
    } finally {
      setCancelBusy(false);
    }
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reason) return;
    const trimmed = details.trim();
    if (trimmed.length < 20) {
      setError(copy.detailsTooShort);
      return;
    }
    if (!acknowledged) {
      setError(copy.acknowledgeRequired);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/v1/billing/refund-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkoutIntentId: eligibility.intentId,
          reasonCategory: reason,
          reasonDetails: trimmed,
          acknowledgedImpact: true,
        }),
        cache: "no-store",
      });
      if (!res.ok) {
        setError(copy.submitFailed);
        return;
      }
      notifySuccess(copy.submittedToast);
      setOpen(false);
      router.refresh();
    } catch {
      setError(copy.submitFailed);
    } finally {
      setBusy(false);
    }
  }

  const snap = eligibility.snapshot;
  const isPriceOrPlanReason = reason === "too_expensive" || reason === "wrong_plan_selected";
  const isStandard = eligibility.eligibilityTier === "STANDARD_ELIGIBLE";

  return (
    <>
      <div className={css.checkoutHelpFooter}>
        <button className={css.subtleHelpLink} type="button" onClick={openFlow}>
          {copy.triggerLabel}
        </button>
      </div>

      <StudioActionDialog
        open={open}
        wide
        busy={busy || cancelBusy}
        title={step === 1 ? copy.step1Title : step === 2 ? copy.step2Title : copy.step3Title}
        description={copy.stepCounter.replace("{step}", String(step)).replace("{product}", productName)}
        onClose={closeFlow}
      >
        <div className={css.refundFlowStack}>
          {step === 1 && (
            <>
              <p className={css.refundFlowLead}>{copy.step1Lead}</p>
              <fieldset className={css.refundReasonGrid}>
                <legend className={css.srOnly}>{copy.step1Title}</legend>
                {refundReasonCategories.map((cat) => {
                  const selected = reason === cat;
                  return (
                    <label
                      className={css.refundReasonOption}
                      data-selected={selected || undefined}
                      key={cat}
                    >
                      <input
                        checked={selected}
                        name="refundReason"
                        type="radio"
                        value={cat}
                        onChange={() => {
                          setReason(cat);
                          setError("");
                        }}
                      />
                      <span className={css.refundReasonBody}>
                        <strong>{reasonsCopy[cat].label}</strong>
                        <small>{reasonsCopy[cat].hint}</small>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              {error && <p className={css.voucherError} role="alert">{error}</p>}
              <div className={css.refundFlowFooter}>
                <button className={workspace.secondary} type="button" onClick={closeFlow}>
                  {copy.cancel}
                </button>
                <button className={workspace.primary} type="button" onClick={advanceToSolutions}>
                  {copy.nextStep}
                </button>
              </div>
            </>
          )}

          {step === 2 && reason && (
            <>
              <div className={css.retentionCard}>
                <h3 className={css.retentionCardTitle}>{copy.solutionHeading}</h3>
                <p className={css.retentionCardText}>
                  {reasonsCopy[reason].solution}
                </p>
                <div className={css.retentionActions}>
                  {isPriceOrPlanReason && eligibility.hasActiveAutoRenew && (
                    <button
                      className={workspace.primary}
                      disabled={cancelBusy}
                      type="button"
                      onClick={() => void chooseCancelAutoRenew()}
                    >
                      {cancelBusy ? copy.working : copy.cancelAutoRenewInstead}
                    </button>
                  )}
                  <Link
                    className={isPriceOrPlanReason && eligibility.hasActiveAutoRenew ? workspace.secondary : workspace.primary}
                    href={`/${locale}/studio/settings?tab=support`}
                    onClick={chooseSupportTicket}
                  >
                    <Icon name="chat" size={14} />
                    <span>{copy.openSupportInstead}</span>
                  </Link>
                  <button className={workspace.secondary} type="button" onClick={chooseKeepPlan}>
                    {copy.keepPlanButton}
                  </button>
                </div>
              </div>

              <div className={css.eligibilityCard} data-eligible={isStandard || undefined}>
                <div className={css.eligibilityHeader}>
                  <strong>
                    {isStandard ? copy.eligibleBadge : copy.exceptionBadge}
                  </strong>
                </div>
                <dl className={css.eligibilityStats}>
                  <div>
                    <dt>{copy.daysLabel}</dt>
                    <dd>{copy.daysValue.replace("{days}", String(snap.daysSincePurchase)).replace("{window}", String(snap.standardWindowDays))}</dd>
                  </div>
                  <div>
                    <dt>{copy.creditsUsageLabel}</dt>
                    <dd>{snap.creditsUsed} / {snap.creditsTotal}</dd>
                  </div>
                </dl>
                <p className={css.eligibilityNote}>
                  {isStandard ? copy.eligibleDescription : copy.exceptionDescription}
                </p>
                <ul className={css.impactList}>
                  <li>{copy.impactPlan}</li>
                  <li>{copy.impactCredits}</li>
                  <li>{copy.impactPaymentMethod}</li>
                </ul>
              </div>

              {error && <p className={css.voucherError} role="alert">{error}</p>}

              <div className={css.refundFlowFooter}>
                <button className={workspace.secondary} type="button" onClick={() => setStep(1)}>
                  {copy.back}
                </button>
                <button
                  className={css.subtleContinueLink}
                  type="button"
                  onClick={() => {
                    setError("");
                    setStep(3);
                  }}
                >
                  {copy.continueToRefundForm} →
                </button>
              </div>
            </>
          )}

          {step === 3 && reason && (
            <form className={css.refundConfirmForm} onSubmit={(e) => void submitRequest(e)}>
              <p className={css.refundFlowLead}>
                <strong>{reasonsCopy[reason].label}</strong> — {copy.step3Lead}
              </p>

              <label className={css.refundTextareaLabel}>
                <FieldCaption required>{copy.detailsLabel}</FieldCaption>
                <textarea
                  className={css.refundTextarea}
                  disabled={busy}
                  maxLength={1000}
                  minLength={20}
                  placeholder={copy.detailsPlaceholder}
                  required
                  rows={4}
                  value={details}
                  onChange={(e) => {
                    setDetails(e.target.value);
                    if (error) setError("");
                  }}
                />
                <span className={css.refundCharHint}>{details.trim().length} / 1000</span>
              </label>

              <label className={css.refundCheckboxRow}>
                <input
                  checked={acknowledged}
                  disabled={busy}
                  type="checkbox"
                  onChange={(e) => {
                    setAcknowledged(e.target.checked);
                    if (error) setError("");
                  }}
                />
                <span>{copy.acknowledgeImpact}</span>
              </label>

              {error && <p className={css.voucherError} role="alert">{error}</p>}

              <div className={css.refundFlowFooter}>
                <button
                  className={workspace.secondary}
                  disabled={busy}
                  type="button"
                  onClick={() => setStep(2)}
                >
                  {copy.back}
                </button>
                <button
                  className={workspace.danger}
                  disabled={busy || !acknowledged || details.trim().length < 20}
                  type="submit"
                >
                  {busy ? copy.working : copy.submitRequest}
                </button>
              </div>
            </form>
          )}
        </div>
      </StudioActionDialog>
    </>
  );
}
