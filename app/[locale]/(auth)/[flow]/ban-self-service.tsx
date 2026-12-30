"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import type { Locale } from "@/i18n/routing";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { AuthFeedback } from "./auth-feedback";
import styles from "./auth.module.css";

type BanCopy = typeof messages.auth.accountBan;

type ExportItem = {
  id: string;
  status: string;
  expiresAt: string | null;
};

type ApiErrorBody = {
  error?: { code?: string };
};

export function BanSelfService({
  copy,
  dialogCopy,
  locale,
  disabled,
  canCancelSubscription,
  canOpenBillingPortal,
  refreshTick,
}: {
  copy: BanCopy;
  dialogCopy: { cancel: string; close: string };
  locale: Locale;
  disabled: boolean;
  canCancelSubscription: boolean;
  canOpenBillingPortal: boolean;
  refreshTick: number;
}) {
  const router = useRouter();
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const watchedExportIdRef = useRef<string | null>(null);
  const [busy, setBusy] = useState("");
  const [cancelledLocally, setCancelledLocally] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [exportsList, setExportsList] = useState<ExportItem[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");

  const fetchExports = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/account/export", { cache: "no-store" });
      if (!res.ok) return null;
      const json = (await res.json()) as { data?: { items?: ExportItem[] } };
      return Array.isArray(json.data?.items) ? json.data.items : null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchExports().then((items) => {
      if (active && items) setExportsList(items);
    });
    return () => { active = false; };
  }, [fetchExports, refreshTick]);

  const pendingExport = exportsList.find(
    (item) => item.status === "QUEUED" || item.status === "PROCESSING",
  );
  const pendingExportId = pendingExport?.id ?? null;

  useEffect(() => {
    if (!pendingExportId) return;
    let active = true;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (attempts > 60) {
        window.clearInterval(timer);
        return;
      }
      void fetchExports().then((items) => {
        if (!active || !items) return;
        setExportsList(items);
        const watchedId = watchedExportIdRef.current;
        if (watchedId) {
          const matched = items.find((entry) => entry.id === watchedId);
          if (matched?.status === "COMPLETED") {
            watchedExportIdRef.current = null;
            notifySuccess(copy.exportReady);
          } else if (matched?.status === "FAILED" || matched?.status === "CANCELLED") {
            watchedExportIdRef.current = null;
            notifyError(copy.exportFailed);
          }
        }
      });
    }, 1200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [copy.exportFailed, copy.exportReady, fetchExports, pendingExportId]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (deleteOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [deleteOpen]);

  const readyExport = exportsList.find(
    (item) => item.status === "COMPLETED" && (!item.expiresAt || new Date(item.expiresAt) > new Date()),
  );

  async function cancelSub() {
    setBusy("cancel");
    try {
      const res = await fetch("/api/v1/billing/cancel", { method: "POST" });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as ApiErrorBody | null;
        const code = json?.error?.code;
        notifyError(code === "SUBSCRIPTION_INACTIVE" ? copy.noActiveSubscription : copy.requestFailed);
        return;
      }
      setCancelledLocally(true);
      notifySuccess(copy.subscriptionCancelled);
      router.refresh();
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function openPortal() {
    setBusy("portal");
    try {
      const res = await fetch("/api/v1/billing/portal", {
        method: "POST",
        headers: { "x-kisalora-locale": locale },
      });
      const json = (await res.json().catch(() => null)) as (ApiErrorBody & { data?: { checkoutUrl?: string } }) | null;
      if (!res.ok) {
        notifyError(json?.error?.code === "NOT_FOUND" ? copy.noBillingPortal : copy.requestFailed);
        return;
      }
      const portalUrl = json?.data?.checkoutUrl;
      if (portalUrl) {
        window.location.assign(portalUrl);
      } else {
        notifyError(copy.requestFailed);
      }
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function queueExport() {
    setBusy("export");
    try {
      const res = await fetch("/api/v1/account/export", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      if (!res.ok) {
        notifyError(copy.requestFailed);
        return;
      }
      const created = (await res.json().catch(() => null)) as { data?: ExportItem } | null;
      if (created?.data?.id) {
        watchedExportIdRef.current = created.data.id;
        setExportsList((prev) => [created.data!, ...prev.filter((item) => item.id !== created.data!.id)]);
      }
      notifySuccess(copy.exportQueued);
      const items = await fetchExports();
      if (items) {
        setExportsList(items);
        if (created?.data?.id) {
          const matched = items.find((entry) => entry.id === created.data!.id);
          if (matched?.status === "COMPLETED") {
            watchedExportIdRef.current = null;
            notifySuccess(copy.exportReady);
          }
        }
      }
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  async function submitDelete(event: FormEvent) {
    event.preventDefault();
    if (phrase.trim() !== "DELETE MY ACCOUNT" || busy) return;
    setBusy("delete");
    setDeleteError("");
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
        setDeleteError(copy.requestFailed);
        return;
      }
      setDeleteOpen(false);
      router.replace(`/${locale}/sign-in`);
      router.refresh();
    } catch {
      setDeleteError(copy.requestFailed);
    } finally {
      setBusy("");
    }
  }

  function closeDeleteDialog() {
    if (busy === "delete") return;
    setDeleteOpen(false);
    setDeleteError("");
    setPassword("");
    setPhrase("");
  }

  const locked = disabled || Boolean(busy);
  const showCancelButton = canCancelSubscription && !cancelledLocally;

  return (
    <section className={styles.banCard} aria-label={copy.selfServiceTitle}>
      <div className={styles.banCardHead}>
        <Icon name="wallet" size={16} />
        <h2>{copy.selfServiceTitle}</h2>
      </div>
      <p className={styles.banHint}>{copy.selfServiceHint}</p>

      <div className={styles.banServiceGrid}>
        {showCancelButton && (
          <button className={styles.banServiceBtn} type="button" disabled={locked} onClick={() => void cancelSub()}>
            <Icon name="close" size={14} />
            <span>{copy.cancelSubscription}</span>
          </button>
        )}
        {canOpenBillingPortal && (
          <button className={styles.banServiceBtn} type="button" disabled={locked} onClick={() => void openPortal()}>
            <Icon name="wallet" size={14} />
            <span>{copy.openBillingPortal}</span>
          </button>
        )}
        <button
          className={styles.banServiceBtn}
          type="button"
          disabled={locked || Boolean(pendingExport)}
          onClick={() => void queueExport()}
        >
          <Icon name={pendingExport ? "clock" : "download"} size={14} />
          <span>{pendingExport ? copy.exportPreparing : copy.requestDataExport}</span>
        </button>
        <button
          className={styles.banServiceDanger}
          type="button"
          disabled={locked}
          onClick={() => {
            setDeleteError("");
            setDeleteOpen(true);
          }}
        >
          <Icon name="trash" size={14} />
          <span>{copy.deleteAccount}</span>
        </button>
      </div>

      {readyExport && (
        <a
          className={styles.banPrimary}
          download
          href={`/api/v1/exports/${readyExport.id}/download`}
        >
          <Icon name="download" size={15} />
          <span>{copy.downloadExport}</span>
        </a>
      )}

      <dialog
        ref={deleteDialogRef}
        className={styles.banDialog}
        aria-labelledby="ban-delete-title"
        onClose={() => setDeleteOpen(false)}
        onCancel={(event) => {
          if (busy === "delete") event.preventDefault();
        }}
      >
        <header className={styles.banDialogHead}>
          <div className={styles.banDialogTitleRow}>
            <Icon name="warning" size={17} />
            <h2 id="ban-delete-title">{copy.deleteAccount}</h2>
          </div>
          <button
            type="button"
            className={styles.banDialogClose}
            aria-label={dialogCopy.close}
            disabled={busy === "delete"}
            onClick={closeDeleteDialog}
          >
            <Icon name="close" size={16} />
          </button>
        </header>
        <p className={styles.banHint}>{copy.deleteConfirmPrompt}</p>
        {deleteError && <AuthFeedback tone="error">{deleteError}</AuthFeedback>}
        <form className={styles.banDialogForm} onSubmit={(e) => void submitDelete(e)}>
          <label className={styles.banField}>
            <FieldCaption>{copy.deletePasswordLabel}</FieldCaption>
            <input
              type="password"
              value={password}
              disabled={locked}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className={styles.banField}>
            <FieldCaption required>{copy.deletePhraseLabel}</FieldCaption>
            <input
              required
              value={phrase}
              disabled={locked}
              placeholder="DELETE MY ACCOUNT"
              onChange={(e) => setPhrase(e.target.value)}
            />
          </label>
          <div className={styles.banDialogActions}>
            <button
              className={styles.banSecondary}
              type="button"
              disabled={busy === "delete"}
              onClick={closeDeleteDialog}
            >
              {dialogCopy.cancel}
            </button>
            <button
              className={styles.banDangerBtn}
              type="submit"
              disabled={locked || phrase.trim() !== "DELETE MY ACCOUNT"}
            >
              <Icon name="trash" size={14} />
              <span>{copy.deleteSubmit}</span>
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
