"use client";

import { useCallback, useId, useRef, type ReactNode, type Ref } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import styles from "@/app/dialog.module.css";

export type DialogSize = "default" | "wide" | "xl";

export function WorkspaceDialog({
  ref,
  title,
  description,
  busy = false,
  required = false,
  wide = false,
  size,
  className,
  children,
  onClose,
  headerAction,
}: {
  ref: Ref<HTMLDialogElement>;
  title: string;
  description?: ReactNode;
  busy?: boolean;
  required?: boolean;
  wide?: boolean;
  size?: DialogSize;
  className?: string;
  children: ReactNode;
  onClose?: () => void;
  headerAction?: ReactNode;
}) {
  const t = useTranslations("dialogs");
  const titleId = useId();
  const descriptionId = useId();
  const internalRef = useRef<HTMLDialogElement | null>(null);

  const assignRef = useCallback(
    (node: HTMLDialogElement | null) => {
      internalRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  const resolvedSize: DialogSize = size ?? (wide ? "wide" : "default");
  const sizeClass = resolvedSize === "xl" ? styles.xl : resolvedSize === "wide" ? styles.wide : undefined;

  const action = headerAction !== undefined
    ? headerAction
    : !required
      ? (
          <Tooltip content={t("close")} side="bottom">
            <button
              type="button"
              className={styles.closeBtn}
              disabled={busy}
              aria-label={t("close")}
              onClick={() => internalRef.current?.close()}
            >
              <Icon name="close" size={16} />
            </button>
          </Tooltip>
        )
      : null;

  return (
    <dialog
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={busy}
      className={[styles.surface, styles.modal, sizeClass, className].filter(Boolean).join(" ")}
      data-required={required || undefined}
      ref={assignRef}
      onClose={onClose}
      onCancel={(event) => {
        if (busy || required) event.preventDefault();
      }}
    >
      <header className={styles.heading}>
        <div className={styles.headingRow}>
          <h2 className={styles.title} id={titleId}>{title}</h2>
          {action}
        </div>
        {description && <div className={styles.description} id={descriptionId}>{description}</div>}
      </header>
      {children}
    </dialog>
  );
}
