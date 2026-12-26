"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import workspace from "@/app/workspace.module.css";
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
}

const RANK_LABELS = {
  en: { storyScout: "Story Scout", worldBuilder: "World Builder", studioPatron: "Studio Patron" },
  id: { storyScout: "Perintis Kisah", worldBuilder: "Arsitek Dunia", studioPatron: "Patron Studio" },
} as const;

export function ReferralDashboard({ data, locale }: { data: ReferralDashboardData; locale: "en" | "id" }) {
  const isId = locale === "id";
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [customCode, setCustomCode] = useState(data.code);
  const [claimCode, setClaimCode] = useState("");
  const [busy, setBusy] = useState(false);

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
      router.refresh();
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
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.page}>
      <section className={css.heroCard}>
        <span className={css.eyebrow}>{isId ? "Creator Circle · Referral Kredit" : "Creator Circle · Credit Referrals"}</span>
        <h1 className={css.heroTitle}>
          {isId ? "Undang kreator lain, dapatkan kredit AI saat mereka berlangganan" : "Invite creators, earn AI credits when they upgrade"}
        </h1>
        <p className={css.heroDesc}>
          {isId
            ? "Reward kredit hanya cair setelah kreator yang kamu undang membeli paket berbayar pertamanya (bukan sekadar mendaftar) agar komunitas tetap adil dan bebas penyalahgunaan. Bonus +25% untuk paket tahunan."
            : "Credit rewards unlock only after your invited creator completes their first paid plan purchase (not on signup) to prevent abuse. Annual subscriptions award +25% bonus referrer credits."}
        </p>

        <div className={css.shareBar}>
          <input aria-label={isId ? "Tautan referral Anda" : "Your referral link"} className={css.shareInput} readOnly value={data.shareUrl} />
          <button className={workspace.primary} onClick={copyLink} type="button">
            {copied ? (isId ? "Tersalin" : "Copied") : (isId ? "Salin tautan" : "Copy link")}
          </button>
        </div>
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
          <h2 className={css.cardTitle}>{isId ? "Skema Reward per Plan" : "Reward Tiers by Plan"}</h2>
          <ul className={css.rewardList}>
            {(["starter", "creator", "studio"] as const).map((tier) => (
              <li className={css.rewardRow} key={tier}>
                <span style={{ textTransform: "capitalize", fontWeight: 650 }}>{tier}</span>
                <span className={css.badgeGold}>
                  +{referralRewardTable[tier].referrer} cr {isId ? "untukmu" : "you"} · +{referralRewardTable[tier].referee} cr {isId ? "temanmu" : "friend"}
                </span>
              </li>
            ))}
          </ul>

          {data.canCustomizeCode && (
            <form className={css.inlineForm} onSubmit={saveCustomCode}>
              <input
                aria-label={isId ? "Kustomisasi kode referral (1x)" : "Customize referral code (once)"}
                maxLength={24}
                minLength={4}
                onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                value={customCode}
              />
              <button className={workspace.secondary} disabled={busy} type="submit">
                {isId ? "Ubah kode (1×)" : "Customize (1×)"}
              </button>
            </form>
          )}
        </section>

        <section className={css.card}>
          <h2 className={css.cardTitle}>{isId ? "Milestone Bonus Kredit" : "Milestone Credit Ranks"}</h2>
          <ul className={css.milestoneList}>
            {data.milestones.map((m) => (
              <li className={css.milestoneRow} data-unlocked={m.unlocked || undefined} key={m.threshold}>
                <span>
                  <strong>{RANK_LABELS[locale][m.rankKey]}</strong> · {m.threshold} {isId ? "konversi berbayar" : "paid referrals"}
                </span>
                <span className={m.unlocked ? css.badgeGreen : css.badgeGold}>
                  {m.unlocked ? (isId ? "✓ Tercapai" : "✓ Unlocked") : `+${m.bonusCredits} cr`}
                </span>
              </li>
            ))}
          </ul>

          {data.canClaimPostSignup && (
            <form className={css.inlineForm} onSubmit={submitClaim}>
              <input
                aria-label={isId ? "Klaim kode teman (48 jam pertama)" : "Apply a friend's code (within 48h)"}
                maxLength={24}
                onChange={(e) => setClaimCode(e.target.value.toUpperCase())}
                placeholder={isId ? "Punya kode teman? Masukkan di sini" : "Have a friend's code? Enter here"}
                value={claimCode}
              />
              <button className={workspace.secondary} disabled={busy || claimCode.trim().length < 4} type="submit">
                {isId ? "Klaim" : "Apply"}
              </button>
            </form>
          )}

          {data.myAttribution && (
            <p className={css.muted}>
              {isId
                ? `Diundang dengan kode ${data.myAttribution.codeUsed} (${data.myAttribution.status}).`
                : `Invited via code ${data.myAttribution.codeUsed} (${data.myAttribution.status}).`}
            </p>
          )}
        </section>
      </div>

      <section className={css.card}>
        <h2 className={css.cardTitle}>{isId ? "Riwayat Undangan" : "Invitation Activity"}</h2>
        {data.invitations.length === 0 ? (
          <p className={css.muted}>
            {isId
              ? "Belum ada undangan tercatat. Bagikan tautan di atas kepada kreator lain untuk mulai mengumpulkan kredit."
              : "No invitations yet. Share your link above with fellow creators to start earning credits."}
          </p>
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
                    <td><span className={css.statusPill} data-status={inv.status}>{inv.status}</span></td>
                    <td>{inv.credits > 0 ? `+${inv.credits}` : "—"}</td>
                    <td>{new Date(inv.createdAt).toLocaleDateString(locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
