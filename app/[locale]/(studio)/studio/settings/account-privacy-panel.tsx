"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { StudioPagination } from "@/app/studio-pagination";
import { useClientPagination } from "@/app/use-client-pagination";
import styles from "@/app/workspace.module.css";
import type messages from "@/messages/en.json";
import { StudioHubEmpty } from "../hub/studio-hub-ui";
import css from "./settings.module.css";

type PrivacyCopy = typeof messages.accountPrivacy;

type ExportItem = {
  id: string;
  status: string;
  fileName: string | null;
  bytes: number | null;
  createdAt: string;
};

export function AccountPrivacyPanel({
  copy,
  locale,
  initialExports,
  activePaidPlan = null,
  soldListingsCount = 0,
}: {
  copy: PrivacyCopy;
  locale: string;
  initialExports: ExportItem[];
  activePaidPlan?: string | null;
  soldListingsCount?: number;
}) {
  const isId = locale === "id";
  const router = useRouter();
  const t = useTranslations("dialogs");
  const statusLabels: Record<string, string> = isId
    ? { QUEUED: "Antrean", PROCESSING: "Diproses", COMPLETED: "Selesai", FAILED: "Gagal", EXPIRED: "Kedaluwarsa" }
    : { QUEUED: "Queued", PROCESSING: "Processing", COMPLETED: "Completed", FAILED: "Failed", EXPIRED: "Expired" };
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exportsList, setExportsList] = useState<ExportItem[]>(initialExports);
  const pagedExports = useClientPagination(exportsList, 5);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ text: string; tone?: "danger" } | null>(null);

  const [password, setPassword] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [ackSubscriptionCancel, setAckSubscriptionCancel] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [cancellingExportId, setCancellingExportId] = useState<string | null>(null);

  const hasActiveExport = exportsList.some((item) => item.status === "QUEUED" || item.status === "PROCESSING");

  useEffect(() => {
    if (!hasActiveExport) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/v1/account/export", { cache: "no-store" });
        if (!res.ok || !active) return;
        const json = (await res.json()) as { data?: { items?: ExportItem[] } };
        if (active && Array.isArray(json.data?.items)) {
          setExportsList(json.data.items);
        }
      } catch {
        // Keep polling while active exports remain
      }
    };
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasActiveExport]);

  async function handleCancelExport(jobId: string) {
    if (cancellingExportId) return;
    setCancellingExportId(jobId);
    setExportNotice(null);
    try {
      const response = await fetch(`/api/v1/exports/${encodeURIComponent(jobId)}/cancel`, {
        method: "POST",
      });
      if (!response.ok) {
        setExportNotice({ text: copy.errorGeneric, tone: "danger" });
        return;
      }
      setExportsList((prev) =>
        prev.map((item) => (item.id === jobId ? { ...item, status: "EXPIRED" } : item)),
      );
      setExportNotice({ text: copy.exportCancelled });
    } catch {
      setExportNotice({ text: copy.errorGeneric, tone: "danger" });
    } finally {
      setCancellingExportId(null);
    }
  }

  async function handleRequestExport() {
    setExportBusy(true);
    setExportNotice(null);
    try {
      const response = await fetch("/api/v1/account/export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `acct-exp-${crypto.randomUUID()}`,
        },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        setExportNotice({ text: copy.errorGeneric, tone: "danger" });
        return;
      }
      const body = (await response.json()) as { data?: ExportItem };
      if (body.data) {
        setExportsList((prev) => [body.data!, ...prev]);
      }
      setExportNotice({ text: copy.exportRequested });
    } catch {
      setExportNotice({ text: copy.errorGeneric, tone: "danger" });
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDeleteAccount(event: FormEvent) {
    event.preventDefault();
    if (confirmText.trim() !== "DELETE MY ACCOUNT") {
      setDeleteError(copy.confirmPhraseLabel);
      return;
    }
    if (activePaidPlan && !ackSubscriptionCancel) {
      setDeleteError(copy.activeSubscriptionConfirm);
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const response = await fetch("/api/v1/account/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          confirmationText: "DELETE MY ACCOUNT",
          ...(password ? { password } : {}),
          ...(activePaidPlan ? { acknowledgeSubscriptionCancellation: true } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
        setDeleteError(body?.error?.code ? `${copy.errorGeneric} (${body.error.code})` : copy.errorGeneric);
        return;
      }
      router.push(`/${locale}`);
      router.refresh();
    } catch {
      setDeleteError(copy.errorGeneric);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <section className={css.card} aria-labelledby="account-export-heading">
        <div className={css.cardHeader}>
          <div className={css.cardHeaderCopy}>
            <h2 id="account-export-heading" className={css.sectionTitle}>{copy.exportTitle}</h2>
            <p className={css.muted}>{copy.exportDescription}</p>
          </div>
          <button
            type="button"
            className={styles.secondary}
            disabled={exportBusy}
            onClick={() => void handleRequestExport()}
          >
            {copy.exportButton}
          </button>
        </div>

        {exportNotice && (
          <p role="status" className={css.statusNotice} data-tone={exportNotice.tone}>
            {exportNotice.text}
          </p>
        )}

        {exportsList.length > 0 ? (
          <>
            <ul className={css.exportList}>
              {pagedExports.items.map((item) => (
                <li key={item.id} className={css.exportRow}>
                  <div className={css.exportInfo}>
                    <span className={css.exportName}>{item.fileName ?? item.id.slice(0, 8)}</span>
                    <time className={css.exportDate} dateTime={item.createdAt}>
                      {dateFmt.format(new Date(item.createdAt))}
                    </time>
                  </div>
                  <div className={css.exportRight}>
                    <span className={css.exportStatus} data-status={item.status}>
                      {statusLabels[item.status] ?? item.status}
                    </span>
                    {(item.status === "QUEUED" || item.status === "PROCESSING") && (
                      <button
                        type="button"
                        className={styles.secondary}
                        disabled={cancellingExportId === item.id}
                        onClick={() => void handleCancelExport(item.id)}
                      >
                        {copy.cancelExport}
                      </button>
                    )}
                    {item.status === "COMPLETED" && (
                      <a href={`/api/v1/exports/${item.id}/download`} className={styles.secondary}>
                        {copy.exportDownload}
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <StudioPagination
              local
              page={pagedExports.pagination.page}
              totalPages={pagedExports.pagination.totalPages}
              total={pagedExports.pagination.total}
              pageSize={pagedExports.pagination.pageSize}
              itemCount={pagedExports.items.length}
            />
          </>
        ) : (
          <StudioHubEmpty embedded headingLevel={3} icon="download" title={copy.exportEmpty} />
        )}
      </section>

      <section className={`${css.card} ${css.dangerCard}`} aria-labelledby="account-delete-heading">
        <div className={css.cardHeader}>
          <div className={css.cardHeaderCopy}>
            <h2 id="account-delete-heading" className={css.sectionTitle}>{copy.deleteTitle}</h2>
            <p className={css.muted}>{copy.deleteDescription}</p>
          </div>
          <button
            type="button"
            className={styles.danger}
            aria-haspopup="dialog"
            onClick={() => {
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            {copy.deleteButton}
          </button>
        </div>
      </section>

      <StudioActionDialog
        open={deleteOpen}
        busy={deleteBusy}
        title={copy.deleteTitle}
        description={copy.deleteDescription}
        onClose={() => {
          setDeleteOpen(false);
          setPassword("");
          setConfirmText("");
          setAckSubscriptionCancel(false);
          setDeleteError(null);
        }}
      >
        <form onSubmit={handleDeleteAccount} className={css.dialogForm}>
          {activePaidPlan && (
            <p role="status" className={css.statusNotice} data-tone="danger">
              {copy.activeSubscriptionWarning.replace("{plan}", activePaidPlan)}
            </p>
          )}
          {soldListingsCount > 0 && (
            <p role="status" className={css.statusNotice}>
              {copy.soldListingsWarning.replace("{count}", String(soldListingsCount))}
            </p>
          )}
          <label className="studioField">
            <FieldCaption>{copy.passwordLabel}</FieldCaption>
            <PasswordInput
              className={styles.input}
              placeholder={copy.passwordPlaceholder}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              disabled={deleteBusy}
              showLabel={isId ? "Tampilkan kata sandi" : "Show password"}
              hideLabel={isId ? "Sembunyikan kata sandi" : "Hide password"}
            />
          </label>
          <label className="studioField">
            <FieldCaption required>{copy.confirmPhraseLabel}</FieldCaption>
            <input
              className={styles.input}
              type="text"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder={copy.confirmPhrasePlaceholder}
              disabled={deleteBusy}
              required
            />
          </label>
          {activePaidPlan && (
            <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
              <input
                type="checkbox"
                checked={ackSubscriptionCancel}
                disabled={deleteBusy}
                onChange={(e) => setAckSubscriptionCancel(e.target.checked)}
              />
              <span>{copy.activeSubscriptionConfirm}</span>
            </label>
          )}
          {deleteError && <p role="alert" className={dialogStyles.error}>{deleteError}</p>}
          <div className={dialogStyles.actions}>
            <button type="button" className={styles.secondary} disabled={deleteBusy} onClick={() => setDeleteOpen(false)}>
              {t("cancel")}
            </button>
            <button
              type="submit"
              className={`${styles.primary} ${dialogStyles.destructive}`}
              disabled={
                deleteBusy
                || confirmText.trim() !== "DELETE MY ACCOUNT"
                || (Boolean(activePaidPlan) && !ackSubscriptionCancel)
              }
            >
              {deleteBusy ? copy.deleting : copy.deleteButton}
            </button>
          </div>
        </form>
      </StudioActionDialog>
    </>
  );
}
