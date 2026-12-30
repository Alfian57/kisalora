"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { UserAvatar } from "@/app/user-avatar";
import { FieldCaption } from "@/app/form-fields";
import type { Locale } from "@/i18n/routing";
import { AdminHeading, AdminNumberInput, AdminStatus } from "./admin-ui";
import { formatAdminQuantity } from "./admin-format";
import { adminRequest } from "./admin-api";
import { paymentModeLabel } from "./admin-enum-labels";
import { AccountLedger } from "./account-ledger";
import type { AdminAccount } from "./admin-types";
import type { listAccountBanHistory } from "@/modules/account/moderation";
import { AccountModerationDialog } from "./account-moderation-action";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";

type Copy = typeof messages.admin;

type BanHistory = Awaited<ReturnType<typeof listAccountBanHistory>>;
type AccountReferral = {
  id: string;
  role: "referrer" | "referee";
  counterpartyId: string;
  counterpartyEmail: string | null;
  status: string;
  holdReason: string | null;
  codeUsed: string;
  credits: number;
  createdAt: string;
};

export function AdminAccountDetail({
  account,
  copy,
  locale,
  banHistory,
  referrals = [],
}: {
  account: AdminAccount;
  copy: Copy;
  locale: Locale;
  banHistory: BanHistory;
  referrals?: AccountReferral[];
}) {
  const router = useRouter();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={account.name || account.email}
        description={account.name ? account.email : undefined}
        headingRef={title}
        action={(
          <Link href={`/${locale}/admin/accounts`} className={workspace.secondary}>
            {copy.backToAccounts}
          </Link>
        )}
      />
      <AccountCard account={account} copy={copy} locale={locale} refresh={() => router.refresh()} />
      <AccountReferralsSection copy={copy} locale={locale} referrals={referrals} />
      <AccountBanHistory account={account} copy={copy} locale={locale} history={banHistory} refresh={() => router.refresh()} />
    </div>
  );
}

