"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { notifyError } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";

type QueueItem = { id: string; slug: string; displayName: string; createdAt: string };
type CommentItem = QueueItem & { body: string };
type ReportItem = QueueItem & { reason: string; details: string };

export function PortfolioModeration({ comments, reports, copy }: {
  comments: CommentItem[]; reports: ReportItem[]; copy: Record<string, string>;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState("");

  async function decide(kind: "comment" | "report", id: string, status: string) {
    setPendingId(id);
    try {
      const response = await fetch("/api/v1/admin/portfolio", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id, status }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "moderation");
      router.refresh();
    } catch (error) {
      notifyError(error instanceof Error && error.message === "conflict" ? copy.conflict : copy.failed);
    } finally {
      setPendingId("");
    }
  }

  return <section className={styles.section}>
    <h2 className={styles.cardTitle}>{copy.title}</h2>
    {comments.length === 0 && reports.length === 0 && <p className={styles.cardText}>{copy.empty}</p>}
    {comments.map((item) => <article className={`${styles.panel} ${styles.section}`} key={item.id}>
      <h3>{copy.commentFor} {item.displayName}</h3>
      <p className={styles.cardText}>{item.body}</p>
      <div className={styles.actions}>
        <button className={styles.primary} disabled={pendingId === item.id} onClick={() => decide("comment", item.id, "approved")} type="button">{copy.approve}</button>
        <button className={styles.secondary} disabled={pendingId === item.id} onClick={() => decide("comment", item.id, "rejected")} type="button">{copy.reject}</button>
      </div>
    </article>)}
    {reports.map((item) => <article className={`${styles.panel} ${styles.section}`} key={item.id}>
      <h3>{copy.reportFor} {item.displayName}</h3>
      <p className={styles.cardText}>{item.reason}: {item.details}</p>
      <div className={styles.actions}>
        <button className={styles.primary} disabled={pendingId === item.id} onClick={() => decide("report", item.id, "reviewed")} type="button">{copy.reviewed}</button>
        <button className={styles.secondary} disabled={pendingId === item.id} onClick={() => decide("report", item.id, "dismissed")} type="button">{copy.dismiss}</button>
      </div>
    </article>)}
  </section>;
}
