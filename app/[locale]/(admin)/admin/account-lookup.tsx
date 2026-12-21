"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import type { Locale } from "@/i18n/routing";
import { adminRequest } from "./admin-api";
import type { AdminAccount, AdminCreditLedgerEntry } from "./admin-types";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";

type Copy = typeof messages.admin;
const accountSchema = z.object({
  id: z.uuid(), name: z.string(), email: z.email(), role: z.enum(["user", "admin"]), emailVerified: z.boolean(),
  createdAt: z.iso.datetime(), paymentMode: z.enum(["mock", "test", "live"]), plan: z.string(), periodEnd: z.iso.datetime().nullable(),
  availableCredits: z.number().int(), reservedCredits: z.number().int(),
});
const ledgerSchema = z.array(z.object({ id: z.uuid(), source: z.string(), type: z.string(),
  availableDelta: z.number().int(), reservedDelta: z.number().int(), createdAt: z.iso.datetime() }));

export function AccountLookup({ copy, locale }: { copy: Copy; locale: Locale }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  async function searchAccounts(value: string) {
    const term = value.trim();
    if (term.length < 2) return;
    setBusy(true);
    setError("");
    try {
      const rows = await adminRequest(`/api/v1/admin/accounts?q=${encodeURIComponent(term)}`, {}, z.array(accountSchema));
      setAccounts(rows);
      setSearched(true);
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${workspace.section} ${styles.section}`}>
    <h2 className={workspace.cardTitle}>{copy.lookupTitle}</h2>
    <form className={styles.inlineForm} onSubmit={(event) => { event.preventDefault(); void searchAccounts(query); }}>
      <label className={styles.grow}>
        <FieldCaption required>{copy.searchLabel}</FieldCaption>
        <input autoComplete="off" maxLength={120} minLength={2} onChange={(event) => setQuery(event.target.value)}
          placeholder={copy.searchPlaceholder} required value={query} />
      </label>
      <button className={workspace.primary} disabled={busy || query.trim().length < 2} type="submit">
        {busy ? copy.working : copy.search}
      </button>
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {searched && !accounts.length && <p className={workspace.cardText}>{copy.noAccounts}</p>}
    <div className={styles.accountResults}>
      {accounts.map((account) => <AccountCard account={account} copy={copy} key={account.id} locale={locale}
        refresh={() => { void searchAccounts(query); router.refresh(); }} />)}
    </div>
  </section>;
}

function AccountCard({ account, copy, locale, refresh }: {
  account: AdminAccount; copy: Copy; locale: Locale; refresh: () => void;
}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<AdminCreditLedgerEntry[] | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [ledgerError, setLedgerError] = useState("");
  const number = new Intl.NumberFormat(locale);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  async function toggleLedger() {
    const open = !ledgerOpen;
    setLedgerOpen(open);
    if (!open || ledger !== null || ledgerBusy) return;
    setLedgerBusy(true);
    setLedgerError("");
    try {
      const rows = await adminRequest(`/api/v1/admin/accounts/${account.id}/ledger`, {}, ledgerSchema);
      setLedger(rows);
    } catch {
      setLedgerError(copy.ledgerFailed);
    } finally {
      setLedgerBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(event.currentTarget);
    const credits = Number(fields.get("credits"));
    const reason = String(fields.get("reason") ?? "").trim();
    if (!Number.isInteger(credits) || credits < 1 || !reason) {
      setStatus(copy.validationFailed);
      return;
    }
    if (!window.confirm(copy.confirmAdjustment.replace("{email}", account.email).replace("{credits}", String(credits)))) return;
    setBusy(true);
    setStatus("");
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    try {
      await adminRequest(`/api/v1/admin/accounts/${account.id}/credits`, {
        method: "POST", body: JSON.stringify({ requestId: id, credits, reason, confirm: true }),
      }, z.object({ grantId: z.uuid(), credits: z.number().int(), duplicate: z.boolean() }));
      setStatus(copy.adjustmentSuccess);
      setRequestId(null);
      setLedger(null);
      setLedgerOpen(false);
      form.reset();
      refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return <article className={`${workspace.panel} ${styles.accountCard}`}>
    <header className={styles.accountHeader}>
      <div><h3>{account.name}</h3><p className={workspace.cardText}>{account.email}</p></div>
      <span className={styles.badge}>{account.role}</span>
    </header>
    <dl className={styles.accountDetails}>
      <div><dt>{copy.verified}</dt><dd>{account.emailVerified ? copy.verified : copy.unverified}</dd></div>
      <div><dt>{copy.plan}</dt><dd>{account.plan}</dd></div>
      <div><dt>{copy.periodEnd}</dt><dd>{account.periodEnd ? dateTime.format(new Date(account.periodEnd)) : copy.notAvailable}</dd></div>
      <div><dt>{copy.createdAt}</dt><dd>{dateTime.format(new Date(account.createdAt))}</dd></div>
      <div><dt>{copy.paymentProvider}</dt><dd>{account.paymentMode}</dd></div>
      <div><dt>{copy.availableCredits}</dt><dd>{account.availableCredits}</dd></div>
      <div><dt>{copy.reservedCredits}</dt><dd>{account.reservedCredits}</dd></div>
    </dl>
    <section className={styles.ledgerSection}>
      <button aria-expanded={ledgerOpen} className={workspace.secondary} disabled={ledgerBusy}
        onClick={() => void toggleLedger()} type="button">
        {ledgerOpen ? copy.hideLedger : copy.viewLedger}
      </button>
      {ledgerOpen && <div id={`credit-ledger-${account.id}`}>
        {ledgerBusy && <p role="status">{copy.working}</p>}
        {ledgerError && <p className={styles.error} role="alert">{ledgerError}</p>}
        {ledger && !ledger.length && <p className={workspace.cardText}>{copy.noLedger}</p>}
        {ledger && ledger.length > 0 && <div className={styles.ledgerTable}>
          <table>
            <caption>{copy.ledgerTitle} · {account.paymentMode}</caption>
            <thead><tr><th scope="col">{copy.ledgerDate}</th><th scope="col">{copy.ledgerSource}</th>
              <th scope="col">{copy.ledgerType}</th><th scope="col">{copy.availableCredits}</th>
              <th scope="col">{copy.reservedCredits}</th></tr></thead>
            <tbody>{ledger.map((entry) => <tr key={entry.id}>
              <td>{dateTime.format(new Date(entry.createdAt))}</td><td>{entry.source}</td><td>{entry.type}</td>
              <td>{entry.availableDelta > 0 ? "+" : ""}{number.format(entry.availableDelta)}</td>
              <td>{entry.reservedDelta > 0 ? "+" : ""}{number.format(entry.reservedDelta)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </div>}
    </section>
    {account.emailVerified && account.role === "user" && <form className={styles.adjustmentForm} onSubmit={submit}>
      <h4>{copy.adjustmentTitle}</h4>
      <label><FieldCaption required>{copy.adjustmentAmount}</FieldCaption>
        <input max={100000} min={1} name="credits" onChange={() => setRequestId(null)} required type="number" /></label>
      <label><FieldCaption required>{copy.adjustmentReason}</FieldCaption>
        <textarea maxLength={500} minLength={8} name="reason" onChange={() => setRequestId(null)}
          placeholder={copy.adjustmentReasonPlaceholder} required rows={2} /></label>
      <label className={styles.checkbox}><input name="confirm" required type="checkbox" />{copy.adjustmentConfirm}</label>
      <button className={workspace.secondary} disabled={busy} type="submit">{busy ? copy.working : copy.adjustmentSubmit}</button>
      {status && <p aria-live="polite" className={styles.status} role="status">{status}</p>}
    </form>}
  </article>;
}
