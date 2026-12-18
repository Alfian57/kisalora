"use client";

import { useState, type FormEvent } from "react";
import styles from "@/app/workspace.module.css";

async function post(path: string, body: unknown) {
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export function PortfolioFeedback({ slug, signedIn, signInHref, copy }: { slug: string; signedIn: boolean; signInHref: string; copy: Record<string, string> }) {
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>, kind: "comments" | "reports") {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const body = kind === "comments" ? { body: values.get("body") } : {
      reason: values.get("reason"), details: values.get("details"),
    };
    setPending(true);
    setStatus("");
    try {
      const response = await post(`/api/v1/creators/${slug}/${kind}`, body);
      if (!response.ok) throw new Error("request");
      form.reset();
      setStatus(kind === "comments" ? copy.commentSent : copy.reportSent);
    } catch {
      setStatus(copy.failed);
    } finally {
      setPending(false);
    }
  }

  if (!signedIn) return <p className={styles.cardText}><a href={signInHref}>{copy.signInToParticipate}</a></p>;
  return <div className={styles.grid}>
    <form className={`${styles.panel} ${styles.form}`} onSubmit={(event) => submit(event, "comments")}>
      <h3>{copy.leaveComment}</h3>
      <label>{copy.comment}<textarea maxLength={1000} minLength={2} name="body" required /></label>
      <button className={styles.primary} disabled={pending} type="submit">{pending ? copy.working : copy.sendComment}</button>
    </form>
    <form className={`${styles.panel} ${styles.form}`} onSubmit={(event) => submit(event, "reports")}>
      <h3>{copy.reportTitle}</h3>
      <label>{copy.reason}<select name="reason" required>
        <option value="spam">{copy.spam}</option><option value="copyright">{copy.copyright}</option>
        <option value="harassment">{copy.harassment}</option><option value="privacy">{copy.privacyReason}</option>
        <option value="other">{copy.other}</option>
      </select></label>
      <label>{copy.details}<textarea maxLength={1000} name="details" /></label>
      <button className={styles.secondary} disabled={pending} type="submit">{pending ? copy.working : copy.sendReport}</button>
    </form>
    {status && <p aria-live="polite" className={styles.cardText} role="status">{status}</p>}
  </div>;
}
