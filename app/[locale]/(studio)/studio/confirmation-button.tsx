"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import dialogs from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { StudioDialog } from "./studio-dialog";

export function ConfirmationButton({ label, message, subject, className, onConfirm, cancelLabel, disabled, destructive, icon, dialogTitle, compactActions }: {
  label: string;
  message: string;
  subject?: string;
  className: string;
  onConfirm: () => Promise<string | void>;
  cancelLabel?: string;
  disabled?: boolean;
  destructive?: boolean;
  icon?: ReactNode;
  dialogTitle?: string;
  compactActions?: boolean;
}) {
  const t = useTranslations("dialogs");
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open() {
    setError("");
    dialog.current?.showModal();
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await onConfirm();
      if (result) setError(result);
      else dialog.current?.close();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button aria-haspopup="dialog" className={className} disabled={disabled} onClick={open} type="button">
        {icon}{label}
      </button>
      <StudioDialog busy={busy} ref={dialog} title={dialogTitle ?? label}
        description={<>{message}{subject && <strong className={dialogs.subject}>{subject}</strong>}</>}>
        {error && <p className={dialogs.error} role="alert">{error}</p>}
        <div className={`${dialogs.actions}${compactActions ? ` ${dialogs.compactActions}` : ""}`}>
          <button autoFocus className={workspace.secondary} disabled={busy} onClick={() => dialog.current?.close()} type="button">
            {cancelLabel ?? t("cancel")}
          </button>
          <button className={`${workspace.primary}${destructive ? ` ${dialogs.destructive}` : ""}`} disabled={busy} onClick={confirm} type="button">
            {busy ? t("working") : label}
          </button>
        </div>
      </StudioDialog>
    </>
  );
}
