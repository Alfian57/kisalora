"use client";

import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import css from "./creator-portfolio.module.css";

async function post(path: string, body: unknown) {
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

type FeedbackCopy = Record<
  "commentSent" | "reportSent" | "failed" | "leaveComment" | "comment" | "commentPlaceholder"
  | "working" | "sendComment" | "reportTitle" | "reason" | "spam" | "copyright" | "harassment" | "privacyReason"
  | "other" | "details" | "detailsPlaceholder" | "sendReport",
  string
>;

export function PortfolioFeedback({ slug, copy }: {
  slug: string;
  copy: FeedbackCopy;
}) {
  const [pending, setPending] = useState<"comments" | "reports" | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>, kind: "comments" | "reports") {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const body = kind === "comments" ? { body: values.get("body") } : {
      reason: values.get("reason"), details: values.get("details"),
    };
    setPending(kind);
    try {
      const response = await post(`/api/v1/creators/${slug}/${kind}`, body);
      if (!response.ok) throw new Error("request");
      form.reset();
      notifySuccess(kind === "comments" ? copy.commentSent : copy.reportSent);
    } catch {
      notifyError(copy.failed);
    } finally {
      setPending(null);
    }
  }

  return (
    <div className={css.feedbackGrid}>
      <form className={`${styles.panel} ${styles.form}`} onSubmit={(event) => submit(event, "comments")}>
        <h3 className={css.feedbackHeading}>
          <Icon name="mail" size={16} />{copy.leaveComment}
        </h3>
        <label>
          <FieldCaption required>{copy.comment}</FieldCaption>
          <textarea maxLength={1000} minLength={2} name="body" placeholder={copy.commentPlaceholder} required rows={3} />
        </label>
        <button className={styles.primary} disabled={pending !== null} type="submit">
          {pending === "comments" ? copy.working : copy.sendComment}
        </button>
      </form>

      <form className={`${styles.panel} ${styles.form}`} onSubmit={(event) => submit(event, "reports")}>
        <h3 className={css.feedbackHeading}>
          <Icon name="warning" size={16} />{copy.reportTitle}
        </h3>
        <label>
          <FieldCaption required>{copy.reason}</FieldCaption>
          <select name="reason" required>
            <option value="spam">{copy.spam}</option>
            <option value="copyright">{copy.copyright}</option>
            <option value="harassment">{copy.harassment}</option>
            <option value="privacy">{copy.privacyReason}</option>
            <option value="other">{copy.other}</option>
          </select>
        </label>
        <label>
          <FieldCaption>{copy.details}</FieldCaption>
          <textarea maxLength={1000} name="details" placeholder={copy.detailsPlaceholder} rows={3} />
        </label>
        <button className={styles.secondary} disabled={pending !== null} type="submit">
          {pending === "reports" ? copy.working : copy.sendReport}
        </button>
      </form>
    </div>
  );
}
