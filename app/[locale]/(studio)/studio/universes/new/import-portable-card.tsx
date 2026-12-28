"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import workspaceStyles from "@/app/workspace.module.css";
import { portableOmission } from "@/modules/export/portable-coverage";
import type messages from "@/messages/en.json";
import styles from "./import-portable.module.css";

const previewShape = z.object({ data: z.object({ omissions: z.array(portableOmission), legacy: z.boolean(), archiveKey: z.string() }) });
type Preview = z.infer<typeof previewShape>["data"];
type ImportCopy = typeof messages.portableImport;

export function ImportPortableCard({
  copy,
  locale,
  presentation = "inline",
  triggerClassName,
}: {
  copy: ImportCopy;
  locale: string;
  presentation?: "inline" | "dialog";
  triggerClassName?: string;
}) {
  const router = useRouter();
  const dialogCopy = useTranslations("dialogs");
  const dialog = useRef<HTMLDialogElement>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [nameOverride, setNameOverride] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inDialog = presentation === "dialog";

  useEffect(() => {
    if (!inDialog) return;
    const element = dialog.current;
    if (dialogOpen && element && !element.open) element.showModal();
    else if (!dialogOpen && element?.open) element.close();
  }, [dialogOpen, inDialog]);

  function closeDialog() {
    setDialogOpen(false);
    setFile(null);
    setNameOverride("");
    setPreview(null);
    setAcknowledged(false);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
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
      const response = await fetch("/api/v1/universes/import-portable", { method: "POST", body: form });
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

  const form = (
    <form
      className={inDialog ? styles.form : undefined}
      onSubmit={handleSubmit}
      style={inDialog ? undefined : { display: "grid", gap: "0.75rem" }}
    >
      <label className={inDialog ? styles.field : undefined} style={inDialog ? undefined : { display: "grid", gap: "0.3rem", fontSize: "0.86rem" }}>
        {inDialog ? <FieldCaption required>{copy.fileLabel}</FieldCaption> : <span>{copy.fileLabel}</span>}
        <input
          type="file"
          accept=".zip,application/zip"
          className={inDialog ? styles.input : undefined}
          disabled={busy}
          required={inDialog}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setPreview(null);
            setAcknowledged(false);
            setError(null);
          }}
        />
        {inDialog && file && <span className={styles.selectedFile}>{file.name}</span>}
      </label>
      <label className={inDialog ? styles.field : undefined} style={inDialog ? undefined : { display: "grid", gap: "0.3rem", fontSize: "0.86rem" }}>
        <FieldCaption>{copy.nameOverrideLabel}</FieldCaption>
        <input
          type="text"
          className={inDialog ? styles.input : undefined}
          value={nameOverride}
          onChange={(event) => setNameOverride(event.target.value)}
          placeholder={copy.nameOverridePlaceholder}
          disabled={busy}
        />
      </label>
      {preview && (
        <div className={inDialog ? styles.preview : undefined} aria-live="polite">
          {preview.legacy && <p className={inDialog ? styles.warning : undefined}>{copy.legacyWarning}</p>}
          {preview.omissions.length > 0 && <>
            <p className={inDialog ? styles.warning : undefined}>{copy.partialWarning}</p>
            <ul className={inDialog ? styles.omissions : undefined}>
              {preview.omissions.map((item) => <li key={item.assetId}>{item.title} {item.references.join(", ")}</li>)}
            </ul>
          </>}
          <label className={inDialog ? styles.acknowledgment : undefined}>
            <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} disabled={busy} />
            <span>{copy.acknowledgePartial}</span>
          </label>
        </div>
      )}
      {error && <p className={inDialog ? dialogStyles.error : undefined} role="alert" style={inDialog ? undefined : { margin: 0, color: "#e06c75", fontSize: "0.85rem" }}>{error}</p>}
      {inDialog ? (
        <div className={dialogStyles.actions}>
          <button type="button" className={workspaceStyles.secondary} onClick={() => dialog.current?.close()} disabled={busy}>
            {dialogCopy("cancel")}
          </button>
          <button type="submit" className={workspaceStyles.primary} disabled={busy || !file || Boolean(preview && !acknowledged)}>
            {busy ? copy.importing : copy.submitButton}
          </button>
        </div>
      ) : (
        <div>
          <button type="submit" className={workspaceStyles.secondary} disabled={busy || !file || Boolean(preview && !acknowledged)}>
            {busy ? copy.importing : copy.submitButton}
          </button>
        </div>
      )}
    </form>
  );

  if (inDialog) {
    return (
      <>
        <button
          type="button"
          aria-haspopup="dialog"
          className={[triggerClassName, styles.trigger].filter(Boolean).join(" ")}
          disabled={busy}
          onClick={() => setDialogOpen(true)}
        >
          <Icon name="plus" size={17} />{copy.openDialogButton}
        </button>
        <WorkspaceDialog
          ref={dialog}
          wide
          busy={busy}
          title={copy.title}
          description={copy.description}
          onClose={closeDialog}
        >
          {form}
        </WorkspaceDialog>
      </>
    );
  }

  return (
    <section className={workspaceStyles.panel} style={{ marginTop: "1.25rem", display: "grid", gap: "0.75rem" }}>
      <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{copy.title}</h2>
      <p style={{ margin: 0, opacity: 0.82, fontSize: "0.88rem" }}>{copy.description}</p>
      {form}
    </section>
  );
}
