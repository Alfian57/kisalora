"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { AuthFeedback } from "./auth-feedback";
import styles from "./auth.module.css";
import type { AuthFlow } from "./flows";

const auth = createAuthClient();
export function AuthForm({ copy, flow, google, locale }: {
  copy: typeof messages.auth;
  flow: Exclude<AuthFlow, "verify-email">;
  google: boolean;
  locale: Locale;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const redirectError = flow === "reset-password" ? copy.invalidLink : copy.requestFailed;
  const [error, setError] = useState(search.has("error") ? redirectError : "");
  const prefix = `/${locale}`;
  const requestedCallback = search.get("callbackURL");
  const callbackURL = requestedCallback?.startsWith(`${prefix}/`) && !requestedCallback.startsWith("//") && !requestedCallback.includes("\\")
    ? requestedCallback : `${prefix}/studio`;
  const options = { headers: { "x-kisalora-locale": locale } };
  const resetToken = search.get("token");
  const initialRef = search.get("ref")?.trim().toUpperCase() ?? "";
  const [referralCode, setReferralCode] = useState(initialRef);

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
        const trimmedRef = referralCode.trim().toUpperCase();
        const signUpOptions = {
          headers: {
            "x-kisalora-locale": locale,
            ...(trimmedRef ? { "x-kisalora-ref": trimmedRef } : {}),
          },
        };
        const result = await auth.signUp.email({ name, email, password, callbackURL }, signUpOptions);
        if (result.error) notifyError(copy.requestFailed);
        else router.push(`${prefix}/verify-email`);
      } else if (flow === "sign-in") {
        const result = await auth.signIn.email({ email, password, callbackURL }, options);
        if (result.error) {
          if (result.error.code === "EMAIL_NOT_VERIFIED") {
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
          router.push(isAdmin ? `${prefix}/admin` : mustChangePassword ? `${prefix}/studio` : callbackURL);
          router.refresh();
        }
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
    return <AuthFeedback tone="error">{copy.invalidLink}</AuthFeedback>;
  }

  const newPassword = flow === "sign-up" || flow === "reset-password";
  const passwordRequired = flow === "sign-in" || newPassword;

  return (
    <form className={styles.form} onSubmit={submit}>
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
          <FieldCaption>{locale === "id" ? "Kode referral (opsional)" : "Referral code (optional)"}</FieldCaption>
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
      <button className={`${workspace.primary} ${styles.action}`} disabled={busy} type="submit">
        {busy ? copy.working : copy.pages[flow].submit}
      </button>
      {google && (flow === "sign-in" || flow === "sign-up") && (
        <button className={`${workspace.secondary} ${styles.action}`} disabled={busy} onClick={signInWithGoogle} type="button">
          {copy.google}
        </button>
      )}
    </form>
  );
}
