"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type messages from "@/messages/en.json";
import styles from "@/app/workspace.module.css";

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
}: {
  copy: PrivacyCopy;
  locale: string;
  initialExports: ExportItem[];
}) {
  const router = useRouter();
  const [exportsList, setExportsList] = useState<ExportItem[]>(initialExports);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleRequestExport() {
    setExportBusy(true);
    setExportMessage(null);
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
        setExportMessage(copy.errorGeneric);
        return;
      }
      const body = (await response.json()) as { data?: ExportItem };
      if (body.data) {
        setExportsList((prev) => [body.data!, ...prev]);
      }
      setExportMessage(copy.exportRequested);
    } catch {
      setExportMessage(copy.errorGeneric);
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDeleteAccount(event: React.FormEvent) {
    event.preventDefault();
    if (confirmText.trim() !== "DELETE MY ACCOUNT") {
      setDeleteError(copy.confirmPhraseLabel);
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
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <section className={styles.panel} aria-labelledby="account-export-heading" style={{ display: "grid", gap: "0.75rem" }}>
        <h2 id="account-export-heading" style={{ margin: 0, fontSize: "1.05rem" }}>{copy.exportTitle}</h2>
        <p style={{ margin: 0, opacity: 0.82, fontSize: "0.88rem" }}>{copy.exportDescription}</p>
        <div>
          <button type="button" className={styles.secondary} disabled={exportBusy} onClick={() => void handleRequestExport()}>
            {copy.exportButton}
          </button>
        </div>
        {exportMessage ? <p role="status" style={{ margin: 0, fontSize: "0.86rem" }}>{exportMessage}</p> : null}
        {exportsList.length > 0 ? (
          <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "grid", gap: "0.4rem", fontSize: "0.86rem" }}>
            {exportsList.map((item) => (
              <li key={item.id} style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
                <span>{item.fileName ?? item.id.slice(0, 8)} · <strong>{item.status}</strong></span>
                {item.status === "COMPLETED" && (
                  <a href={`/api/v1/exports/${item.id}/download`} className={styles.secondary}>
                    {copy.exportDownload}
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p style={{ margin: 0, opacity: 0.7, fontSize: "0.84rem" }}>{copy.exportEmpty}</p>
        )}
      </section>

      <section
        className={styles.panel}
        aria-labelledby="account-delete-heading"
        style={{ display: "grid", gap: "0.75rem", borderColor: "rgba(220, 76, 76, 0.4)" }}
      >
        <h2 id="account-delete-heading" style={{ margin: 0, fontSize: "1.05rem" }}>{copy.deleteTitle}</h2>
        <p style={{ margin: 0, opacity: 0.82, fontSize: "0.88rem" }}>{copy.deleteDescription}</p>
        <form onSubmit={handleDeleteAccount} style={{ display: "grid", gap: "0.65rem", maxWidth: "24rem" }}>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.passwordLabel}</span>
            <input
              type="password"
              className={styles.input}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
            />
          </label>
          <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
            <span>{copy.confirmPhraseLabel}</span>
            <input
              type="text"
              className={styles.input}
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder={copy.confirmPhrasePlaceholder}
            />
          </label>
          {deleteError ? <p role="alert" style={{ margin: 0, color: "#e06c75", fontSize: "0.85rem" }}>{deleteError}</p> : null}
          <div>
            <button
              type="submit"
              className={styles.secondary}
              disabled={deleteBusy || confirmText.trim() !== "DELETE MY ACCOUNT"}
              style={{ borderColor: "rgba(220, 76, 76, 0.65)" }}
            >
              {deleteBusy ? copy.deleting : copy.deleteButton}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
