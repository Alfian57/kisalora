"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { notifyError } from "@/lib/ui/toast";
import { jobView, terminalStatuses } from "@/modules/generation/contracts";

const jobResponse = z.object({ data: jobView });
type Job = z.infer<typeof jobView>;

export function JobList({ initial, copy, locale }: {
  initial: Job[];
  copy: typeof messages.generation;
  locale: string;
}) {
  return initial.length === 0 ? <p>{copy.empty}</p> : (
    <div className={styles.stack}>
      {initial.map((job) => <JobCard key={job.id} initial={job} copy={copy} locale={locale} />)}
    </div>
  );
}

function JobCard({ initial, copy, locale }: { initial: Job; copy: typeof messages.generation; locale: string }) {
  const [job, setJob] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = !terminalStatuses.has(job.status);
  const endpoint = `/api/v1/generation/jobs/${job.id}`;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    let delay = 2000;

    async function poll() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not refresh job.");
        const result = jobResponse.parse(await response.json());
        if (controller.signal.aborted) return;
        setJob(result.data);
        setError("");
        delay = 2000;
        if (terminalStatuses.has(result.data.status)) return;
      } catch {
        if (controller.signal.aborted) return;
        setError(copy.refreshFailed);
        delay = Math.min(delay * 2, 10_000);
      }
      timeout = setTimeout(poll, delay + Math.random() * 300);
    }
    timeout = setTimeout(poll, delay);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [active, copy.refreshFailed, endpoint]);

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}/cancel`, { method: "POST" });
      if (!response.ok) throw new Error();
      setJob(jobResponse.parse(await response.json()).data);
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={styles.panel}>
      <h2 className={styles.cardTitle}>{job.modelCode === "image-reference" ? copy.referenceModel
        : job.modelCode.startsWith("video-") ? copy.video
          : job.modelCode.startsWith("voice-") ? copy.voice : copy.draft}</h2>
      <p className={styles.cardText} role="status">
        {job.provider === "mock" ? copy.mock : copy.providerFal} · {job.cancelRequestedAt && active ? copy.cancelRequested : copy.status[job.status]}
      </p>
      {job.creditsReserved > 0 && <p>{copy.reserved} {job.creditsReserved}</p>}
      {job.status === "FAILED" && <p className={styles.error}>{copy.released}</p>}
      {job.status === "RECONCILIATION" && <p className={styles.error}>{copy.review}</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {active && !job.cancelRequestedAt && (
        <button className={styles.secondary} disabled={busy} onClick={cancel} type="button">{copy.cancel}</button>
      )}
      {job.assetId && (
        <a className={styles.secondary} href={`/${locale}/studio/universes/${job.universeId}/assets`}>{copy.openAssets}</a>
      )}
    </article>
  );
}
