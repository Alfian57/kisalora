"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { PasswordInput } from "@/app/password-input";
import dialogs from "@/app/dialog.module.css";
import type messages from "@/messages/en.json";
import styles from "./password-change.module.css";
import workspace from "@/app/workspace.module.css";

type PasswordChangeCopy = typeof messages.passwordChange;

export function PasswordChangeForm({ copy, busy, setBusy, onSuccess, cancel, keepBusyOnSuccess = false }: {
  copy: PasswordChangeCopy;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSuccess: () => void;
  cancel?: () => void;
  keepBusyOnSuccess?: boolean;
}) {
  const id = useId();
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [visibility, setVisibility] = useState({ current: false, new: false, confirmation: false });

  function visibilityControl(field: keyof typeof visibility, label: string) {
    const shown = visibility[field];
    const tip = `${shown ? copy.hidePassword : copy.showPassword}: ${label}`;
    return <Tooltip key={field} content={tip} side="top">
      <button aria-label={tip} aria-pressed={shown}
        className={styles.visibilityToggle} disabled={busy} data-visibility={field} onClick={() => setVisibility((state) => ({ ...state, [field]: !state[field] }))}
        type="button">
        <Icon name={shown ? "eyeOff" : "eye"} size={18} />
      </button>
    </Tooltip>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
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

    submitting.current = true;
    setBusy(true);
    let succeeded = false;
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
      succeeded = true;
      onSuccess();
    } catch {
      setError(copy.failed);
    } finally {
      if (!succeeded || !keepBusyOnSuccess) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <form aria-busy={busy} className={styles.form} onSubmit={submit}>
      <div className={styles.field} data-field="current">
        <label htmlFor={`${id}-current-password`}><FieldCaption required>{copy.currentPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="current-password"
          autoFocus
          disabled={busy}
          hideLabel={copy.hidePassword}
          id={`${id}-current-password`}
          maxLength={128}
          name="currentPassword"
          placeholder={copy.currentPasswordPlaceholder}
          required
          showToggle={false}
          showLabel={copy.showPassword}
          visible={visibility.current}
        />
      </div>
      <div className={styles.field} data-field="new">
        <label htmlFor={`${id}-new-password`}><FieldCaption required>{copy.newPassword}</FieldCaption></label>
        <PasswordInput
          aria-describedby={`${id}-password-change-hint`}
          autoComplete="new-password"
          disabled={busy}
          hideLabel={copy.hidePassword}
          id={`${id}-new-password`}
          maxLength={128}
          minLength={12}
          name="newPassword"
          placeholder={copy.newPasswordPlaceholder}
          required
          showToggle={false}
          showLabel={copy.showPassword}
          visible={visibility.new}
        />
      </div>
      <div className={styles.field} data-field="confirmation">
        <label htmlFor={`${id}-confirm-password`}><FieldCaption required>{copy.confirmPassword}</FieldCaption></label>
        <PasswordInput
          autoComplete="new-password"
          disabled={busy}
          hideLabel={copy.hidePassword}
          id={`${id}-confirm-password`}
          maxLength={128}
          minLength={12}
          name="confirmation"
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
      <span className={styles.hint} id={`${id}-password-change-hint`}>{copy.passwordHint}</span>
      {error && <p className={dialogs.error} role="alert">{error}</p>}
      <div className={`${dialogs.actions} ${styles.actions}`}>
        {cancel && <button className={workspace.secondary} disabled={busy} type="button" onClick={cancel}>{copy.cancel}</button>}
        <button className={workspace.primary} disabled={busy} type="submit">
          {busy ? copy.working : copy.submit}
        </button>
      </div>
    </form>
  );
}
