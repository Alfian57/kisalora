"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { useHydrated } from "@/app/use-hydrated";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { AuthFeedback } from "./auth-feedback";
import styles from "./auth.module.css";

const base = "/api/v1/auth/email-verification";
const verifyResult = z.object({ data: z.object({ destination: z.string() }) });
const resendResult = z.object({ data: z.object({ retryAt: z.number() }) });
const errorResult = z.object({ error: z.object({ code: z.string() }) });

export function VerificationForm({ copy, email, retryAt, now, locale }: {
  copy: typeof messages.auth.verification;
  email: string;
  retryAt: number;
  now: number;
  locale: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [deadline, setDeadline] = useState(retryAt);
  const [currentTime, setCurrentTime] = useState(now);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const remaining = Math.max(0, Math.ceil((deadline - currentTime) / 1000));

  useEffect(() => {
    if (currentTime >= deadline) return;
    const timer = window.setTimeout(() => setCurrentTime(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [currentTime, deadline]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await perform("verify", String(new FormData(event.currentTarget).get("otp") ?? ""));
  }

  async function perform(action: "verify" | "resend", otp?: string) {
    setError("");
    setStatus("");
    setBusy(true);
    try {
      const result = await fetch(base + "/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-kisalora-locale": locale },
        body: JSON.stringify(otp === undefined ? {} : { otp }),
      });
      const payload: unknown = await result.json();
      if (!result.ok) {
        const code = errorResult.safeParse(payload).data?.error.code;
        if (code === "OTP_CONTEXT_EXPIRED") {
          setExpired(true);
          setError(copy.contextExpired);
        } else if (code === "OTP_RESEND_WAIT" || code === "OTP_DELIVERY_FAILED") {
          const time = Date.now();
          const retrySeconds = Number(result.headers.get("Retry-After")) || 120;
          setCurrentTime(time);
          setDeadline(time + retrySeconds * 1000);
          setError(code === "OTP_RESEND_WAIT" ? copy.wait : copy.deliveryFailed);
        } else {
          setError(code === "OTP_EXPIRED" ? copy.expired : action === "verify" ? copy.invalid : copy.deliveryFailed);
        }
        return;
      }
      if (action === "verify") {
        router.replace(verifyResult.parse(payload).data.destination);
        router.refresh();
      } else {
        setCurrentTime(Date.now());
        setDeadline(resendResult.parse(payload).data.retryAt);
        setStatus(copy.resent);
      }
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} method="post" onSubmit={submit}>
      <p className={styles.verificationAddress} id="verification-email">
        <Icon name="info" size={17} />
        <span>{copy.sentTo.replace("{email}", email)}</span>
      </p>
      <label>
        <FieldCaption required>{copy.label}</FieldCaption>
        <span className={styles.inputControl}>
          <Icon name="lock" size={17} />
          <input
            aria-describedby="verification-email"
            autoComplete="one-time-code"
            className={styles.otpInput}
            inputMode="numeric"
            maxLength={6}
            name="otp"
            placeholder={copy.placeholder}
            pattern="[0-9]{6}"
            required
          />
        </span>
      </label>
      {error && <AuthFeedback tone="error">{error}</AuthFeedback>}
      {status && <AuthFeedback tone="success">{status}</AuthFeedback>}
      <button className={`${workspace.primary} ${styles.action}`} disabled={!hydrated || busy || expired} type="submit">
        {copy.submit}
      </button>
      <button className={`${workspace.secondary} ${styles.action}`} disabled={!hydrated || busy || expired || remaining > 0}
        onClick={() => perform("resend")} type="button">
        {remaining > 0 ? copy.resendIn.replace("{seconds}", String(remaining)) : copy.resend}
      </button>
    </form>
  );
}
