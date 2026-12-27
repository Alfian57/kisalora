"use client";

import Link from "next/link";
import { useLocale } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { portableOmission } from "@/modules/export/portable-coverage";
import { ConfirmationDialog } from "@/app/confirmation-button";
import css from "../production.module.css";

type ExportQueueCopy = typeof messages.exportQueue;
const previewShape = z.object({ data: z.object({
  omissions: z.array(portableOmission),
  partialKey: z.string(),
  includedAssets: z.number(),
}) });
type Preview = z.infer<typeof previewShape>["data"];

export function QueueExportButton({ universeId, copy }: { universeId: string; copy: ExportQueueCopy }) {
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const endpoint = `/api/v1/universes/${universeId}/exports/jobs`;

  async function queuePortable(partialKey?: string) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": `portable-${universeId}-${crypto.randomUUID()}`,
      },
      body: JSON.stringify({ kind: "portable_pack", partialKey }),
    });
    if (!response.ok) return copy.errorGeneric;
    setQueued(true);
    setNotice(copy.queuedNotice);
  }

  async function preflight() {
    setBusy(true);
    setNotice(null);
    setQueued(false);
    try {
      const response = await fetch(`${endpoint}?preview=portable_pack`, { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        setNotice(body?.error?.code === "PORTABLE_METADATA_TOO_LARGE" ? copy.metadataTooLarge : copy.errorGeneric);
        return;
      }
      const { data } = previewShape.parse(await response.json());
      if (data.omissions.length) setPreview(data);
      else setNotice(await queuePortable() ?? copy.queuedNotice);
    } catch {
      setNotice(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className={css.btn} disabled={busy || Boolean(preview)} onClick={() => void preflight()}>
      {copy.queuePortableButton}
    </button>
    {notice ? <span role="status" style={{ fontSize: "0.8rem" }}>{notice}</span> : null}
    {queued && <Link href={`/${locale}/studio/jobs?view=exports`}>{copy.viewProgress}</Link>}
    {preview && <ConfirmationDialog
      label={copy.partialAction}
      title={copy.partialTitle}
      message={copy.partialDescription}
      details={<ul style={{ maxHeight: "40vh", overflowY: "auto" }}>
        {preview.omissions.map((item) => <li key={item.assetId}>
          {item.title} · {copy.omissionReasons[item.reason]}
          {item.references.length > 0 && <ul>{item.references.map((reference, index) => <li key={index}>{reference}</li>)}</ul>}
        </li>)}
      </ul>}
      onConfirm={() => queuePortable(preview.partialKey)}
      onClose={() => setPreview(null)}
    />}
  </>;
}
