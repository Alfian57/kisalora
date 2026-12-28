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
import { AccountLedger } from "./account-ledger";
import type { AdminAccount } from "./admin-types";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";

type Copy = typeof messages.admin;

export function AdminAccountDetail({ account, copy, locale }: { account: AdminAccount; copy: Copy; locale: Locale }) {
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
    </div>
  );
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
    } catch {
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
            <dd>{account.paymentMode}</dd>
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

      {account.emailVerified && account.role === "user" && (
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
    </div>
  );
}