function AccountReferralsSection({
  copy,
  locale,
  referrals,
}: {
  copy: Copy;
  locale: Locale;
  referrals: AccountReferral[];
}) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return (
    <section className={styles.sectionStack} aria-label={copy.accountReferralsHeading}>
      <div className={styles.directoryHeader}>
        <h2 className={styles.sectionTitle}>{copy.accountReferralsHeading}</h2>
        <Link href={`/${locale}/admin/referrals`} className={workspace.secondary}>
          {copy.referralManageLink}
        </Link>
      </div>
      {referrals.length ? (
        <div className={styles.tableCard} role="region" aria-label={copy.accountReferralsHeading} tabIndex={0}>
          <table className={styles.accountTable}>
            <thead>
              <tr>
                <th scope="col">{copy.createdAt}</th>
                <th scope="col">{copy.accountRole}</th>
                <th scope="col">{copy.referralCode}</th>
                <th scope="col">{copy.referralReferee}</th>
                <th scope="col">{copy.accountModeration.status}</th>
                <th scope="col">{copy.referralCredits}</th>
              </tr>
            </thead>
            <tbody>
              {referrals.map((row) => (
                <tr key={row.id}>
                  <td className={styles.tableDate}>{date.format(new Date(row.createdAt))}</td>
                  <td>{row.role === "referrer" ? copy.referralRoleReferrer : copy.referralRoleReferee}</td>
                  <td><code>{row.codeUsed}</code></td>
                  <td>
                    <Link href={`/${locale}/admin/accounts?account=${row.counterpartyId}`}>
                      {row.counterpartyEmail ?? row.counterpartyId}
                    </Link>
                  </td>
                  <td>
                    <AdminStatus
                      tone={
                        row.status === "REWARDED"
                          ? "success"
                          : row.status === "HOLD_REVIEW" || row.status === "PENDING_MATURATION"
                            ? "warning"
                            : row.status === "REJECTED" || row.status === "CLAWED_BACK"
                              ? "danger"
                              : "neutral"
                      }
                    >
                      {row.status}
                    </AdminStatus>
                    {row.holdReason && <span className={styles.tableSubtext}>{row.holdReason}</span>}
                  </td>
                  <td>+{row.credits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={styles.muted}>{copy.accountReferralsEmpty}</p>
      )}
    </section>
  );
}

function AccountBanHistory({ account, copy, locale, history, refresh }: { account: AdminAccount; copy: Copy; locale: Locale; history: BanHistory; refresh: () => void }) {
  const moderation = copy.accountModeration;
  const activeBan = history.find((ban) => ban.active);
  const [dialog, setDialog] = useState(false);
  const [saved, setSaved] = useState(false);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return <section className={styles.sectionStack} aria-label={moderation.history}>
    <div className={styles.directoryHeader}>
      <h2 className={styles.sectionTitle}>{moderation.history}</h2>
      <div className={styles.toolbarGroup}>
        <AdminStatus tone={account.deletedAt ? "neutral" : activeBan ? "danger" : "success"}>{account.deletedAt ? moderation.deleted : activeBan ? moderation.banned : moderation.active}</AdminStatus>
        {account.role === "user" && !account.deletedAt && <button type="button" className={activeBan ? workspace.secondary : workspace.danger} aria-haspopup="dialog" onClick={() => setDialog(true)}>{activeBan ? moderation.unban : moderation.ban}</button>}
      </div>
    </div>
    {saved && <p className={styles.status} role="status">{moderation.saved}</p>}
    {history.length ? <div className={styles.tableCard} role="region" aria-label={moderation.history} tabIndex={0}>
      <table className={styles.accountTable}><thead><tr><th scope="col">{copy.createdAt}</th><th scope="col">{moderation.reason}</th><th scope="col">{moderation.duration}</th><th scope="col">{moderation.status}</th><th scope="col">{moderation.appealStatus}</th><th scope="col">{moderation.liftReason}</th></tr></thead>
        <tbody>{history.map((ban) => <tr key={ban.id}>
          <td className={styles.tableDate}>{date.format(new Date(ban.createdAt))}</td><td>{ban.reason}</td>
          <td>{ban.expiresAt ? date.format(new Date(ban.expiresAt)) : moderation.permanent}</td>
          <td><AdminStatus tone={ban.active ? "danger" : "neutral"}>{ban.active ? moderation.banned : moderation.closed}</AdminStatus></td>
          <td>{ban.appeal ? moderation[ban.appeal.status === "pending" && !ban.active ? "closed" : ban.appeal.status] : copy.notAvailable}</td><td>{ban.liftReason ?? copy.notAvailable}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className={styles.muted}>{moderation.noHistory}</p>}
    {dialog && <AccountModerationDialog target={{ ...account, banId: activeBan?.id ?? null }} copy={moderation} locale={locale} requestFailed={copy.requestFailed}
      onClose={() => setDialog(false)} onSuccess={() => { setSaved(true); refresh(); }} />}
  </section>;
}

function AccountCard({ account, copy, locale, refresh }: {
  account: AdminAccount; copy: Copy; locale: Locale; refresh: () => void;
}) {
  const [status, setStatus] = useState("");
  const [validationError, setValidationError] = useState("");
  const [adjustment, setAdjustment] = useState<{ credits: number; reason: string } | null>(null);
  const requests = useRef(new Map<string, string>());
  const adjustmentForm = useRef<HTMLFormElement>(null);
  const [ledgerRevision, setLedgerRevision] = useState(0);
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");
  const number = new Intl.NumberFormat(locale);
  const quantity = formatAdminQuantity(locale, copy.quantity);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jakarta" });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (adjustment) return;
    const fields = new FormData(event.currentTarget);
    const credits = Number(fields.get("credits"));
    const reason = String(fields.get("reason") ?? "").trim();
    if (!Number.isInteger(credits) || credits < 1 || reason.length < 8 || fields.get("confirm") !== "on") {
      setValidationError(copy.validationFailed);
      return;
    }
    setStatus("");
    setValidationError("");
    setAdjustment({ credits, reason });
  }

  async function grantCredits({ credits, reason }: { credits: number; reason: string }) {
    const key = JSON.stringify([credits, reason]);
    const requestId = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, requestId);
    try {
      await adminRequest(`/api/v1/admin/accounts/${account.id}/credits`, {
        method: "POST",
        body: JSON.stringify({ requestId, credits, reason, confirm: true }),
      }, z.object({ grantId: z.uuid(), credits: z.number().int(), duplicate: z.boolean() }));
      setStatus(copy.adjustmentSuccess);
      requests.current.delete(key);
      setLedgerRevision((revision) => revision + 1);
      adjustmentForm.current?.reset();
      refresh();
    } catch (err) {
      if (handleReauthError(err, async () => { await grantCredits({ credits, reason }); })) return;
      return copy.requestFailed;
    }
  }

  return (
    <div className={styles.pageStack}>
      <section className={styles.sectionStack} aria-label={copy.accounts}>
        <div className={`${workspace.panel} ${styles.accountBanner}`}>
          <div className={styles.accountIdentity}>
            <UserAvatar name={account.name || account.email} avatarUrl={account.avatarUrl} size={46} />
            <div className={styles.accountIdentityText}>
              <strong>{account.name || account.email}</strong>
              <span className={styles.muted}>{account.email}</span>
            </div>
          </div>
          <AdminStatus tone={account.emailVerified ? "success" : "neutral"}>
            {account.emailVerified ? copy.verified : copy.unverified}
          </AdminStatus>
        </div>

        <dl className={styles.accountSummaryGrid}>
          <div className={styles.accountSummaryCard} data-highlight="true">
            <dt>{copy.availableCredits}</dt>
            <dd>{quantity("credits", account.availableCredits)}</dd>
          </div>
          <div className={styles.accountSummaryCard} data-highlight="true">
            <dt>{copy.reservedCredits}</dt>
            <dd>{quantity("credits", account.reservedCredits)}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.plan}</dt>
            <dd className={styles.capitalizeText}>{account.plan}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.accountRole}</dt>
            <dd>{account.role === "admin" ? copy.roleAdmin : copy.roleUser}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.emailStatus}</dt>
            <dd>{account.emailVerified ? copy.verified : copy.unverified}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.paymentModeLabel}</dt>
            <dd>{paymentModeLabel(account.paymentMode, locale === "id")}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.periodEnd}</dt>
            <dd>{account.periodEnd ? `${dateTime.format(new Date(account.periodEnd))} (UTC+7)` : copy.notAvailable}</dd>
          </div>
          <div className={styles.accountSummaryCard}>
            <dt>{copy.createdAt}</dt>
            <dd>{dateTime.format(new Date(account.createdAt))} (UTC+7)</dd>
          </div>
        </dl>
      </section>

      <AccountLedger accountId={account.id} revision={ledgerRevision} copy={copy} locale={locale} />

      {account.emailVerified && account.role === "user" && !account.deletedAt && (
        <form className={`${workspace.panel} ${styles.adjustmentForm}`} onSubmit={submit} ref={adjustmentForm}>
          <h2 className={styles.sectionTitle}>{copy.adjustmentTitle}</h2>
          <label>
            <FieldCaption required>{copy.adjustmentAmount}</FieldCaption>
            <AdminNumberInput max={100000} min={1} name="credits" placeholder="100" required unit={copy.creditUnit} />
          </label>
          <label>
            <FieldCaption required>{copy.adjustmentReason}</FieldCaption>
            <textarea
              maxLength={500}
              minLength={8}
              name="reason"
              placeholder={copy.adjustmentReasonPlaceholder}
              required
              rows={2}
            />
          </label>
          <label className={styles.checkbox}>
            <input name="confirm" required type="checkbox" />
            {copy.adjustmentConfirm}
          </label>
          {validationError && <p className={styles.error} role="alert">{validationError}</p>}
          {status && <p className={styles.status} role="status">{status}</p>}
          <div className={styles.formActions}>
            <button aria-haspopup="dialog" className={workspace.primary} type="submit">{copy.adjustmentSubmit}</button>
          </div>
        </form>
      )}

      {adjustment && (
        <ConfirmationDialog
          label={copy.adjustmentSubmit}
          title={copy.adjustmentTitle}
          message={copy.confirmAdjustment.replace("{email}", account.email).replace("{credits}", number.format(adjustment.credits))}
          onConfirm={() => grantCredits(adjustment)}
          onClose={() => setAdjustment(null)}
        />
      )}
      {reauthDialog}
    </div>
  );
}
