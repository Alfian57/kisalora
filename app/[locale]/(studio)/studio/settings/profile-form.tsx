"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { hasLocale } from "next-intl";
import { routing, type Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import styles from "@/app/workspace.module.css";

export function ProfileForm({ account, copy, locale }: {
  account: { name: string; locale: string };
  copy: typeof messages.studio;
  locale: Locale;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("");
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const nextLocale = fields.get("locale");
    if (!name || typeof nextLocale !== "string" || !hasLocale(routing.locales, nextLocale)) {
      setError(copy.validation);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, locale: nextLocale }),
      });
      if (!response.ok) {
        setError(response.status === 401 ? copy.unauthenticated : copy.unavailable);
      } else if (nextLocale !== locale) {
        router.replace(`/${nextLocale}/studio/settings`);
      } else {
        setStatus(copy.saved);
        router.refresh();
      }
    } catch {
      setError(copy.unavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <label><FieldCaption required>{copy.profileName}</FieldCaption>
        <input defaultValue={account.name} maxLength={120} name="name" placeholder={copy.profileNamePlaceholder} required />
      </label>
      <label><FieldCaption required>{copy.locale}</FieldCaption>
        <select defaultValue={account.locale} name="locale" required>
          <option value="en">{copy.english}</option>
          <option value="id">{copy.indonesian}</option>
        </select>
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <button className={styles.primary} disabled={busy} type="submit">{busy ? copy.working : copy.save}</button>
    </form>
  );
}
