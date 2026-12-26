"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import workspace from "@/app/workspace.module.css";

type ReconciliationJobItem = {
  id: string;
  modelCode: string;
  providerMode: string;
  providerRequestId: string | null;
  errorCode: string | null;
};

type ReconciliationCopy = {
  releaseJob: string;
  recoverJob: string;
  reconciliationNotePlaceholder: string;
  requestFailed: string;
  reconciliationResolved: string;
};

export function ReconciliationJobActions({
  job,
  copy,
}: {
  job: ReconciliationJobItem;
  copy: ReconciliationCopy;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"release" | "recover" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function submit(action: "release" | "recover") {
    const trimmed = note.trim();
    if (trimmed.length < 8) {
      setFeedback(copy.reconciliationNotePlaceholder);
      return;
    }
    setBusy(action);
    setFeedback(null);
    try {
      const response = await fetch(`/api/v1/admin/generation-jobs/${job.id}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, note: trimmed }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        setFeedback(body?.error?.code ? `${copy.requestFailed} (${body.error.code})` : copy.requestFailed);
        return;
      }
      setFeedback(copy.reconciliationResolved);
      setNote("");
      router.refresh();
    } catch {
      setFeedback(copy.requestFailed);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ display: "grid", gap: "0.5rem", marginTop: "0.5rem" }}>
      <input
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder={copy.reconciliationNotePlaceholder}
        aria-label={copy.reconciliationNotePlaceholder}
        className={workspace.input}
        disabled={busy !== null}
      />
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button
          type="button"
          className={workspace.secondary}
          disabled={busy !== null}
          onClick={() => void submit("release")}
        >
          {copy.releaseJob}
        </button>
        {job.providerRequestId ? (
          <button
            type="button"
            className={workspace.primary}
            disabled={busy !== null}
            onClick={() => void submit("recover")}
          >
            {copy.recoverJob}
          </button>
        ) : null}
      </div>
      {feedback ? <p role="status" style={{ fontSize: "0.8rem", margin: 0 }}>{feedback}</p> : null}
    </div>
  );
}
