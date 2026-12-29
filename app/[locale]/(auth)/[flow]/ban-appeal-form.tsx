"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { useHydrated } from "@/app/use-hydrated";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { banAppealSchema, type ActiveBan, type BanAppeal } from "@/modules/account/moderation-contracts";
import workspace from "@/app/workspace.module.css";
import { AuthFeedback } from "./auth-feedback";
import { BanSelfService } from "./ban-self-service";
import styles from "./auth.module.css";

const auth = createAuthClient();
const appealResponse = z.object({ data: banAppealSchema });
const errorResponse = z.object({ error: z.object({ code: z.string() }) });

export function BanAppealForm({ ban, active, appeal: initialAppeal, copy, locale }: {
  ban: ActiveBan; active: boolean; appeal: BanAppeal | null; copy: typeof messages.auth.accountBan; locale: Locale;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [submittedAppeal, setSubmittedAppeal] = useState<BanAppeal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const appeal = initialAppeal ?? submittedAppeal;
  const duration = ban.expiresAt ? copy.until.replace("{date}", new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta",
  }).format(new Date(ban.expiresAt))) : copy.permanent;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const message = String(new FormData(event.currentTarget).get("message") ?? "");
    try {
      const response = await fetch("/api/v1/account/ban-appeal", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ banId: ban.id, message }),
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

  return <div className={styles.form}>
    <dl className={styles.banSummary}>
      <div><dt>{copy.reason}</dt><dd>{ban.reason}</dd></div>
      <div><dt>{copy.duration}</dt><dd>{duration}</dd></div>
    </dl>
    {appeal ? <section className={styles.banSummary} aria-live="polite">
      <h2>{copy.appealTitle}</h2>
      <p>{copy[appeal.status]}</p>
      {appeal.decisionNote && <div><h3>{copy.decision}</h3><p>{appeal.decisionNote}</p></div>}
    </section> : active && <form className={styles.form} method="post" onSubmit={submit}>
      <h2 className={styles.appealHeading}>{copy.appealTitle}</h2>
      <p className={styles.hint}>{copy.appealHint}</p>
      <label><FieldCaption required>{copy.message}</FieldCaption>
        <textarea className={styles.appealMessage} name="message" required minLength={10} maxLength={2000} rows={5} placeholder={copy.placeholder} disabled={!hydrated || busy} />
      </label>
      <button className={`${workspace.primary} ${styles.action}`} type="submit" disabled={!hydrated || busy}>{copy.submit}</button>
    </form>}
    {error && <AuthFeedback tone="error">{error}</AuthFeedback>}
    {active ? <button className={`${workspace.secondary} ${styles.action}`} type="button" disabled={!hydrated || busy} onClick={() => router.refresh()}>{copy.check}</button>
      : <button className={`${workspace.primary} ${styles.action}`} type="button" disabled={!hydrated} onClick={() => router.replace(`/${locale}/studio`)}>{copy.continue}</button>}
    {active && <BanSelfService copy={copy} locale={locale} disabled={!hydrated || busy} />}
    <button className={`${workspace.secondary} ${styles.action}`} type="button" disabled={!hydrated || busy} onClick={signOut}>{copy.signOut}</button>
  </div>;
}
