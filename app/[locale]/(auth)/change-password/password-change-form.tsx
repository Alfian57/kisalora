"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { notifyError } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import styles from "./password-change.module.css";

type PasswordChangeCopy = typeof messages.passwordChange;

export function PasswordChangeForm({ copy, locale }: { copy: PasswordChangeCopy; locale: Locale }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
        notifyError(copy.failed);
        return;
      }
      router.replace(`/${locale}/studio`);
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <label className={styles.field}>
        <FieldCaption required>{copy.currentPassword}</FieldCaption>
        <PasswordInput
          autoComplete="current-password"
          autoFocus
          hideLabel={copy.hidePassword}
          maxLength={128}
          name="currentPassword"
          required
          showLabel={copy.showPassword}
        />
      </label>
      <label className={styles.field}>
        <FieldCaption required>{copy.newPassword}</FieldCaption>
        <PasswordInput
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          maxLength={128}
          minLength={12}
          name="newPassword"
          required
          showLabel={copy.showPassword}
        />
        <span className={styles.hint}>{copy.passwordHint}</span>
      </label>
      <label className={styles.field}>
        <FieldCaption required>{copy.confirmPassword}</FieldCaption>
        <PasswordInput
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          maxLength={128}
          minLength={12}
          name="confirmation"
          required
          showLabel={copy.showPassword}
        />
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {busy && <p aria-live="polite" className={styles.status} role="status">{copy.working}</p>}
      <button className={styles.submit} disabled={busy} type="submit">
        {busy ? copy.working : copy.submit}
      </button>
    </form>
  );
}
