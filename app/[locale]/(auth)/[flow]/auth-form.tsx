"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "./auth.module.css";
import type { AuthFlow } from "./flows";

const auth = createAuthClient();
const verificationEmailStorageKey = "kisalora:verification-email";

function rememberVerificationEmail(email: string) {
  try {
    window.sessionStorage.setItem(verificationEmailStorageKey, email);
  } catch {
    return;
  }
}

export function AuthForm({ copy, flow, google, locale }: {
  copy: typeof messages.auth;
  flow: AuthFlow;
  google: boolean;
  locale: Locale;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(search.has("error") ? copy.invalidLink : "");
  const [verificationEmail, setVerificationEmail] = useState("");
  const prefix = `/${locale}`;
  const requestedCallback = search.get("callbackURL");
  const callbackURL = requestedCallback?.startsWith(`${prefix}/`) && !requestedCallback.startsWith("//") && !requestedCallback.includes("\\")
    ? requestedCallback : `${prefix}/studio`;
  const options = { headers: { "x-kisalora-locale": locale } };
  const resetToken = search.get("token");

  useEffect(() => {
    if (flow !== "verify-email") return;
    let timer: number | undefined;
    try {
      const savedEmail = window.sessionStorage.getItem(verificationEmailStorageKey);
      if (!savedEmail) return;
      timer = window.setTimeout(() => setVerificationEmail(savedEmail), 0);
      window.sessionStorage.removeItem(verificationEmailStorageKey);
    } catch {
      return;
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [flow]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    setBusy(true);
    setError("");

    try {
      if (flow === "sign-up") {
        const name = String(fields.get("name") ?? "").trim();
        if (!name) {
          setError(copy.invalidName);
          return;
        }
        const result = await auth.signUp.email({ name, email, password, callbackURL }, options);
        if (result.error) {
          if (result.error.code === "EMAIL_NOT_VERIFIED") {
            rememberVerificationEmail(email);
            router.push(`${prefix}/verify-email`);
          } else {
            notifyError(copy.requestFailed);
          }
        } else {
          rememberVerificationEmail(email);
          router.push(`${prefix}/verify-email`);
        }
      } else if (flow === "sign-in") {
        const result = await auth.signIn.email({ email, password, callbackURL }, options);
        if (result.error) {
          if (result.error.code === "EMAIL_NOT_VERIFIED") {
            rememberVerificationEmail(email);
            router.push(`${prefix}/verify-email`);
          } else {
            notifyError(copy.invalidSignIn);
          }
        } else {
          const signedInUser = result.data?.user;
          const mustChangePassword = signedInUser !== undefined
            && "mustChangePassword" in signedInUser
            && signedInUser.mustChangePassword === true;
          router.push(mustChangePassword ? `${prefix}/change-password` : callbackURL);
          router.refresh();
        }
      } else if (flow === "verify-email") {
        const result = await auth.sendVerificationEmail({ email, callbackURL: `${prefix}/sign-in` }, options);
        if (result.error) notifyError(copy.requestFailed);
        else notifySuccess(copy.mailSent);
      } else if (flow === "forgot-password") {
        const result = await auth.requestPasswordReset({ email, redirectTo: `${prefix}/reset-password` }, options);
        if (result.error) notifyError(copy.requestFailed);
        else notifySuccess(copy.mailSent);
      } else if (resetToken) {
        const result = await auth.resetPassword({ newPassword: password, token: resetToken }, options);
        if (result.error) notifyError(copy.invalidLink);
        else router.push(`${prefix}/sign-in`);
      }
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setBusy(true);
    setError("");
    try {
      const result = await auth.signIn.social({ provider: "google", callbackURL }, options);
      if (result.error) notifyError(copy.requestFailed);
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  if (flow === "reset-password" && !resetToken) {
    return <p className={styles.error} role="alert">{copy.invalidLink}</p>;
  }

  const newPassword = flow === "sign-up" || flow === "reset-password";
  const passwordRequired = flow === "sign-in" || newPassword;

  return (
    <form className={styles.form} onSubmit={submit}>
      {flow === "sign-up" && (
        <label><FieldCaption required>{copy.name}</FieldCaption><input autoComplete="name" maxLength={120} name="name" placeholder={copy.namePlaceholder} required /></label>
      )}
      {flow !== "reset-password" && (
        <label><FieldCaption required>{copy.email}</FieldCaption>
          <input
            autoComplete="email"
            key={flow}
            maxLength={254}
            name="email"
            onChange={flow === "verify-email" ? (event) => setVerificationEmail(event.currentTarget.value) : undefined}
            placeholder={copy.emailPlaceholder}
            required
            type="email"
            value={flow === "verify-email" ? verificationEmail : undefined}
          />
        </label>
      )}
      {passwordRequired && (
        <div className={styles.field}>
          <div className={styles.fieldHeader}>
            <label htmlFor="auth-password"><FieldCaption required>{copy.password}</FieldCaption></label>
            {flow === "sign-in" && (
              <a href={`${prefix}/forgot-password`}>{copy.pages["forgot-password"].title}</a>
            )}
          </div>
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
          {newPassword && <p className={styles.hint} id="password-hint">{copy.passwordHint}</p>}
        </div>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button className={styles.primary} disabled={busy} type="submit">
        {busy ? copy.working : copy.pages[flow].submit}
      </button>
      {google && (flow === "sign-in" || flow === "sign-up") && (
        <button className={styles.secondary} disabled={busy} onClick={signInWithGoogle} type="button">
          {copy.google}
        </button>
      )}
    </form>
  );
}
