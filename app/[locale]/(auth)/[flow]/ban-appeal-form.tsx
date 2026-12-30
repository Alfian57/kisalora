"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { useHydrated } from "@/app/use-hydrated";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { banAppealSchema, type ActiveBan, type BanAppeal } from "@/modules/account/moderation-contracts";
import { AuthFeedback } from "./auth-feedback";
import { BanSelfService } from "./ban-self-service";
import styles from "./auth.module.css";

const auth = createAuthClient();
const appealResponse = z.object({ data: banAppealSchema });
const errorResponse = z.object({ error: z.object({ code: z.string() }) });

export function BanAppealForm({
  ban,
  active,
  appeal: initialAppeal,
  selfService,
  copy,
  dialogCopy,
  locale,
}: {
  ban: ActiveBan;
  active: boolean;
  appeal: BanAppeal | null;
  selfService: { canCancelSubscription: boolean; canOpenBillingPortal: boolean };
  copy: typeof messages.auth.accountBan;
  dialogCopy: { cancel: string; close: string };
  locale: Locale;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [submittedAppeal, setSubmittedAppeal] = useState<BanAppeal | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const appeal = initialAppeal ?? submittedAppeal;
  const duration = ban.expiresAt
    ? copy.until.replace(
        "{date}",
        new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Jakarta",
        }).format(new Date(ban.expiresAt)),
      )
    : copy.permanent;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const message = String(new FormData(event.currentTarget).get("message") ?? "");
    try {
      const response = await fetch("/api/v1/account/ban-appeal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ banId: ban.id, message }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const code = errorResponse.safeParse(payload).data?.error.code;
        setError(code === "BAN_STATE_CHANGED" || code === "APPEAL_ALREADY_SUBMITTED" ? copy.stateChanged : copy.requestFailed);
        return;
      }
      setSubmittedAppeal(appealResponse.parse(payload).data);
      router.refresh();
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await auth.signOut();
      if (result.error) throw new Error();
      router.replace(`/${locale}/sign-in`);
      router.refresh();
    } catch {
      setError(copy.requestFailed);
      setBusy(false);
    }
  }

  return (
    <div className={styles.banStack}>
      <dl className={styles.banSummary} data-state={active ? "active" : "restored"}>
        <div className={styles.banMetaItem}>
          <dt>
            <Icon name={active ? "warning" : "check"} size={14} />
            <span>{copy.reason}</span>
          </dt>
          <dd className={styles.banReasonValue}>{ban.reason}</dd>
        </div>
        <div className={styles.banMetaItem}>
          <dt>
            <Icon name="clock" size={14} />
            <span>{copy.duration}</span>
          </dt>
          <dd className={styles.banDurationValue}>{duration}</dd>
        </div>
      </dl>

      {appeal ? (
        <section className={styles.banCard} aria-live="polite">
          <div className={styles.banCardHead}>
            <Icon name={appeal.status === "accepted" ? "check" : appeal.status === "rejected" ? "warning" : "clock"} size={16} />
            <h2>{copy.appealTitle}</h2>
          </div>
          <p className={styles.banStatusText} data-status={appeal.status}>{copy[appeal.status]}</p>
          {appeal.decisionNote && (
            <div className={styles.banDecisionBox}>
              <h3>{copy.decision}</h3>
              <p>{appeal.decisionNote}</p>
            </div>
          )}
        </section>
      ) : (
        active && (
          <form className={styles.banCard} method="post" onSubmit={submit}>
            <div className={styles.banCardHead}>
              <Icon name="edit" size={16} />
              <h2>{copy.appealTitle}</h2>
            </div>
            <p className={styles.banHint}>{copy.appealHint}</p>
            <label className={styles.banField}>
              <FieldCaption required>{copy.message}</FieldCaption>
              <textarea
                className={styles.appealMessage}
                name="message"
                required
                minLength={10}
                maxLength={2000}
                rows={3}
                placeholder={copy.placeholder}
                disabled={!hydrated || busy}
              />
            </label>
            <button className={styles.banPrimary} type="submit" disabled={!hydrated || busy}>
              <span>{copy.submit}</span>
              <Icon name="arrowRight" size={15} />
            </button>
          </form>
        )
      )}

      {error && <AuthFeedback tone="error">{error}</AuthFeedback>}

      {active && (
        <BanSelfService
          copy={copy}
          dialogCopy={dialogCopy}
          locale={locale}
          disabled={!hydrated || busy}
          canCancelSubscription={selfService.canCancelSubscription}
          canOpenBillingPortal={selfService.canOpenBillingPortal}
          refreshTick={refreshTick}
        />
      )}

      <div className={styles.banFooterActions}>
        {active ? (
          <button
            className={styles.banSecondary}
            type="button"
            disabled={!hydrated || busy}
            onClick={() => {
              setRefreshTick((n) => n + 1);
              router.refresh();
            }}
          >
            <Icon name="refresh" size={15} />
            <span>{copy.check}</span>
          </button>
        ) : (
          <button
            className={styles.banPrimary}
            type="button"
            disabled={!hydrated}
            onClick={() => router.replace(`/${locale}/studio`)}
          >
            <span>{copy.continue}</span>
            <Icon name="arrowRight" size={15} />
          </button>
        )}
        <button
          className={styles.banSecondary}
          type="button"
          disabled={!hydrated || busy}
          onClick={signOut}
        >
          <Icon name="logout" size={15} />
          <span>{copy.signOut}</span>
        </button>
      </div>
    </div>
  );
}
