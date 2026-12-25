"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import { FieldCaption } from "@/app/form-fields";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import type { listOpenBillingReviews } from "@/modules/admin/overview";
import { AdminEmpty, AdminHeading, AdminNumberInput, AdminStatus } from "./admin-ui";
import { adminRequest } from "./admin-api";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;
type Review = Awaited<ReturnType<typeof listOpenBillingReviews>>[number];

export function BillingReviews({ reviews, copy, locale }: { reviews: Review[]; copy: Copy; locale: Locale }) {
  return <div className={styles.pageStack}>
    <AdminHeading icon="wallet" title={copy.billingTitle} description={copy.billingDescription} />
    {reviews.length ? <div className={styles.reviewList}>
      {reviews.map((review) => <ReviewCard copy={copy} locale={locale} key={review.id} review={review} />)}
    </div> : <AdminEmpty icon="wallet" title={copy.noReviews} description={copy.noReviewsDescription} />}
  </div>;
}

type Resolution = "reconciled" | "credited" | "declined";
type Decision = { resolution: Resolution; note: string; credits: number };

function ReviewCard({ copy, review, locale }: { copy: Copy; review: Review; locale: Locale }) {
  const router = useRouter();
  const paymentDetailsId = useId();
  const [resolution, setResolution] = useState<Resolution>("reconciled");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [status, setStatus] = useState("");
  const requests = useRef(new Map<string, string>());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (decision) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const note = String(fields.get("note") ?? "").trim();
    const credits = Number(fields.get("credits"));
    const confirmed = fields.get("confirmCredit") === "on";
    if (note.length < 8 || resolution === "credited" && (!Number.isInteger(credits) || credits < 1 || !confirmed)) {
      setStatus(copy.validationFailed);
      return;
    }
    setStatus("");
    setDecision({ resolution, note, credits });
  }

  async function resolve({ resolution, note, credits }: Decision) {
    const key = JSON.stringify([resolution, note, credits]);
    const requestId = requests.current.get(key) ?? crypto.randomUUID();
    if (resolution === "credited") requests.current.set(key, requestId);
    try {
      const payload = resolution === "credited"
        ? { resolution, note, credits, requestId, confirm: true as const }
        : { resolution, note };
      await adminRequest(`/api/v1/admin/billing-reviews/${review.id}`, { method: "PATCH", body: JSON.stringify(payload) },
        z.object({ id: z.uuid(), resolution: z.string() }));
      notifySuccess(copy.reviewSaved);
      requests.current.delete(key);
      router.refresh();
    } catch {
      return copy.reviewConflict;
    }
  }

  const date = new Date(review.createdAt);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const price = (review.priceCents === null ? copy.notAvailable :
    new Intl.NumberFormat(locale, { style: "currency", currency: review.currency ?? "USD", currencyDisplay: "code" })
      .format(review.priceCents / 100));
  const purchaseType = review.kind === "subscription" ? copy.purchaseSubscription
    : review.kind === "topup" ? copy.purchaseTopUp : review.kind;

  return <article className={`${workspace.panel} ${styles.reviewCard}`}>
    <header className={styles.itemHeader}>
      <div className={styles.identification}>
        <span className={styles.itemIcon}><Icon name="wallet" size={18} /></span>
        <div><h2 className={workspace.cardTitle}>{review.email}</h2>
          <p className={styles.muted}><time dateTime={date.toISOString()}>{dateTime.format(date)} UTC</time></p>
        </div>
      </div>
      <AdminStatus tone="warning">{copy.billingOpen}</AdminStatus>
    </header>
    <section className={styles.sectionStack} aria-labelledby={paymentDetailsId}>
      <h3 className={styles.panelTitle} id={paymentDetailsId}>{copy.reviewPaymentDetails}</h3>
      <dl className={styles.reviewDetails}>
        <div><dt>{copy.paymentModeLabel}</dt><dd>{review.providerMode}</dd></div>
        <div><dt>{copy.paymentAmount}</dt><dd>{price}</dd></div>
        {purchaseType && <div><dt>{copy.purchaseType}</dt><dd>{purchaseType}</dd></div>}
        {review.code && <div><dt>{copy.purchaseProduct}</dt><dd>{review.code}</dd></div>}
      </dl>
      <dl className={styles.reviewReferences}>
        <div className={styles.reviewReference}>
          <dt>{copy.providerPayment}</dt>
          <dd><code className={styles.paymentId}>{review.providerPaymentId}</code></dd>
        </div>
        {review.intentId && <div className={styles.reviewReference}>
          <dt>{copy.intent}</dt>
          <dd><code className={styles.paymentId}>{review.intentId}</code></dd>
        </div>}
      </dl>
    </section>
    <form className={styles.reviewForm} onSubmit={submit}>
      <div className={styles.decisionFields}>
        <label><FieldCaption required>{copy.resolution}</FieldCaption>
          <select onChange={(event) => {
            const value = event.target.value;
            setResolution(value === "credited" ? "credited" : value === "declined" ? "declined" : "reconciled");
          }} value={resolution}>
            <option value="reconciled">{copy.reconciled}</option>
            <option value="credited">{copy.credited}</option>
            <option value="declined">{copy.declined}</option>
          </select>
        </label>
        {resolution === "credited" && <label><FieldCaption required>{copy.adjustmentAmount}</FieldCaption>
          <AdminNumberInput max={100000} min={1} name="credits" required unit={copy.creditUnit} />
        </label>}
      </div>
      <label><FieldCaption required>{copy.reviewNote}</FieldCaption>
        <textarea maxLength={500} minLength={8} name="note"
          placeholder={copy.reviewNotePlaceholder} required rows={2} /></label>
      {resolution === "credited" && <label className={styles.checkbox}>
        <input name="confirmCredit" required type="checkbox" />{copy.adjustmentConfirm}
      </label>}
      {status && <p className={styles.error} role="alert">{status}</p>}
      <div className={styles.formActions}>
        <button aria-haspopup="dialog" className={workspace.primary} type="submit">{copy.resolve}</button>
      </div>
    </form>
    {decision && <ConfirmationDialog label={copy.resolve} title={copy[decision.resolution]}
      message={(decision.resolution === "credited" ? copy.confirmReviewCredit : copy.confirmResolve)
        .replace("{email}", review.email).replace("{credits}", new Intl.NumberFormat(locale).format(decision.credits))}
      onConfirm={() => resolve(decision)} onClose={() => setDecision(null)} />}
  </article>;
}
