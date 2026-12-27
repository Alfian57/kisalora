"use client";

import { useState } from "react";
import { z } from "zod";
import { portableOmission } from "@/modules/export/portable-coverage";
import { useRouter } from "next/navigation";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

const previewShape = z.object({ data: z.object({ omissions: z.array(portableOmission), legacy: z.boolean(), archiveKey: z.string() }) });
type Preview = z.infer<typeof previewShape>["data"];

type ImportCopy = typeof messages.portableImport;

export function ImportPortableCard({
  copy,
  locale,
}: {
  copy: ImportCopy;
  locale: string;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [nameOverride, setNameOverride] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || (preview && !acknowledged)) return;
    if (!file) {
      setError(copy.fileLabel);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      if (nameOverride.trim()) form.append("name", nameOverride.trim());
      if (!preview) {
        form.append("preview", "true");
        const inspected = await fetch("/api/v1/universes/import-portable?preview=true", { method: "POST", body: form });
        if (!inspected.ok) {
          setError(copy.errorGeneric);
          return;
        }
        const { data } = previewShape.parse(await inspected.json());
        form.delete("preview");
        if (data.legacy || data.omissions.length) {
          setPreview(data);
          return;
        }
      } else {
        form.append("acknowledgedArchiveKey", preview.archiveKey);
      }
      const response = await fetch("/api/v1/universes/import-portable", {
        method: "POST",
        body: form,
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        setError(body?.error?.code ? `${copy.errorGeneric} (${body.error.code})` : copy.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: { universe?: { id: string } } };
      const importedId = body.data?.universe?.id;
      if (importedId) {
        router.push(`/${locale}/studio/universes/${importedId}`);
        router.refresh();
      }
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} style={{ marginTop: "1.25rem", display: "grid", gap: "0.75rem" }}>
      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.title}</h2>
      <p style={{ margin: 0, opacity: 0.82, fontSize: "0.88rem" }}>{copy.description}</p>
      <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.75rem" }}>
        <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.86rem" }}>
          <span>{copy.fileLabel}</span>
          <input
            type="file"
            accept=".zip,application/zip"
            className={styles.input}
            disabled={busy}
            onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); setAcknowledged(false); }}
          />
        </label>
        <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.86rem" }}>
          <span>{copy.nameOverrideLabel}</span>
          <input
            type="text"
            className={styles.input}
            value={nameOverride}
            onChange={(event) => setNameOverride(event.target.value)}
            placeholder={copy.nameOverridePlaceholder}
          />
        </label>
        {preview && <div>
          {preview.legacy && <p>{copy.legacyWarning}</p>}
          {preview.omissions.length > 0 && <>
            <p>{copy.partialWarning}</p>
            <ul>{preview.omissions.map((item) => <li key={item.assetId}>{item.title} {item.references.join(", ")}</li>)}</ul>
          </>}
          <label><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /> {copy.acknowledgePartial}</label>
        </div>}
        {error ? <p role="alert" style={{ margin: 0, color: "#e06c75", fontSize: "0.85rem" }}>{error}</p> : null}
        <div>
          <button type="submit" className={styles.secondary} disabled={busy || !file || Boolean(preview && !acknowledged)}>
            {busy ? copy.importing : copy.submitButton}
          </button>
        </div>
      </form>
    </section>
  );
}
