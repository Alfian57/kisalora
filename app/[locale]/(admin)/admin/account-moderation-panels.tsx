"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { useHydrated } from "@/app/use-hydrated";
import { banAppealSchema, banAppealDecisionInput, type AdminBanAppeal } from "@/modules/account/moderation-contracts";
import { registrationPolicySchema, type RegistrationPolicy } from "@/modules/account/registration-contracts";
import workspace from "@/app/workspace.module.css";
import { AdminEmpty, AdminStatus } from "./admin-ui";
import { adminRequest } from "./admin-api";
import { useAccountAdminAction } from "./account-moderation-action";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
type AppealPage = { items: AdminBanAppeal[]; total: number; page: number; totalPages: number; limit: number };

export function AccountAppealsPanel({ initialPage, copy, locale }: { initialPage: AppealPage; copy: Copy; locale: Locale }) {
  const router = useRouter();
  const [selected, setSelected] = useState<AdminBanAppeal | null>(null);
  const [saved, setSaved] = useState(false);
  const moderation = copy.accountModeration;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return <section className={styles.sectionStack} aria-label={moderation.appeals}>
    <div><h2 className={styles.sectionTitle}>{moderation.appeals}</h2><p className={styles.muted}>{moderation.appealsDescription}</p></div>
    {saved && <p role="status" className={styles.status}>{moderation.saved}</p>}
    {initialPage.items.length ? <>
      <div className={styles.tableCard} tabIndex={0} role="region" aria-label={moderation.appeals}>
        <table className={styles.accountTable}>
          <thead><tr><th scope="col">{moderation.account}</th><th scope="col">{moderation.appealMessage}</th><th scope="col">{moderation.appealStatus}</th><th scope="col">{copy.createdAt}</th><th scope="col">{moderation.actions}</th></tr></thead>
          <tbody>{initialPage.items.map((item) => <tr key={item.id}>
            <td><Link className={styles.accountTableLink} href={`/${locale}/admin/accounts?account=${item.accountId}`}><strong>{item.name || item.email}</strong><small>{item.email}</small></Link></td>
            <td><p className={styles.appealExcerpt}>{item.message}</p></td>
            <td><AdminStatus tone={item.status === "accepted" ? "success" : item.status === "pending" ? "warning" : item.status === "rejected" ? "danger" : "neutral"}>{moderation[item.status]}</AdminStatus></td>
            <td className={styles.tableDate}>{date.format(new Date(item.createdAt))}</td>
            <td className={styles.tableActionsCell}><button className={workspace.secondary} type="button" aria-haspopup="dialog" onClick={() => setSelected(item)}>{moderation.review}</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <StudioPagination page={initialPage.page} totalPages={initialPage.totalPages} total={initialPage.total} pageSize={initialPage.limit} itemCount={initialPage.items.length} />
    </> : <AdminEmpty icon="ticket" title={moderation.noAppeals} />}
    {selected && <AppealReviewDialog item={selected} copy={copy} locale={locale} onClose={() => setSelected(null)} onSuccess={() => { setSaved(true); router.refresh(); }} />}
  </section>;
}

function AppealReviewDialog({ item, copy, locale, onClose, onSuccess }: { item: AdminBanAppeal; copy: Copy; locale: Locale; onClose: () => void; onSuccess: () => void }) {
  const moderation = copy.accountModeration;
  const [decision, setDecision] = useState<"accepted" | "rejected">("accepted");
  const { busy, error, setError, run, reauth } = useAccountAdminAction(moderation, locale, copy.requestFailed);
  const canReview = item.status === "pending" && item.banActive;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    const input = banAppealDecisionInput.safeParse({ decision, note });
    if (!input.success) { setError(moderation.invalidInput); return; }
    void run(async () => {
      await adminRequest(`/api/v1/admin/accounts/appeals/${item.id}`, { method: "PATCH", body: JSON.stringify(input.data) }, banAppealSchema);
      onSuccess(); onClose();
    });
  }
  return <>
    <StudioActionDialog open busy={busy} title={moderation.review} description={item.email} onClose={onClose} wide>
      <dl className={styles.moderationRecord}><div><dt>{moderation.reason}</dt><dd>{item.ban.reason}</dd></div><div><dt>{moderation.appealMessage}</dt><dd>{item.message}</dd></div>
        <div><dt>{moderation.appealStatus}</dt><dd>{moderation[item.status]}</dd></div>
        {item.decisionNote && <div><dt>{moderation.decisionNote}</dt><dd>{item.decisionNote}</dd></div>}
      </dl>
      {canReview && <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit}>
        <label><FieldCaption required>{moderation.appealStatus}</FieldCaption>
          <select value={decision} onChange={(event) => setDecision(event.target.value === "rejected" ? "rejected" : "accepted")} disabled={busy}>
            <option value="accepted">{moderation.approve}</option><option value="rejected">{moderation.reject}</option>
          </select>
        </label>
        <label><FieldCaption required>{moderation.decisionNote}</FieldCaption><textarea name="note" rows={4} minLength={8} maxLength={500} placeholder={moderation.reasonPlaceholder} required disabled={busy} /></label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.formActions}><button className={workspace.secondary} type="button" disabled={busy} onClick={onClose}>{moderation.cancel}</button><button className={decision === "accepted" ? workspace.primary : workspace.danger} type="submit" disabled={busy}>{decision === "accepted" ? moderation.approve : moderation.reject}</button></div>
      </form>}
    </StudioActionDialog>
    {reauth}
  </>;
}

