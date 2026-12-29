"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import workspace from "@/app/workspace.module.css";
import dialogStyles from "@/app/dialog.module.css";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioHubHeader, StudioHubEmpty } from "../hub/studio-hub-ui";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { referralRewardTable } from "@/modules/referral/contracts";
import css from "./referral-dashboard.module.css";

export interface ReferralDashboardData {
  code: string;
  canCustomizeCode: boolean;
  shareUrl: string;
  stats: {
    totalInvited: number;
    paidConversions: number;
    pendingCount: number;
    totalCreditsEarned: number;
    milestoneCreditsEarned: number;
  };
  milestones: Array<{
    threshold: number;
    bonusCredits: number;
    rankKey: "storyScout" | "worldBuilder" | "studioPatron";
    unlocked: boolean;
  }>;
  myAttribution: { codeUsed: string; status: string; refereeCredits: number } | null;
  canClaimPostSignup: boolean;
  invitations: Array<{
    id: string;
    refereeLabel: string;
    status: string;
    credits: number;
    createdAt: string;
    rewardedAt: string | null;
  }>;
  invitationsPagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

const RANK_LABELS = {
  en: { storyScout: "Story Scout", worldBuilder: "World Builder", studioPatron: "Studio Patron" },
  id: { storyScout: "Perintis Kisah", worldBuilder: "Arsitek Dunia", studioPatron: "Patron Studio" },
} as const;

const STATUS_LABELS: Record<string, { id: string; en: string }> = {
  ATTRIBUTED: { id: "Menunggu pembelian", en: "Awaiting purchase" },
  PENDING_MATURATION: { id: "Menunggu pencairan", en: "Pending reward" },
  REWARDED: { id: "Kredit diberikan", en: "Rewarded" },
  HOLD_REVIEW: { id: "Dalam peninjauan", en: "Under review" },
  CLAWED_BACK: { id: "Kredit ditarik", en: "Reward reversed" },
  REJECTED: { id: "Ditolak", en: "Rejected" },
};

function statusLabel(status: string, locale: "en" | "id") {
  return STATUS_LABELS[status]?.[locale] ?? status;
}

export function ReferralDashboard({ data, locale }: { data: ReferralDashboardData; locale: "en" | "id" }) {
  const isId = locale === "id";
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [customCode, setCustomCode] = useState(data.code);
  const [claimCode, setClaimCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [codeDialog, setCodeDialog] = useState<"customize" | "claim" | null>(null);
  const customizing = codeDialog === "customize";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(data.shareUrl);
      setCopied(true);
      notifySuccess(isId ? "Tautan referral disalin." : "Referral link copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notifyError(isId ? "Gagal menyalin tautan." : "Could not copy link.");
    }
  }

  async function saveCustomCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/referrals/code", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: customCode.trim().toUpperCase() }),
      });
      if (!res.ok) {
        notifyError(isId ? "Kode sudah dipakai atau tidak valid." : "Code is already taken or invalid.");
        return;
      }
      notifySuccess(isId ? "Kode referral diperbarui." : "Referral code updated.");
      setCodeDialog(null);
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal memperbarui kode." : "Could not update code.");
    } finally {
      setBusy(false);
    }
  }

  async function submitClaim(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/v1/referrals/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: claimCode.trim().toUpperCase() }),
      });
      if (!res.ok) {
        notifyError(isId ? "Kode referral tidak dapat diklaim." : "Could not apply referral code.");
        return;
      }
      notifySuccess(isId ? "Kode undangan terpasang! Bonus cair saat paket pertama aktif." : "Invite applied! Bonus unlocks on your first paid plan.");
      setClaimCode("");
      setCodeDialog(null);
      router.refresh();
    } catch {
      notifyError(isId ? "Kode referral tidak dapat diklaim." : "Could not apply referral code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.page}>
      <StudioHubHeader
        title={isId ? "Referral Kredit" : "Credit Referrals"}
        description={isId ? "Undang kreator dan dapatkan kredit dari pembelian paket berbayar pertama mereka." : "Invite creators and earn credits on their first paid plan purchase."}
        actions={data.canClaimPostSignup ? <button className={workspace.secondary} type="button" aria-haspopup="dialog" onClick={() => setCodeDialog("claim")}>
          {isId ? "Klaim kode teman" : "Apply invite code"}
        </button> : undefined}
      />
      <section className={css.shareCard} aria-label={isId ? "Tautan referral" : "Referral link"}>
        <div className={css.shareHeading}>
          <div>
            <h2 className={css.cardTitle}><Icon name="link" size={19} />{isId ? "Tautan referral" : "Referral link"}</h2>
            <p className={css.muted}>{isId ? "Kode undanganmu" : "Your invite code"} <strong className={css.inviteCode}>{data.code}</strong></p>
          </div>
          {data.canCustomizeCode && <button className={workspace.secondary} type="button" aria-haspopup="dialog" onClick={() => { setCustomCode(data.code); setCodeDialog("customize"); }}>
            <Icon name="edit" size={15} />{isId ? "Ubah kode" : "Edit code"}
          </button>}
        </div>
        <div className={css.shareBar}>
          <input aria-label={isId ? "Tautan referral Anda" : "Your referral link"} className={css.shareInput} readOnly value={data.shareUrl} />
          <button className={workspace.primary} onClick={copyLink} type="button">
            <Icon name={copied ? "check" : "copy"} size={15} />
            {copied ? (isId ? "Tersalin" : "Copied") : (isId ? "Salin tautan" : "Copy link")}
          </button>
        </div>
        {data.myAttribution && (
          <p className={css.muted}>
            {isId
              ? `Diundang dengan kode ${data.myAttribution.codeUsed} (${statusLabel(data.myAttribution.status, locale)}).`
              : `Invited via code ${data.myAttribution.codeUsed} (${statusLabel(data.myAttribution.status, locale)}).`}
          </p>
        )}
      </section>

      <dl className={css.kpiGrid}>
        <div className={`${css.kpiCard} ${css.kpiCardHighlight}`}>
          <dt>{isId ? "Total kredit diperoleh" : "Total credits earned"}</dt>
          <dd>{data.stats.totalCreditsEarned.toLocaleString(locale)}</dd>
        </div>
        <div className={css.kpiCard}>
          <dt>{isId ? "Konversi berbayar" : "Paid conversions"}</dt>
          <dd>{data.stats.paidConversions}</dd>
        </div>
        <div className={css.kpiCard}>
          <dt>{isId ? "Total diundang" : "Creators invited"}</dt>
          <dd>{data.stats.totalInvited}</dd>
        </div>
        <div className={css.kpiCard}>
          <dt>{isId ? "Menunggu pembelian" : "Pending upgrade"}</dt>
          <dd>{data.stats.pendingCount}</dd>
        </div>
      </dl>

      <div className={css.twoCol}>
        <section className={css.card}>
          <h2 className={css.cardTitle}>{isId ? "Bonus per paket" : "Rewards by plan"}</h2>
          <p className={css.muted}>{isId ? "Bonus tambahan 25% untuk paket tahunan." : "25% extra referrer credits for annual plans."}</p>
          <table className={css.rewardTable}>
            <thead>
              <tr>
                <th>{isId ? "Paket" : "Plan"}</th>
                <th>{isId ? "Kredit untukmu" : "Your credits"}</th>
                <th>{isId ? "Kredit teman" : "Friend's credits"}</th>
              </tr>
            </thead>
            <tbody>
              {(["starter", "creator", "studio"] as const).map((tier) => (
                <tr key={tier}>
                  <td className={css.planName}>{tier}</td>
                  <td className={css.rewardValue}>+{referralRewardTable[tier].referrer}</td>
                  <td>+{referralRewardTable[tier].referee}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className={css.card}>
          <h2 className={css.cardTitle}>{isId ? "Milestone Bonus Kredit" : "Milestone Credit Ranks"}</h2>
          <ul className={css.milestoneList}>
            {data.milestones.map((m) => {
              const progress = m.unlocked ? m.threshold : Math.min(data.stats.paidConversions, m.threshold);
              return (
                <li className={css.milestoneRow} data-unlocked={m.unlocked || undefined} key={m.threshold}>
                  <div className={css.milestoneHeading}>
                    <strong>{RANK_LABELS[locale][m.rankKey]}</strong>
                    <span className={css.rewardValue}>+{m.bonusCredits} {isId ? "kredit" : "credits"}</span>
                  </div>
                  <progress
                    aria-label={RANK_LABELS[locale][m.rankKey]}
                    max={m.threshold}
                    value={progress}
                  />
                  <div className={css.milestoneMeta}>
                    <span>{progress}/{m.threshold} {isId ? "konversi berbayar" : "paid referrals"}</span>
                    {m.unlocked && <span className={css.unlocked}><Icon name="check" size={13} />{isId ? "Tercapai" : "Unlocked"}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className={css.activity}>
        <h2 className={css.cardTitle}>{isId ? "Riwayat undangan" : "Invitation activity"}</h2>
        {data.invitations.length === 0 ? (
          <StudioHubEmpty headingLevel={3} icon="users" title={isId ? "Belum ada undangan" : "No invitations yet"} description={isId ? "Undangan dari tautanmu akan muncul di sini." : "Invitations through your link will appear here."} />
        ) : (
          <div className={css.tableWrap}>
            <table className={css.table}>
              <thead>
                <tr>
                  <th>{isId ? "Kreator" : "Creator"}</th>
                  <th>{isId ? "Status" : "Status"}</th>
                  <th>{isId ? "Kredit" : "Credits"}</th>
                  <th>{isId ? "Tanggal" : "Date"}</th>
                </tr>
              </thead>
              <tbody>
                {data.invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td>{inv.refereeLabel}</td>
                    <td><span className={css.statusText} data-status={inv.status}>{statusLabel(inv.status, locale)}</span></td>
                    <td>{inv.credits > 0 ? `+${inv.credits}` : "—"}</td>
                    <td>{new Date(inv.createdAt).toLocaleDateString(locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <StudioPagination
              page={data.invitationsPagination.page}
              totalPages={data.invitationsPagination.totalPages}
              total={data.invitationsPagination.total}
              pageSize={data.invitationsPagination.pageSize}
              itemCount={data.invitations.length}
            />
          </div>
        )}
      </section>

      <StudioActionDialog
        open={codeDialog !== null}
        onClose={() => setCodeDialog(null)}
        busy={busy}
        title={customizing ? (isId ? "Ubah kode referral" : "Edit referral code") : (isId ? "Klaim kode teman" : "Apply invite code")}
        description={customizing ? (isId ? "Kode referral dapat diubah satu kali." : "You can customize your referral code once.") : (isId ? "Klaim kode undangan dalam 48 jam pertama setelah mendaftar." : "Apply an invite code within 48 hours of signing up.")}
      >
        <form className={css.codeForm} onSubmit={customizing ? saveCustomCode : submitClaim}>
          <label>
            <FieldCaption required>{isId ? "Kode referral" : "Referral code"}</FieldCaption>
            <input placeholder="KISALORA24" required minLength={4} maxLength={24} disabled={busy} value={customizing ? customCode : claimCode}
              onChange={(e) => (customizing ? setCustomCode : setClaimCode)(e.target.value.toUpperCase())} />
          </label>
          <div className={dialogStyles.actions}>
            <button className={workspace.secondary} type="button" disabled={busy} onClick={() => setCodeDialog(null)}>{isId ? "Batal" : "Cancel"}</button>
            <button className={workspace.primary} type="submit" disabled={busy || (customizing ? customCode : claimCode).trim().length < 4}>
              {customizing ? (isId ? "Simpan kode" : "Save code") : (isId ? "Klaim" : "Apply")}
            </button>
          </div>
        </form>
      </StudioActionDialog>
    </div>
  );
}
