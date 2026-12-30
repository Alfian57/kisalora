"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { useHydrated } from "@/app/use-hydrated";
import { PasswordInput } from "@/app/password-input";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { AuthFeedback } from "./auth-feedback";
import styles from "./auth.module.css";
import type { AuthFlow } from "./flows";

const auth = createAuthClient();
const PASSWORD_RESET_COOLDOWN_MS = 120_000;

export function AuthForm({ copy, flow, google, locale }: {
  copy: typeof messages.auth;
  flow: Exclude<AuthFlow, "verify-email" | "account-banned">;
  google: boolean;
  locale: Locale;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const redirectError = flow === "reset-password" ? copy.invalidLink : copy.requestFailed;
  const [error, setError] = useState(search.get("error") === "DISPOSABLE_EMAIL_FORBIDDEN" ? copy.accountBan.disposableEmail : search.has("error") ? redirectError : "");
  const prefix = `/${locale}`;
  const requestedCallback = search.get("callbackURL");
  const callbackURL = requestedCallback?.startsWith(`${prefix}/`) && !requestedCallback.startsWith("//") && !requestedCallback.includes("\\")
    ? requestedCallback : `${prefix}/studio`;
  const accessURL = `${prefix}/account-banned?${new URLSearchParams({ callbackURL })}`;
  const options = { headers: { "x-kisalora-locale": locale } };
  const resetToken = search.get("token");
  const initialRef = search.get("ref")?.trim().toUpperCase() ?? "";
  const [referralCode, setReferralCode] = useState(initialRef);
  const [resetDeadline, setResetDeadline] = useState(0);
  const [resetNow, setResetNow] = useState(0);
  const resetRemaining = flow === "forgot-password" ? Math.max(0, Math.ceil((resetDeadline - resetNow) / 1000)) : 0;

  useEffect(() => {
    if (resetRemaining <= 0) return;
    const timer = window.setTimeout(() => setResetNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [resetDeadline, resetNow, resetRemaining]);

  function startResetCooldown(ms: number) {
    const now = Date.now();
    setResetNow(now);
    setResetDeadline(now + ms);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || resetRemaining > 0) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    setBusy(true);
    setError("");
    let navigating = false;

    try {
      if (flow === "sign-up") {
        const name = String(fields.get("name") ?? "").trim();
        if (!name) {
          setError(copy.invalidName);
          return;
        }
        const trimmedRef = referralCode.trim().toUpperCase();
        const signUpOptions = {
          headers: {
            "x-kisalora-locale": locale,
            ...(trimmedRef ? { "x-kisalora-ref": trimmedRef } : {}),
          },
        };
        const result = await auth.signUp.email({ name, email, password, callbackURL }, signUpOptions);
        if (result.error?.code === "DISPOSABLE_EMAIL_FORBIDDEN") setError(copy.accountBan.disposableEmail);
        else if (result.error) notifyError(copy.requestFailed);
        else {
          navigating = true;
          router.push(`${prefix}/verify-email`);
        }
      } else if (flow === "sign-in") {
        let resolvedDestination: string | null = null;
        const result = await auth.signIn.email(
          { email, password, callbackURL },
          {
            ...options,
            onSuccess(ctx) {
              const header = ctx.response.headers.get("x-kisalora-destination");
              if (header && header.startsWith("/") && !header.startsWith("//") && !header.includes("\\")) {
                resolvedDestination = header;
              }
            },
          },
        );
        if (result.error) {
          if (result.error.code === "EMAIL_NOT_VERIFIED") {
            navigating = true;
            router.push(`${prefix}/verify-email`);
          } else {
            setError(copy.invalidSignIn);
          }
        } else {
          const signedInUser = result.data?.user;
          const mustChangePassword = signedInUser !== undefined
            && "mustChangePassword" in signedInUser
            && signedInUser.mustChangePassword === true;
          const isAdmin = signedInUser !== undefined && "role" in signedInUser && signedInUser.role === "admin";
          const destination = resolvedDestination
            ?? (isAdmin ? `${prefix}/admin` : mustChangePassword ? `${prefix}/studio` : accessURL);
          navigating = true;
          window.location.assign(destination);
        }
      } else if (flow === "forgot-password") {
        let retryAfterSeconds: number | null = null;
        const result = await auth.requestPasswordReset(
          { email, redirectTo: `${prefix}/reset-password` },
          {
            ...options,
            onError(ctx) {
              const header = Number(ctx.response.headers.get("Retry-After"));
              if (Number.isFinite(header) && header > 0) retryAfterSeconds = Math.ceil(header);
            },
          },
        );
        if (result.error) {
          if (result.error.status === 429) {
            startResetCooldown((retryAfterSeconds ?? 60) * 1000);
            notifyError(copy.tooManyRequests);
          } else {
            notifyError(copy.requestFailed);
          }
        } else {
          startResetCooldown(PASSWORD_RESET_COOLDOWN_MS);
          notifySuccess(copy.mailSent);
        }
      } else if (resetToken) {
        const result = await auth.resetPassword({ newPassword: password, token: resetToken }, options);
        if (result.error) notifyError(copy.invalidLink);
        else router.push(`${prefix}/sign-in`);
      }
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      if (!navigating) setBusy(false);
    }
  }

  async function signInWithGoogle() {
    if (busy) return;
    setBusy(true);
    setError("");
    let navigating = false;
    try {
      const trimmedRef = referralCode.trim().toUpperCase();
      if (flow === "sign-up" && trimmedRef) {
        await fetch("/api/v1/referrals/stash", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: trimmedRef }),
        }).catch(() => undefined);
      }
      const result = await auth.signIn.social(
        {
          provider: "google",
          callbackURL,
          errorCallbackURL: `${prefix}/${flow}?error=oauth`,
        },
        options,
      );
      if (result.error) notifyError(copy.requestFailed);
      else navigating = true;
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      if (!navigating) setBusy(false);
    }
  }

  if (flow === "reset-password" && !resetToken) {
    return <AuthFeedback tone="error">{copy.invalidLink}</AuthFeedback>;
  }

  const newPassword = flow === "sign-up" || flow === "reset-password";
  const passwordRequired = flow === "sign-in" || newPassword;

  return (
    <form className={styles.form} method="post" onSubmit={submit}>
      {flow === "sign-up" && (
        <label>
          <FieldCaption required>{copy.name}</FieldCaption>
          <span className={styles.inputControl}>
            <Icon name="user" size={17} />
            <input autoComplete="name" maxLength={120} name="name" placeholder={copy.namePlaceholder} required />
          </span>
        </label>
      )}
      {flow !== "reset-password" && (
        <label>
          <FieldCaption required>{copy.email}</FieldCaption>
          <span className={styles.inputControl}>
            <Icon name="mail" size={17} />
            <input
              autoComplete="email"
              key={flow}
              maxLength={254}
              name="email"
              placeholder={copy.emailPlaceholder}
              required
              type="email"
            />
          </span>
        </label>
      )}
      {passwordRequired && (
        <div className={styles.field}>
          <label htmlFor="auth-password"><FieldCaption required>{copy.password}</FieldCaption></label>
          <span className={styles.inputControl}>
            <Icon name="lock" size={17} />
            <PasswordInput
              aria-describedby={newPassword ? "password-hint" : undefined}
              autoComplete={newPassword ? "new-password" : "current-password"}
              hideLabel={copy.hidePassword}
              id="auth-password"
              maxLength={128}
              minLength={newPassword ? 12 : undefined}
              name="password"
              placeholder={newPassword ? copy.newPasswordPlaceholder : copy.passwordPlaceholder}
              required
              showLabel={copy.showPassword}
            />
          </span>
          {flow === "sign-in" && (
            <a className={styles.forgotLink} href={`${prefix}/forgot-password`}>{copy.pages["forgot-password"].title}</a>
          )}
          {newPassword && <p className={styles.hint} id="password-hint">{copy.passwordHint}</p>}
        </div>
      )}
      {flow === "sign-up" && (
        <label>
          <FieldCaption>{locale === "id" ? "Kode referral" : "Referral code"}</FieldCaption>
          <span className={styles.inputControl}>
            <Icon name="star" size={17} />
            <input
              autoComplete="off"
              maxLength={24}
              name="referralCode"
              onChange={(event) => setReferralCode(event.target.value.toUpperCase())}
              placeholder="KISA-7K9M"
              value={referralCode}
            />
          </span>
        </label>
      )}
      {error && <AuthFeedback tone="error">{error}</AuthFeedback>}
      <button className={`${workspace.primary} ${styles.action}`} disabled={!hydrated || busy || resetRemaining > 0} type="submit">
        {busy
          ? copy.working
          : resetRemaining > 0
            ? copy.verification.resendIn.replace("{seconds}", String(resetRemaining))
            : copy.pages[flow].submit}
      </button>
      {google && (flow === "sign-in" || flow === "sign-up") && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", opacity: 0.7, fontSize: "0.82rem" }}>
            <span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.25 }} />
            <span>{copy.orContinueWith}</span>
            <span style={{ flex: 1, height: 1, background: "currentColor", opacity: 0.25 }} />
          </div>
          <button
            className={`${workspace.secondary} ${styles.action}`}
            disabled={!hydrated || busy}
            onClick={signInWithGoogle}
            type="button"
            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "0.55rem" }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
              <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
            </svg>
            <span>{flow === "sign-up" ? copy.googleSignUp : copy.google}</span>
          </button>
        </>
      )}
    </form>
  );
}
