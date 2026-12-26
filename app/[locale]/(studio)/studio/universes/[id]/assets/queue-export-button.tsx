"use client";

import { useState } from "react";
import type messages from "@/messages/en.json";
import css from "../production.module.css";

type ExportQueueCopy = typeof messages.exportQueue;

export function QueueExportButton({
  universeId,
  copy,
}: {
  universeId: string;
  copy: ExportQueueCopy;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function queuePortable() {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/universes/${universeId}/exports/jobs`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `portable-${universeId}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ kind: "portable_pack" }),
      });
      setNotice(response.ok ? copy.queuedNotice : copy.errorGeneric);
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={css.btn} disabled={busy} onClick={() => void queuePortable()}>
        {copy.queuePortableButton}
      </button>
      {notice ? <span role="status" style={{ fontSize: "0.8rem" }}>{notice}</span> : null}
    </>
  );
}
