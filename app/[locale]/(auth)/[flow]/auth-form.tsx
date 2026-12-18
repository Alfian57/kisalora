"use client";

import { createAuthClient } from "better-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";
import type { AuthFlow } from "./flows";

const auth = createAuthClient();

export function AuthForm({ copy, flow, google, locale }: {
  copy: typeof messages.auth;
  flow: AuthFlow;
  google: boolean;
  locale: Locale;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(search.has("error") ? copy.invalidLink : "");
  const prefix = `/${locale}`;
  const requestedCallback = search.get("callbackURL");
  const callbackURL = requestedCallback?.startsWith(`${prefix}/`) && !requestedCallback.startsWith("//") && !requestedCallback.includes("\\")
    ? requestedCallback : `${prefix}/studio`;
  const options = { headers: { "x-kisalora-locale": locale } };
  const resetToken = search.get("token");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    setBusy(true);
    setStatus("");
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
          setError(copy.requestFailed);
        } else {
          router.push(`${prefix}/verify-email`);
        }
      } else if (flow === "sign-in") {
        const result = await auth.signIn.email({ email, password, callbackURL }, options);
        if (result.error) {
          setError(result.error.code === "EMAIL_NOT_VERIFIED" ? copy.unverified : copy.invalidSignIn);
        } else {
          router.push(callbackURL);
          router.refresh();
        }
      } else if (flow === "verify-email") {
        const result = await auth.sendVerificationEmail({ email, callbackURL: `${prefix}/sign-in` }, options);
        if (result.error) setError(copy.requestFailed);
        else setStatus(copy.mailSent);
      } else if (flow === "forgot-password") {
        const result = await auth.requestPasswordReset({ email, redirectTo: `${prefix}/reset-password` }, options);
        if (result.error) setError(copy.requestFailed);
        else setStatus(copy.mailSent);
      } else if (resetToken) {
        const result = await auth.resetPassword({ newPassword: password, token: resetToken }, options);
        if (result.error) setError(copy.invalidLink);
        else router.push(`${prefix}/sign-in`);
      }
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setBusy(true);
    setError("");
    try {
      const result = await auth.signIn.social({ provider: "google", callbackURL }, options);
      if (result.error) setError(copy.requestFailed);
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  if (flow === "reset-password" && !resetToken) {
    return <p className={styles.error} role="alert">{copy.invalidLink}</p>;
  }

  const passwordRequired = ["sign-up", "sign-in", "reset-password"].includes(flow);

  return (
    <form className={styles.form} onSubmit={submit}>
      {flow === "sign-up" && (
        <label>{copy.name}<input autoComplete="name" maxLength={120} name="name" required /></label>
      )}
      {flow !== "reset-password" && (
        <label>{copy.email}<input autoComplete="email" maxLength={254} name="email" required type="email" /></label>
      )}
      {passwordRequired && (
        <label>{copy.password}
          <input
            autoComplete={flow === "sign-in" ? "current-password" : "new-password"}
            maxLength={128}
            minLength={flow === "sign-in" ? undefined : 12}
            name="password"
            required
            type="password"
          />
        </label>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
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
