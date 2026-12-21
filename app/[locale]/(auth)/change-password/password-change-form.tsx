"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { PasswordInput } from "@/app/password-input";
import dialogs from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import styles from "./password-change.module.css";

type PasswordChangeCopy = typeof messages.passwordChange;

export function PasswordChangeForm({ copy, locale }: { copy: PasswordChangeCopy; locale: Locale }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [visibility, setVisibility] = useState({ current: false, new: false, confirmation: false });

  function visibilityControl(field: keyof typeof visibility, label: string) {
    const shown = visibility[field];
    return <button key={field} aria-label={`${shown ? copy.hidePassword : copy.showPassword}: ${label}`} aria-pressed={shown}
      className={styles.visibilityToggle} data-visibility={field} onClick={() => setVisibility((state) => ({ ...state, [field]: !state[field] }))}
      title={`${shown ? copy.hidePassword : copy.showPassword}: ${label}`} type="button">
      <Icon name={shown ? "eyeOff" : "eye"} size={18} />
    </button>;
  }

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
      <div className={styles.field} data-field="current">
        <label htmlFor="current-password"><FieldCaption required>{copy.currentPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="current-password"
          autoFocus
          hideLabel={copy.hidePassword}
          id="current-password"
          maxLength={128}
          name="currentPassword"
          onVisibleChange={(shown) => setVisibility((state) => ({ ...state, current: shown }))}
          placeholder={copy.currentPasswordPlaceholder}
          required
          showToggle={false}
          showLabel={copy.showPassword}
          visible={visibility.current}
        />
      </div>
      <div className={styles.field} data-field="new">
        <label htmlFor="new-password"><FieldCaption required>{copy.newPassword}</FieldCaption></label>
        <PasswordInput
          aria-describedby="password-change-hint"
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          id="new-password"
          maxLength={128}
          minLength={12}
          name="newPassword"
          onVisibleChange={(shown) => setVisibility((state) => ({ ...state, new: shown }))}
          placeholder={copy.newPasswordPlaceholder}
          required
          showToggle={false}
          showLabel={copy.showPassword}
          visible={visibility.new}
        />
      </div>
      <div className={styles.field} data-field="confirmation">
        <label htmlFor="confirm-password"><FieldCaption required>{copy.confirmPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="new-password"
          hideLabel={copy.hidePassword}
          id="confirm-password"
          maxLength={128}
          minLength={12}
          name="confirmation"
          onVisibleChange={(shown) => setVisibility((state) => ({ ...state, confirmation: shown }))}
          placeholder={copy.confirmPasswordPlaceholder}
          required
          showToggle={false}
          showLabel={copy.showPassword}
          visible={visibility.confirmation}
        />
      </div>
      {visibilityControl("current", copy.currentPassword)}
      {visibilityControl("new", copy.newPassword)}
      {visibilityControl("confirmation", copy.confirmPassword)}
      <span className={styles.hint} id="password-change-hint">{copy.passwordHint}</span>
      {error && <p className={dialogs.error} role="alert">{error}</p>}
      <button className={styles.submit} disabled={busy} type="submit">
        {busy ? copy.working : copy.submit}
      </button>
    </form>
  );
}
