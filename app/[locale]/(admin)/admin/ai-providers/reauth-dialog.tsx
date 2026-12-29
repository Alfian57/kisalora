"use client";

import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { StudioActionDialog } from "@/app/studio-action-dialog";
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
  description,
  allowSessionVerification = false,
}: {
  open: boolean;
  isId: boolean;
  onClose: () => void;
  onVerified: (ttlSeconds: number) => void;
  description?: string;
  allowSessionVerification?: boolean;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function handleClose() {
    if (busy) return;
    setPassword("");
    setError("");
    onClose();
  }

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
          body: JSON.stringify(password ? { password } : {}),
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
    <StudioActionDialog
      open={open}
      busy={busy}
      title={isId ? "Konfirmasi Kata Sandi Admin" : "Confirm Admin Password"}
      description={description ?? (
        isId
          ? "Mengubah kredensial AI, endpoint provider, atau batas anggaran memerlukan verifikasi ulang admin (berlaku 15 menit)."
          : "Modifying AI credentials, provider endpoints, or budget limits requires admin step-up verification (valid for 15 minutes)."
      )}
      onClose={handleClose}
    >
      <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={handleSubmit} aria-busy={busy}>
        <label>
          <FieldCaption required={!allowSessionVerification}>{isId ? "Kata sandi akun admin" : "Admin account password"}</FieldCaption>
          <PasswordInput
            autoFocus
            name="adminReauthPassword"
            autoComplete="current-password"
            placeholder={isId ? "Masukkan kata sandi akun" : "Enter account password"}
            showLabel={isId ? "Tampilkan kata sandi" : "Show password"}
            hideLabel={isId ? "Sembunyikan kata sandi" : "Hide password"}
            required={!allowSessionVerification}
            disabled={busy}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <div className={styles.formActions}>
          <button type="button" className={workspace.secondary} disabled={busy} onClick={handleClose}>
            {isId ? "Batal" : "Cancel"}
          </button>
          <button type="submit" className={workspace.primary} disabled={busy || (!allowSessionVerification && !password)}>
            <Icon name="check" size={15} />
            {busy
              ? (isId ? "Memverifikasi..." : "Verifying...")
              : (isId ? "Buka Akses Sensitif" : "Unlock Sensitive Controls")}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
