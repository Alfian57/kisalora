"use client";

import { useId, type ReactNode, type Ref } from "react";
import styles from "@/app/dialog.module.css";

export function WorkspaceDialog({ ref, title, description, busy = false, required = false, wide = false,
  className, children, onClose, headerAction }: {
  ref: Ref<HTMLDialogElement>;
  title: string;
  description?: ReactNode;
  busy?: boolean;
  required?: boolean;
  wide?: boolean;
  className?: string;
  children: ReactNode;
  onClose?: () => void;
  headerAction?: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <dialog aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} aria-busy={busy}
      className={[styles.surface, styles.modal, wide && styles.wide, className].filter(Boolean).join(" ")}
      data-required={required || undefined} ref={ref} onClose={onClose}
      onCancel={(event) => { if (busy || required) event.preventDefault(); }}>
      <header className={styles.heading}>
        <div className={styles.headingRow}>
          <h2 className={styles.title} id={titleId}>{title}</h2>
          {headerAction}
        </div>
        {description && <div className={styles.description} id={descriptionId}>{description}</div>}
      </header>
      {children}
    </dialog>
  );
}
