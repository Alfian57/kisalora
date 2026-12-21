"use client";

import { useEffect, useRef } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import dialogs from "@/app/dialog.module.css";
import styles from "./password-change.module.css";
import { PasswordChangeForm } from "./password-change-form";

type PasswordChangeCopy = typeof messages.passwordChange;

export function ForcedPasswordChangeDialog({ copy, locale }: { copy: PasswordChangeCopy; locale: Locale }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    element.querySelector<HTMLInputElement>("[autofocus]")?.focus();
  }, []);

  return (
    <dialog ref={dialog} aria-describedby="password-change-description" aria-labelledby="password-change-title"
      className={`${dialogs.surface} ${dialogs.modal} ${styles.dialog}`} onCancel={(event) => event.preventDefault()}
      style={{ backgroundColor: "#faf8f2", color: "#152820" }}>
      <header className={dialogs.heading}>
        <h1 className={dialogs.title} id="password-change-title">{copy.title}</h1>
        <p className={dialogs.description} id="password-change-description">{copy.description}</p>
      </header>
      <PasswordChangeForm copy={copy} locale={locale} />
    </dialog>
  );
}
