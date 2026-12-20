"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import dialogs from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import styles from "./password-change.module.css";

type PasswordChangeCopy = typeof messages.passwordChange;

export function PasswordChangeForm({ copy, locale }: { copy: PasswordChangeCopy; locale: Locale }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const currentPassword = String(fields.get("currentPassword") ?? "");
    const newPassword = String(fields.get("newPassword") ?? "");
    const confirmation = String(fields.get("confirmation") ?? "");
    setError("");

    if (newPassword !== confirmation) {
      setError(copy.confirmationMismatch);
      return;
    }
    if (newPassword === currentPassword) {
      setError(copy.samePassword);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/v1/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!response.ok) {
        setError(copy.failed);
        return;
      }
      router.replace(`/${locale}/studio`);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-busy={busy} className={styles.form} onSubmit={submit}>
      <div className={styles.field}>
        <label htmlFor="current-password"><FieldCaption required>{copy.currentPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="current-password"
          autoFocus
          hideLabel={copy.hidePassword}
          id="current-password"
          maxLength={128}
          name="currentPassword"
          placeholder={copy.currentPasswordPlaceholder}
          required
          showLabel={copy.showPassword}
        />
      </div>
      <div className={styles.field}>
        <label htmlFor="new-password"><FieldCaption required>{copy.newPassword}</FieldCaption></label>
        <PasswordInput
          aria-describedby="password-change-hint"
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          id="new-password"
          maxLength={128}
          minLength={12}
          name="newPassword"
          placeholder={copy.newPasswordPlaceholder}
          required
          showLabel={copy.showPassword}
        />
        <span className={styles.hint} id="password-change-hint">{copy.passwordHint}</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="confirm-password"><FieldCaption required>{copy.confirmPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          id="confirm-password"
          maxLength={128}
          minLength={12}
          name="confirmation"
          placeholder={copy.confirmPasswordPlaceholder}
          required
          showLabel={copy.showPassword}
        />
      </div>
      {error && <p className={dialogs.error} role="alert">{error}</p>}
      <button className={styles.submit} disabled={busy} type="submit">
        {busy ? copy.working : copy.submit}
      </button>
    </form>
  );
}
