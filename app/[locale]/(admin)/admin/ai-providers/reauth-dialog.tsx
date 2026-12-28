"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { AdminApiError, adminRequest } from "../admin-api";
import styles from "../admin.module.css";

const reauthResponseSchema = z.object({
  verified: z.boolean(),
  ttlSeconds: z.number(),
});

export function ReauthDialog({
  open,
  isId,
  onClose,
  onVerified,
}: {
  open: boolean;
  isId: boolean;
  onClose: () => void;
  onVerified: (ttlSeconds: number) => void;
}) {
  if (!open) return null;
  return <ReauthDialogContent isId={isId} onClose={onClose} onVerified={onVerified} />;
}

function ReauthDialogContent({
  isId,
  onClose,
  onVerified,
}: {
  isId: boolean;
  onClose: () => void;
  onVerified: (ttlSeconds: number) => void;
}) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [busy, onClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await adminRequest(
        "/api/v1/admin/reauth",
        {
          method: "POST",
          body: JSON.stringify({ password }),
        },
        reauthResponseSchema,
      );
      setPassword("");
      onVerified(result.ttlSeconds);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "RATE_LIMITED") {
        setError(
          isId
            ? "Terlalu banyak percobaan verifikasi. Coba lagi beberapa menit lagi."
            : "Too many verification attempts. Please wait a few minutes.",
        );
      } else {
        setError(
          isId
            ? "Kata sandi admin tidak valid atau verifikasi ulang gagal."
            : "Invalid admin password or re-authentication failed.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 70,
        background: "rgba(9, 13, 11, 0.78)",
        display: "grid",
        placeItems: "center",
        padding: "1rem",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        className={workspace.panel}
        onSubmit={handleSubmit}
        style={{ width: "min(440px, 100%)", padding: "1.25rem", display: "grid", gap: "0.9rem" }}
      >
        <header style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
          <Icon name="lock" size={18} />
          <h2 id={titleId} className={workspace.cardTitle} style={{ margin: 0 }}>
            {isId ? "Konfirmasi Kata Sandi Admin" : "Confirm Admin Password"}
          </h2>
        </header>
        <p className={styles.muted} style={{ margin: 0 }}>
          {isId
            ? "Mengubah kredensial AI, endpoint provider, atau batas anggaran memerlukan verifikasi ulang admin (berlaku 15 menit)."
            : "Modifying AI credentials, provider endpoints, or budget limits requires admin step-up verification (valid for 15 minutes)."}
        </p>
        <label style={{ display: "grid", gap: "0.35rem" }}>
          <FieldCaption required>{isId ? "Kata sandi akun admin" : "Admin account password"}</FieldCaption>
          <input
            ref={inputRef}
            type="password"
            name="adminReauthPassword"
            autoComplete="current-password"
            required
            disabled={busy}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className={styles.error} role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={onClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button type="submit" className={workspace.primary} disabled={busy || !password}>
            <Icon name="check" size={15} />
            {busy ? (isId ? "Memverifikasi..." : "Verifying...") : (isId ? "Buka Akses Sensitif" : "Unlock Sensitive Controls")}
          </button>
        </div>
      </form>
    </div>
  );
}
