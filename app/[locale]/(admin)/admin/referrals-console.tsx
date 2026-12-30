"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import type { Locale } from "@/i18n/routing";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { adminRequest } from "./admin-api";
import { paymentModeLabel, referralStatusLabel } from "./admin-enum-labels";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import { useAdminReauth } from "./use-admin-reauth";
import styles from "./admin.module.css";
import workspace from "@/app/workspace.module.css";

type Copy = typeof messages.admin;

export type AdminReferralRow = {
  id: string;
  status: string;
  holdReason: string | null;
  codeUsed: string;
  paymentMode: string;
  referrerCredits: number;
  refereeCredits: number;
  referrerUserId: string;
  referrerEmail: string | null;
  referrerName: string | null;
  refereeUserId: string;
  refereeEmail: string | null;
  refereeName: string | null;
  createdAt: string;
};

const resolveResultSchema = z.object({
  id: z.uuid(),
  action: z.enum(["approve", "reject"]),
});

function statusTone(status: string): "warning" | "success" | "danger" | "neutral" {
  if (status === "HOLD_REVIEW" || status === "PENDING_MATURATION") return "warning";
  if (status === "REWARDED") return "success";
  if (status === "REJECTED" || status === "CLAWED_BACK") return "danger";
  return "neutral";
}

export function AdminReferralsConsole({
  referrals,
  activeTab,
  copy,
  locale,
}: {
  referrals: AdminReferralRow[];
  activeTab: "flagged" | "all";
  copy: Copy;
  locale: Locale;
}) {
  const router = useRouter();
  const isId = locale === "id";
  const base = `/${locale}/admin/referrals`;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<{ id: string; action: "approve" | "reject"; code: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { handleReauthError, reauthDialog } = useAdminReauth(locale === "id");

  async function submitResolution(target: { id: string; action: "approve" | "reject"; code: string }) {
    const note = (notes[target.id] ?? "").trim();
    if (note.length < 3) {
      notifyError(copy.validationFailed);
      return;
    }
    setBusyId(target.id);
    try {
      await adminRequest(
        `/api/v1/admin/referrals/${encodeURIComponent(target.id)}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({ action: target.action, note }),
        },
        resolveResultSchema,
      );
      notifySuccess(target.action === "approve" ? copy.referralApproved : copy.referralRejected);
      setPending(null);
      router.refresh();
    } catch (err) {
      if (handleReauthError(err, () => submitResolution(target))) return;
      notifyError(copy.requestFailed);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.pageStack}>
      <AdminHeading title={copy.referralsTitle} description={copy.referralsDescription} />
      <nav className={styles.reviewTabs} aria-label={copy.referralsTitle}>
        <Link prefetch={false} href={base} aria-current={activeTab === "flagged" ? "page" : undefined}>
          {copy.referralTabFlagged}
        </Link>
        <Link prefetch={false} href={`${base}?status=all`} aria-current={activeTab === "all" ? "page" : undefined}>
          {copy.referralTabAll}
        </Link>
      </nav>

      {referrals.length === 0 ? (
        <AdminEmpty icon="users" title={copy.noReferrals} description={copy.noReferralsDescription} />
      ) : (
        <div className={styles.reviewList}>
          {referrals.map((row) => {
            const canResolve = row.status === "HOLD_REVIEW" || row.status === "PENDING_MATURATION";
            const noteVal = notes[row.id] ?? "";
            const busy = busyId === row.id;
            return (
              <article key={row.id} className={styles.restrictedPanel}>
                <div className={styles.directoryHeader}>
                  <div>
                    <strong>
                      {copy.referralCode}: <code>{row.codeUsed}</code>
                    </strong>
                    <p className={styles.muted}>
                      {formatAppDateTime(row.createdAt, locale)} · {paymentModeLabel(row.paymentMode, isId)}
                    </p>
                  </div>
                  <AdminStatus tone={statusTone(row.status)}>{referralStatusLabel(row.status, isId)}</AdminStatus>
                </div>

                <dl className={styles.sectionStack}>
                  <div>
                    <dt>{copy.referralReferrer}</dt>
                    <dd>
                      <Link href={`/${locale}/admin/accounts?account=${row.referrerUserId}`}>
                        {row.referrerEmail ?? row.referrerUserId}
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.referralReferee}</dt>
                    <dd>
                      <Link href={`/${locale}/admin/accounts?account=${row.refereeUserId}`}>
                        {row.refereeEmail ?? row.refereeUserId}
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.referralCredits}</dt>
                    <dd>+{row.referrerCredits} / +{row.refereeCredits}</dd>
                  </div>
                  {row.holdReason && (
                    <div>
                      <dt>{copy.referralReason}</dt>
                      <dd>{row.holdReason}</dd>
                    </div>
                  )}
                </dl>

                {canResolve && (
                  <div className={styles.sectionStack}>
                    <label>
                      <FieldCaption required>{copy.referralNoteLabel}</FieldCaption>
                      <input
                        maxLength={300}
                        value={noteVal}
                        disabled={busy}
                        placeholder={copy.referralNotePlaceholder}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      />
                    </label>
                    <div className={styles.toolbarGroup}>
                      <button
                        type="button"
                        className={workspace.primary}
                        disabled={busy || noteVal.trim().length < 3}
                        onClick={() => setPending({ id: row.id, action: "approve", code: row.codeUsed })}
                      >
                        {copy.referralApprove}
                      </button>
                      <button
                        type="button"
                        className={workspace.danger}
                        disabled={busy || noteVal.trim().length < 3}
                        onClick={() => setPending({ id: row.id, action: "reject", code: row.codeUsed })}
                      >
                        {copy.referralReject}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {pending && (
        <ConfirmationDialog
          title={pending.action === "approve" ? copy.referralApprove : copy.referralReject}
          message={pending.action === "approve" ? copy.referralApproveConfirm : copy.referralRejectConfirm}
          subject={pending.code}
          label={pending.action === "approve" ? copy.referralApprove : copy.referralReject}
          destructive={pending.action === "reject"}
          onClose={() => setPending(null)}
          onConfirm={() => submitResolution(pending)}
        />
      )}
      {reauthDialog}
    </div>
  );
}
