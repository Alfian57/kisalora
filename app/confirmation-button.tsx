"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { WorkspaceDialog } from "@/app/workspace-dialog";

type ConfirmationProps = {
  title: string;
  label: string;
  message: string;
  subject?: string;
  details?: ReactNode;
  onConfirm: () => Promise<string | void>;
  onClose: () => void;
  cancelLabel?: string;
  destructive?: boolean;
};

export function ConfirmationDialog({ label, title, message, subject, details, onConfirm, onClose, cancelLabel, destructive }: ConfirmationProps) {
  const t = useTranslations("dialogs");
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await onConfirm();
      if (result) setError(result);
      else dialog.current?.close();
    } catch {
      setError(t("failed"));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <WorkspaceDialog busy={busy} ref={dialog} title={title} onClose={onClose}
    description={<>{message}{subject && <strong className={styles.subject}>{subject}</strong>}</>}>
    {details}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.actions}>
      <button autoFocus className={workspace.secondary} disabled={busy} onClick={() => dialog.current?.close()} type="button">
        {cancelLabel ?? t("cancel")}
      </button>
      <button className={`${workspace.primary}${destructive ? ` ${styles.destructive}` : ""}`}
        disabled={busy} onClick={confirm} type="button">
        {busy ? t("working") : label}
      </button>
    </div>
  </WorkspaceDialog>;
}

export function ConfirmationButton({ label, message, subject, className, onConfirm, cancelLabel, disabled,
  destructive, icon, dialogTitle }: Omit<ConfirmationProps, "title" | "onClose"> & {
  className: string;
  disabled?: boolean;
  icon?: ReactNode;
  dialogTitle?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button aria-haspopup="dialog" className={className} disabled={disabled} onClick={() => setOpen(true)}
      ref={trigger} type="button">{icon}{label}</button>
    {open && <ConfirmationDialog cancelLabel={cancelLabel} destructive={destructive} label={label}
      message={message} subject={subject} title={dialogTitle ?? label} onConfirm={onConfirm}
      onClose={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}