export function RegistrationPolicyPanel({ initialPolicy, copy, locale }: { initialPolicy: RegistrationPolicy; copy: Copy; locale: Locale }) {
  const hydrated = useHydrated();
  const moderation = copy.accountModeration;
  const [enabled, setEnabled] = useState(initialPolicy.blockDisposableEmails);
  const [domains, setDomains] = useState(initialPolicy.allowedDomains.join("\n"));
  const [savedPolicy, setSavedPolicy] = useState(initialPolicy);
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run, reauth } = useAccountAdminAction(moderation, locale, copy.requestFailed);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const input = registrationPolicySchema.safeParse({ blockDisposableEmails: enabled, allowedDomains: domains.split(/\r?\n/).map((domain) => domain.trim()).filter(Boolean) });
    if (!input.success) { setError(moderation.invalidDomains); return; }
    void run(async () => {
      const result = await adminRequest("/api/v1/admin/accounts/registration-policy", { method: "PATCH", body: JSON.stringify(input.data) }, registrationPolicySchema);
      setSavedPolicy(result); setEnabled(result.blockDisposableEmails); setDomains(result.allowedDomains.join("\n")); setSaved(true);
    });
  }
  return <section className={styles.sectionStack} aria-label={moderation.registration}>
    <div><h2 className={styles.sectionTitle}>{moderation.registration}</h2><p className={styles.muted}>{moderation.registrationDescription}</p></div>
    <form className={`${workspace.panel} ${styles.adminForm} ${styles.registrationPolicy}`} method="post" onSubmit={submit}>
      <div className={styles.registrationToggle}>
        <div><strong>{moderation.blockDisposable}</strong><p className={styles.muted}>{savedPolicy.blockDisposableEmails ? moderation.blockOn : moderation.blockOff}</p></div>
        <label className={styles.accountSwitch}><input type="checkbox" role="switch" aria-label={moderation.blockDisposable} checked={enabled} disabled={!hydrated || busy} onChange={(event) => { setEnabled(event.target.checked); setSaved(false); }} /><span aria-hidden="true" /></label>
      </div>
      <label><FieldCaption>{moderation.allowedDomains}</FieldCaption>
        <textarea value={domains} onChange={(event) => { setDomains(event.target.value); setSaved(false); }} rows={5} maxLength={51_000} placeholder={moderation.allowedDomainsPlaceholder} aria-describedby="allowed-domains-hint" disabled={busy} />
        <span id="allowed-domains-hint" className={styles.muted}>{moderation.allowedDomainsHint}</span>
      </label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {saved && <p role="status" className={styles.status}>{moderation.saved}</p>}
      <div className={styles.formActions}><button type="submit" className={workspace.primary} disabled={!hydrated || busy}>{moderation.save}</button></div>
    </form>
    {reauth}
  </section>;
}
