"use client";

import { useId, type ReactNode, type Ref } from "react";
import styles from "@/app/dialog.module.css";

export function StudioDialog({ ref, title, description, busy, children, onClose }: {
  ref: Ref<HTMLDialogElement>;
  title: string;
  description?: ReactNode;
  busy: boolean;
  children: ReactNode;
  onClose?: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <dialog aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
      className={`${styles.surface} ${styles.modal}`} ref={ref} onClose={onClose}
      onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <header className={styles.heading}>
        <h2 className={styles.title} id={titleId}>{title}</h2>
        {description && <div className={styles.description} id={descriptionId}>{description}</div>}
      </header>
      {children}
    </dialog>
  );
}
