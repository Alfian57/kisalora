"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { activeBanSchema, accountBanInput } from "@/modules/account/moderation-contracts";
import workspace from "@/app/workspace.module.css";
import { AdminApiError, adminRequest } from "./admin-api";
import { ReauthDialog } from "./ai-providers/reauth-dialog";
import styles from "./admin.module.css";

export type ModerationCopy = typeof messages.admin.accountModeration;
export type AccountModerationTarget = { id: string; name: string; email: string; role: "user" | "admin"; banId: string | null };

export function useAccountAdminAction(copy: ModerationCopy, locale: Locale, requestFailed: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<(() => Promise<void>) | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") setRetry(() => action);
      else setError(err instanceof AdminApiError && err.code === "BAN_STATE_CHANGED" ? copy.stateChanged : requestFailed);
    } finally {
      setBusy(false);
    }
  }

  const reauth = retry && <ReauthDialog open isId={locale === "id"} description={copy.reauthDescription} allowSessionVerification
    onClose={() => setRetry(null)} onVerified={() => { setRetry(null); void run(retry); }} />;
  return { busy, error, setError, run, reauth };
}

export function AccountModerationDialog({ target, copy, locale, requestFailed, onClose, onSuccess }: {
  target: AccountModerationTarget; copy: ModerationCopy; locale: Locale; requestFailed: string;
  onClose: () => void; onSuccess: () => void;
}) {
  const [temporary, setTemporary] = useState(false);
  const { busy, error, setError, run, reauth } = useAccountAdminAction(copy, locale, requestFailed);
  const isBanned = Boolean(target.banId);
  const title = isBanned ? copy.unban : copy.ban;
  const description = (isBanned ? copy.unbanDescription : copy.banDescription).replace("{email}", target.email);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reason = String(fields.get("reason") ?? "");
    const parsed = accountBanInput.safeParse(isBanned ? { action: "unban", banId: target.banId, reason }
      : { action: "ban", reason, durationDays: temporary ? Number(fields.get("days")) : null });
    if (!parsed.success) { setError(copy.invalidInput); return; }
    void run(async () => {
      await adminRequest(`/api/v1/admin/accounts/${target.id}/ban`, { method: "POST", body: JSON.stringify(parsed.data) }, z.object({ ban: activeBanSchema.nullable() }));
      onSuccess();
      onClose();
    });
  }

  return <>
    <StudioActionDialog open busy={busy} title={title} description={description} onClose={onClose}>
      <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit}>
        {!isBanned && <>
          <label><FieldCaption required>{copy.duration}</FieldCaption>
            <select value={temporary ? "temporary" : "permanent"} onChange={(event) => setTemporary(event.target.value === "temporary")} disabled={busy}>
              <option value="permanent">{copy.permanent}</option><option value="temporary">{copy.temporary}</option>
            </select>
          </label>
          {temporary && <label><FieldCaption required>{copy.days}</FieldCaption><input name="days" type="number" min={1} max={365} defaultValue={7} required disabled={busy} /></label>}
        </>}
        <label><FieldCaption required>{isBanned ? copy.liftReason : copy.reason}</FieldCaption>
          <textarea name="reason" rows={4} minLength={8} maxLength={500} placeholder={copy.reasonPlaceholder} required disabled={busy} />
        </label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.formActions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={onClose}>{copy.cancel}</button>
          <button type="submit" className={isBanned ? workspace.primary : workspace.danger} disabled={busy}>{isBanned ? copy.confirmUnban : copy.confirmBan}</button>
        </div>
      </form>
    </StudioActionDialog>
    {reauth}
  </>;
}

export function AccountRowActions({ target, copy, locale, openAccount, disabled, canModerate, onModerate }: {
  target: AccountModerationTarget; copy: ModerationCopy; locale: Locale; openAccount: string; disabled: boolean; canModerate: boolean; onModerate: () => void;
}) {
  const id = useId();
  const popover = useRef<HTMLDivElement>(null);
  const label = copy.manage.replace("{name}", target.name || target.email);
  function position(event: MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - 208, window.innerWidth - 216));
    const top = window.innerHeight - rect.bottom > 108 ? rect.bottom + 4 : Math.max(8, rect.top - 104);
    if (popover.current) {
      popover.current.style.left = `${left}px`;
      popover.current.style.top = `${top}px`;
    }
  }
  return <>
    <button type="button" className={styles.iconActionBtn} aria-label={label} title={label} disabled={disabled} popoverTarget={id} onClick={position}><Icon name="more" size={18} /></button>
    <div id={id} ref={popover} popover="auto" role="group" aria-label={label} className={styles.accountActionMenu}>
      <Link prefetch={false} href={`/${locale}/admin/accounts?account=${target.id}`} onClick={() => popover.current?.hidePopover()}>{openAccount}</Link>
      {canModerate && <button type="button" aria-haspopup="dialog" data-danger={!target.banId || undefined} onClick={() => {
        popover.current?.hidePopover();
        onModerate();
      }}>{target.banId ? copy.unban : copy.ban}</button>}
    </div>
  </>;
}
