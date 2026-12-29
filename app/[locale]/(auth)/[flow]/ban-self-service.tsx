"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import type { Locale } from "@/i18n/routing";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { AuthFeedback } from "./auth-feedback";
import styles from "./auth.module.css";

type BanCopy = typeof messages.auth.accountBan;

type ExportItem = {
  id: string;
  status: string;
  expiresAt: string | null;
};

export function BanSelfService({ copy, locale, disabled }: { copy: BanCopy; locale: Locale; disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [exportsList, setExportsList] = useState<ExportItem[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/account/export", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { items?: ExportItem[] } } | null) => {
        if (active && Array.isArray(json?.data?.items)) {
          setExportsList(json.data.items);
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const readyExport = exportsList.find(
    (item) => item.status === "COMPLETED" && (!item.expiresAt || new Date(item.expiresAt) > new Date()),
  );

  async function cancelSub() {
    setBusy("cancel");
    setNotice("");
    setError("");
    try {
      const res = await fetch("/api/v1/billing/cancel", { method: "POST" });
      if (!res.ok) {
        setError(copy.requestFailed);
        return;
      }
      setNotice(copy.subscriptionCancelled);
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function openPortal() {
    setBusy("portal");
    setNotice("");
    setError("");
    try {
      const res = await fetch("/api/v1/billing/portal", { method: "POST" });
      if (!res.ok) {
        setError(copy.requestFailed);
        return;
      }
      const json = (await res.json()) as { data?: { url?: string } };
      if (json.data?.url) window.location.assign(json.data.url);
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function queueExport() {
    setBusy("export");
    setNotice("");
    setError("");
    try {
      const res = await fetch("/api/v1/account/export", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) {
        setError(copy.requestFailed);
        return;
      }
      setNotice(copy.exportQueued);
      const listRes = await fetch("/api/v1/account/export", { cache: "no-store" });
      if (listRes.ok) {
        const json = (await listRes.json()) as { data?: { items?: ExportItem[] } };
        if (Array.isArray(json.data?.items)) setExportsList(json.data.items);
      }
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function submitDelete(event: FormEvent) {
    event.preventDefault();
    if (phrase.trim() !== "DELETE MY ACCOUNT") return;
    setBusy("delete");
    setNotice("");
    setError("");
    try {
      const res = await fetch("/api/v1/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmationText: "DELETE MY ACCOUNT",
          ...(password ? { password } : {}),
          acknowledgeSubscriptionCancellation: true,
        }),
      });
      if (!res.ok) {
        setError(copy.requestFailed);
        return;
      }
      router.replace(`/${locale}/sign-in`);
      router.refresh();
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  const locked = disabled || Boolean(busy);

  return (
    <section className={styles.banSummary} aria-label={copy.selfServiceTitle}>
      <h2>{copy.selfServiceTitle}</h2>
      <p className={styles.hint}>{copy.selfServiceHint}</p>
      {notice && <AuthFeedback tone="success">{notice}</AuthFeedback>}
      {error && <AuthFeedback tone="error">{error}</AuthFeedback>}
      <div className={styles.form}>
        <button className={`${workspace.secondary} ${styles.action}`} type="button" disabled={locked} onClick={() => void cancelSub()}>
          {copy.cancelSubscription}
        </button>
        <button className={`${workspace.secondary} ${styles.action}`} type="button" disabled={locked} onClick={() => void openPortal()}>
          {copy.openBillingPortal}
        </button>
        <button className={`${workspace.secondary} ${styles.action}`} type="button" disabled={locked} onClick={() => void queueExport()}>
          {copy.requestDataExport}
        </button>
        {readyExport && (
          <a className={`${workspace.primary} ${styles.action}`} href={`/api/v1/exports/${readyExport.id}/download`}>
            {copy.downloadExport}
          </a>
        )}
        {!deleteOpen ? (
          <button className={`${workspace.danger} ${styles.action}`} type="button" disabled={locked} onClick={() => setDeleteOpen(true)}>
            {copy.deleteAccount}
          </button>
        ) : (
          <form className={styles.form} onSubmit={(e) => void submitDelete(e)}>
            <p className={styles.hint}>{copy.deleteConfirmPrompt}</p>
            <label>
              <FieldCaption>{copy.deletePasswordLabel}</FieldCaption>
              <input type="password" value={password} disabled={locked} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label>
              <FieldCaption required>{copy.deletePhraseLabel}</FieldCaption>
              <input required value={phrase} disabled={locked} placeholder="DELETE MY ACCOUNT" onChange={(e) => setPhrase(e.target.value)} />
            </label>
            <button
              className={`${workspace.danger} ${styles.action}`}
              type="submit"
              disabled={locked || phrase.trim() !== "DELETE MY ACCOUNT"}
            >
              {copy.deleteSubmit}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
