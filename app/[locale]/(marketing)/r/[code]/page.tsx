import type { Metadata } from "next";
import Image from "next/image";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { getDatabase } from "@/db/client";
import { homePath, routing, type Locale } from "@/i18n/routing";
import { referralRewardTable } from "@/modules/referral/contracts";
import { lookupActiveReferralCode } from "@/modules/referral/service";
import emblem from "@/public/brand/kisalora-emblem-transparent.png";
import styles from "@/app/_components/error-screen.module.css";

export const metadata: Metadata = {
  title: "Creator Invitation",
  description: "Claim your Kisalora Studio creator invitation to unlock bonus AI credits on your first paid plan.",
  robots: { index: false, follow: false },
};

export default async function ReferralInvitePage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale: rawLocale, code } = await params;
  const locale: Locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const invite = await lookupActiveReferralCode(getDatabase(), code);
  if (!invite) notFound();

  const isId = locale === "id";
  const home = homePath(locale);
  const signUpHref = `${home}/sign-up?${new URLSearchParams({ ref: invite.code }).toString()}`;

  return (
    <main className={styles.shell}>
      <section aria-labelledby="referral-invite-title" className={styles.card}>
        <div className={styles.topRow}>
          <div className={styles.brandRow}>
            <Image alt="" className={styles.emblem} height={36} sizes="36px" src={emblem} width={36} />
            <span className={styles.brandName}>Kisalora</span>
          </div>
          <span className={styles.codePill}>
            <span aria-hidden="true" className={styles.dot} />
            <span>{isId ? "Undangan Kreator" : "Creator Circle"}</span>
          </span>
        </div>

        <h1 className={styles.title} id="referral-invite-title">
          {isId
            ? `${invite.referrerFirstName} mengundangmu ke Kisalora Studio`
            : `${invite.referrerFirstName} invited you to Kisalora Studio`}
        </h1>

        <p className={styles.description}>
          {isId
            ? "Bangun dunia cerita, karakter konsisten, storyboard, dan video AI panjang. Saat kamu mengaktifkan paket berbayar pertamamu, kamu dan pengundangmu sama-sama menerima bonus kredit AI otomatis."
            : "Build original worlds, consistent characters, storyboards, and long-form AI video. When you activate your first paid plan, both you and your inviter automatically unlock bonus AI credits."}
        </p>

        <div className={styles.digestBar}>
          <div>
            <span className={styles.digestLabel}>{isId ? "Kode undangan" : "Invite code"}:</span>
            <code className={styles.digestValue}>{invite.code}</code>
          </div>
          <span style={{ color: "#8ec4a0", fontWeight: 600 }}>
            +{referralRewardTable.starter.referee} / +{referralRewardTable.creator.referee} / +{referralRewardTable.studio.referee} {isId ? "kredit" : "credits"}
          </span>
        </div>

        <div className={styles.actions}>
          <a className={styles.primaryAction} href={signUpHref}>
            <span>{isId ? "Daftar & Klaim Undangan" : "Sign Up & Claim Invite"}</span>
            <span aria-hidden="true">→</span>
          </a>
          <a className={styles.secondaryAction} href={`${home}?${new URLSearchParams({ ref: invite.code }).toString()}`}>
            {isId ? "Jelajahi Kisalora dulu" : "Explore Kisalora first"}
          </a>
        </div>
      </section>
    </main>
  );
}
