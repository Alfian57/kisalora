"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import type messages from "@/messages/en.json";
import type { AdminOverviewData } from "./admin-types";
import { adminRequest } from "./admin-api";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;
type Review = AdminOverviewData["billing"]["openReviews"][number];

export function BillingReviews({ reviews, copy }: { reviews: Review[]; copy: Copy }) {
  return <section className={`${workspace.section} ${styles.section}`}>
    <h2 className={workspace.cardTitle}>{copy.billingTitle}</h2>
    {!reviews.length && <p className={workspace.cardText}>{copy.noReviews}</p>}
    <div className={styles.reviewList}>{reviews.map((review) => <ReviewCard copy={copy} key={review.id} review={review} />)}</div>
  </section>;
}

function ReviewCard({ copy, review }: { copy: Copy; review: Review }) {
  const router = useRouter();
  const [resolution, setResolution] = useState<"reconciled" | "credited" | "declined">("reconciled");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const note = String(fields.get("note") ?? "").trim();
    const credits = Number(fields.get("credits"));
    const confirmed = fields.get("confirmCredit") === "on";
    if (note.length < 8 || resolution === "credited" && (!Number.isInteger(credits) || credits < 1 || !confirmed)) {
      setStatus(copy.validationFailed);
      return;
    }
    const confirmation = resolution === "credited"
      ? copy.confirmReviewCredit.replace("{email}", review.email).replace("{credits}", String(credits))
      : copy.confirmResolve.replace("{email}", review.email);
    if (!window.confirm(confirmation)) return;
    const id = requestId ?? crypto.randomUUID();
    if (resolution === "credited") setRequestId(id);
    setBusy(true);
    setStatus("");
    try {
      const payload = resolution === "credited"
        ? { resolution, note, credits, requestId: id, confirm: true as const }
        : { resolution, note };
      await adminRequest(`/api/v1/admin/billing-reviews/${review.id}`, { method: "PATCH", body: JSON.stringify(payload) },
        z.object({ id: z.uuid(), resolution: z.string() }));
      setStatus(copy.reviewSaved);
      setRequestId(null);
      router.refresh();
    } catch {
      setStatus(copy.reviewConflict);
    } finally {
      setBusy(false);
    }
  }

  return <article className={`${workspace.panel} ${styles.reviewCard}`}>
    <h3>{review.email}</h3>
    <p className={workspace.cardText}>{review.intentId
      ? `${review.kind ?? copy.notAvailable} · ${review.code ?? copy.notAvailable} · ${review.priceCents === null
        ? copy.notAvailable : `${(review.priceCents / 100).toFixed(2)} ${review.currency ?? "USD"}`} · ${copy.intent}: ${review.intentId}`
      : `${copy.providerPayment}: ${review.providerPaymentId}`} · {review.providerMode}</p>
    <form className={styles.reviewForm} onSubmit={submit}>
      <label><FieldCaption required>{copy.resolution}</FieldCaption>
        <select onChange={(event) => {
          const value = event.target.value;
          setResolution(value === "credited" ? "credited" : value === "declined" ? "declined" : "reconciled");
          setRequestId(null);
        }} value={resolution}>
          <option value="reconciled">{copy.reconciled}</option>
          <option value="credited">{copy.credited}</option>
          <option value="declined">{copy.declined}</option>
        </select>
      </label>
      <label><FieldCaption required>{copy.reviewNote}</FieldCaption>
        <textarea maxLength={500} minLength={8} name="note" onChange={() => setRequestId(null)}
          placeholder={copy.reviewNotePlaceholder} required rows={2} /></label>
      {resolution === "credited" && <>
        <label><FieldCaption required>{copy.adjustmentAmount}</FieldCaption>
          <input max={100000} min={1} name="credits" onChange={() => setRequestId(null)} required type="number" /></label>
        <label className={styles.checkbox}><input name="confirmCredit" required type="checkbox" />{copy.adjustmentConfirm}</label>
      </>}
      <button className={workspace.secondary} disabled={busy} type="submit">{busy ? copy.working : copy.resolve}</button>
      {status && <p aria-live="polite" className={styles.status} role="status">{status}</p>}
    </form>
  </article>;
}
