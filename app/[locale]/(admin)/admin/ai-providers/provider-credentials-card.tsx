"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { z } from "zod";
import { ConfirmationDialog } from "@/app/confirmation-button";
import { FieldCaption } from "@/app/form-fields";
import { PasswordInput } from "@/app/password-input";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import dialogStyles from "@/app/dialog.module.css";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { AdminProviderSnapshot } from "@/modules/admin/ai-providers";
import { AdminApiError, adminRequest } from "../admin-api";
import { AdminEmpty, AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";

type CredentialItem = AdminProviderSnapshot["keys"][number];

export function ProviderCredentialsCard({
  snapshot,
  isId,
  onUpdated,
  onReauthRequired,
}: {
  snapshot: AdminProviderSnapshot;
  isId: boolean;
  onUpdated: () => Promise<void>;
  onReauthRequired: (retry: () => Promise<void>) => void;
}) {
  const { provider, keys, hasEnvFallback, adcHint } = snapshot;
  const isVertex = provider === "vertex";

  const [addOpen, setAddOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [priority, setPriority] = useState("10");
  const [makeActive, setMakeActive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [rotatingKey, setRotatingKey] = useState<CredentialItem | null>(null);
  const [rotateSecret, setRotateSecret] = useState("");
  const [deletingKey, setDeletingKey] = useState<CredentialItem | null>(null);

  const showSecretLabel = isId ? "Tampilkan secret" : "Show secret";
  const hideSecretLabel = isId ? "Sembunyikan secret" : "Hide secret";

  async function handleJsonFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 65_536) {
      setError(isId ? "Ukuran file JSON maksimal 64 KB." : "JSON credential file must be <= 64 KB.");
      return;
    }
    const text = await file.text();
    setSecret(text);
    if (!label.trim()) setLabel(file.name.replace(/\.json$/i, "").slice(0, 60));
    setError("");
  }

  async function submitAdd() {
    setAdding(true);
    setError("");
    try {
      await adminRequest(
        `/api/v1/admin/ai-providers/${provider}/keys`,
        {
          method: "POST",
          body: JSON.stringify({
            label: label.trim(),
            secret: secret.trim(),
            priority: Number(priority) || 10,
            makeActive,
          }),
        },
        z.unknown(),
      );
      setLabel("");
      setSecret("");
      setPriority("10");
      setMakeActive(false);
      setAddOpen(false);
      notifySuccess(isId ? "Kredensial terenkripsi berhasil ditambahkan." : "Encrypted credential added.");
      await onUpdated();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        onReauthRequired(submitAdd);
        return;
      }
      setError(
        err instanceof AdminApiError
          ? err.message
          : (isId ? "Kredensial tidak valid atau gagal disimpan." : "Invalid credential or save failed."),
      );
    } finally {
      setAdding(false);
    }
  }

  async function handleAddForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (adding) return;
    await submitAdd();
  }

  async function mutateKey(keyId: string, payload: Record<string, unknown>, successMsg: string) {
    setBusyKeyId(keyId);
    try {
      await adminRequest(
        `/api/v1/admin/ai-providers/${provider}/keys/${keyId}`,
        { method: "PATCH", body: JSON.stringify(payload) },
        z.unknown(),
      );
      if (payload.secret) {
        setRotatingKey(null);
        setRotateSecret("");
      }
      notifySuccess(successMsg);
      await onUpdated();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        onReauthRequired(() => mutateKey(keyId, payload, successMsg));
        return;
      }
      notifyError(isId ? "Gagal memperbarui kredensial." : "Failed to update credential.");
    } finally {
      setBusyKeyId(null);
    }
  }

  async function removeKey(keyId: string) {
    setBusyKeyId(keyId);
    try {
      await adminRequest(
        `/api/v1/admin/ai-providers/${provider}/keys/${keyId}`,
        { method: "DELETE" },
        z.unknown(),
      );
      setDeletingKey(null);
      notifySuccess(isId ? "Kredensial dihapus." : "Credential deleted.");
      await onUpdated();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        setDeletingKey(null);
        onReauthRequired(async () => {
          const msg = await removeKey(keyId);
          if (msg) notifyError(msg);
        });
        return;
      }
      return isId ? "Gagal menghapus kredensial." : "Failed to delete credential.";
    } finally {
      setBusyKeyId(null);
    }
  }

  async function checkKey(keyId: string) {
    setBusyKeyId(keyId);
    try {
      const res = await adminRequest(
        `/api/v1/admin/ai-providers/${provider}/keys/${keyId}/check`,
        { method: "POST" },
        z.object({ ok: z.boolean(), status: z.string(), errorMessage: z.string().nullable().optional() }),
      );
      if (res.ok) {
        notifySuccess(isId ? `Kredensial sehat (${res.status}).` : `Credential healthy (${res.status}).`);
      } else {
        notifyError(res.errorMessage || `Check failed (${res.status})`);
      }
      await onUpdated();
    } catch {
      notifyError(isId ? "Gagal memeriksa kredensial." : "Credential check failed.");
    } finally {
      setBusyKeyId(null);
    }
  }

  return (
    <section className={`${workspace.panel} ${styles.panelCard}`}>
      <header className={styles.aiCardHeader}>
        <div className={styles.aiCardIntro}>
          <h3 className={styles.aiCardTitle}>
            <Icon name="lock" size={17} />
            <span>
              {isVertex
                ? (isId ? "Kredensial GCP Vertex AI" : "Vertex AI Credentials")
                : (isId ? "Pool API Key Terenkripsi" : "Encrypted API Key Pool")}
            </span>
          </h3>
          <p className={styles.cardSubtext}>
            {isVertex
              ? (isId
                  ? "JSON Service Account / WIF terenkripsi AES-256-GCM atau ADC/WIF server."
                  : "AES-256-GCM encrypted GCP Service Account / WIF JSON or server ADC/WIF.")
              : (isId
                  ? "Secret disimpan terenkripsi; key aktif dipakai terus hingga failover otomatis."
                  : "Raw secrets are encrypted at rest; primary active key stays sticky until failover.")}
          </p>
        </div>
        <div className={styles.aiCardActions}>
          <AdminStatus tone={isVertex ? (hasEnvFallback ? "success" : "neutral") : (keys.length > 0 ? "success" : "neutral")}>
            {isVertex
              ? (adcHint?.configured
                  ? `Server ADC/WIF: ${adcHint.source}`
                  : (isId ? "Server ADC tidak terdeteksi" : "No server ADC"))
              : (isId ? "Pool DB terenkripsi" : "Encrypted DB pool")}
          </AdminStatus>
          <button
            type="button"
            className={`${workspace.primary} ${styles.aiActionBtn}`}
            onClick={() => {
              setError("");
              setAddOpen(true);
            }}
          >
            <Icon name="plus" size={15} />
            {isId ? "Tambah Kredensial" : "Add Credential"}
          </button>
        </div>
      </header>

      {keys.length === 0 ? (
        <AdminEmpty
          icon="lock"
          compact
          title={
            isId
              ? "Belum ada kredensial tersimpan di DB untuk provider ini."
              : "No encrypted credentials stored in DB for this provider yet."
          }
        />
      ) : (
        <div className={styles.credList}>
          {keys.map((item) => {
            const busy = busyKeyId === item.id;
            const inCooldown = Boolean(item.cooldownUntil && new Date(item.cooldownUntil).getTime() > Date.now());
            return (
              <article key={item.id} className={styles.credCard}>
                <div className={styles.credCardHead}>
                  <div>
                    <div className={styles.credCardTitle}>
                      <strong>{item.label}</strong>
                      <code className={styles.tableMono}>{item.keyPrefix}</code>
                    </div>
                    <p className={styles.cardSubtext}>
                      {isId ? "Prioritas" : "Priority"} {item.priority}
                      {item.credentialMetadata.projectId ? ` · Project: ${item.credentialMetadata.projectId}` : ""}
                      {provider === "nexabot" && item.cachedTier
                        ? ` · ${item.cachedTier}`
                        : item.cachedRemainingCredits !== null
                          ? ` · ${item.cachedRemainingCredits.toLocaleString()} cr`
                          : ""}
                      {item.lastUsedAt ? ` · ${isId ? "Dipakai" : "Used"} ${formatAppDateTime(item.lastUsedAt, isId ? "id" : "en")}` : ""}
                    </p>
                  </div>
                  <div className={styles.statusGroup}>
                    {item.isActivePointer && <AdminStatus tone="success">{isId ? "Aktif Utama" : "Primary Active"}</AdminStatus>}
                    {!item.isActivePointer && item.enabled && <AdminStatus tone="neutral">{isId ? "Cadangan" : "Backup"}</AdminStatus>}
                    {!item.enabled && <AdminStatus tone="danger">{isId ? "Nonaktif" : "Disabled"}</AdminStatus>}
                    {inCooldown && <AdminStatus tone="warning">Cooldown</AdminStatus>}
                    {item.consecutiveErrors > 0 && <AdminStatus tone="danger">{item.consecutiveErrors} err</AdminStatus>}
                  </div>
                </div>

                {item.lastErrorMessage && (
                  <p className={`${styles.credErrorText} ${styles.cardTitleReset}`}>
                    {item.lastErrorCode ?? "ERROR"}: {item.lastErrorMessage}
                  </p>
                )}

                <div className={styles.credCardActions}>
                  <button type="button" className={`${workspace.secondary} ${styles.credActionBtn}`} disabled={busy} onClick={() => void checkKey(item.id)}>
                    <Icon name="refresh" size={14} />{isId ? "Cek Kesehatan" : "Check Health"}
                  </button>
                  {!item.isActivePointer && item.enabled && (
                    <button
                      type="button"
                      className={`${workspace.secondary} ${styles.credActionBtn}`}
                      disabled={busy}
                      onClick={() => void mutateKey(item.id, { makeActive: true }, isId ? "Dipilih sebagai utama." : "Set as primary active.")}
                    >
                      {isId ? "Jadikan Utama" : "Set Primary"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${workspace.secondary} ${styles.credActionBtn}`}
                    disabled={busy}
                    onClick={() =>
                      void mutateKey(
                        item.id,
                        { enabled: !item.enabled },
                        item.enabled
                          ? (isId ? "Kredensial dinonaktifkan." : "Credential disabled.")
                          : (isId ? "Kredensial diaktifkan." : "Credential enabled."),
                      )
                    }
                  >
                    {item.enabled ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                  </button>
                  {(inCooldown || item.consecutiveErrors > 0) && (
                    <button
                      type="button"
                      className={`${workspace.secondary} ${styles.credActionBtn}`}
                      disabled={busy}
                      onClick={() => void mutateKey(item.id, { clearCooldown: true }, isId ? "Cooldown & error direset." : "Cooldown & error count reset.")}
                    >
                      {isId ? "Reset Cooldown" : "Reset Cooldown"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${workspace.secondary} ${styles.credActionBtn}`}
                    disabled={busy}
                    onClick={() => {
                      setRotatingKey(item);
                      setRotateSecret("");
                    }}
                  >
                    <Icon name="edit" size={14} />
                    {isId ? "Rotasi" : "Rotate"}
                  </button>
                  <Tooltip content={isId ? "Hapus kredensial" : "Delete credential"} side="top">
                    <button
                      type="button"
                      className={`${styles.iconActionBtn} ${styles.credDeleteBtn}`}
                      data-tone="danger"
                      aria-label={`${isId ? "Hapus" : "Delete"} ${item.label}`}
                      disabled={busy}
                      onClick={() => setDeletingKey(item)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </Tooltip>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <StudioActionDialog
        open={addOpen}
        wide
        busy={adding}
        title={isId ? "Tambah Kredensial Terenkripsi" : "Add Encrypted Credential"}
        description={
          isVertex
            ? (isId ? "Unggah atau tempel JSON Service Account / WIF untuk Vertex AI." : "Upload or paste a GCP Service Account / WIF JSON credential.")
            : (isId ? "Tambahkan API key baru ke pool terenkripsi provider." : "Add a new encrypted API key to this provider pool.")
        }
        onClose={() => setAddOpen(false)}
      >
        <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={handleAddForm} aria-busy={adding}>
          <div className={dialogStyles.cols2}>
            <label>
              <FieldCaption required>{isId ? "Label Kredensial" : "Credential Label"}</FieldCaption>
              <input
                required
                minLength={2}
                maxLength={80}
                disabled={adding}
                placeholder={isVertex ? "Vertex Prod SA #1" : "Primary Production Key"}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label>
              <FieldCaption>{isId ? "Prioritas (kecil = utama)" : "Priority (lower = first)"}</FieldCaption>
              <input
                placeholder="10"
                type="number"
                min={0}
                max={1000}
                disabled={adding}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </label>
          </div>

          {isVertex ? (
            <>
              <label>
                <FieldCaption>{isId ? "Unggah file JSON Service Account / WIF" : "Upload Service Account / WIF .json"}</FieldCaption>
                <input
                  type="file"
                  className={styles.fileInput}
                  accept=".json,application/json"
                  disabled={adding}
                  onChange={(e) => void handleJsonFile(e)}
                />
              </label>
              <label>
                <FieldCaption required>{isId ? "JSON Kredensial GCP" : "GCP Credential JSON"}</FieldCaption>
                <textarea
                  rows={5}
                  required
                  disabled={adding}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder='{"type":"service_account","project_id":"...","private_key":"-----BEGIN PRIVATE KEY-----...","client_email":"..."}'
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </label>
            </>
          ) : (
            <label>
              <FieldCaption required>API Key</FieldCaption>
              <PasswordInput
                required
                minLength={16}
                maxLength={512}
                autoComplete="off"
                disabled={adding}
                placeholder={provider === "nexabot" ? "nxb_..." : "sk_..."}
                showLabel={showSecretLabel}
                hideLabel={hideSecretLabel}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
          )}

          <label className={styles.checkbox}>
            <input type="checkbox" checked={makeActive} disabled={adding} onChange={(e) => setMakeActive(e.target.checked)} />
            {isId ? "Jadikan key aktif utama" : "Set as active primary"}
          </label>

          {error && <p className={styles.error} role="alert">{error}</p>}

          <div className={styles.formActions}>
            <button type="button" className={workspace.secondary} disabled={adding} onClick={() => setAddOpen(false)}>
              {isId ? "Batal" : "Cancel"}
            </button>
            <button type="submit" className={workspace.primary} disabled={adding || !label.trim() || !secret.trim()}>
              <Icon name="plus" size={14} />
              {adding ? (isId ? "Menyimpan..." : "Adding...") : (isId ? "Simpan Kredensial" : "Save Credential")}
            </button>
          </div>
        </form>
      </StudioActionDialog>

      <StudioActionDialog
        open={Boolean(rotatingKey)}
        wide={isVertex}
        busy={Boolean(rotatingKey && busyKeyId === rotatingKey.id)}
        title={rotatingKey ? `${isId ? "Rotasi Kredensial" : "Rotate Credential"} · ${rotatingKey.label}` : ""}
        onClose={() => {
          setRotatingKey(null);
          setRotateSecret("");
        }}
      >
        {rotatingKey && (
          <form
            className={`${styles.adminForm} ${styles.dialogForm}`}
            onSubmit={(e) => {
              e.preventDefault();
              if (!rotateSecret.trim()) return;
              void mutateKey(
                rotatingKey.id,
                { secret: rotateSecret.trim() },
                isId ? "Kredensial dirotasi." : "Credential rotated.",
              );
            }}
          >
            <label>
              <FieldCaption required>{isVertex ? (isId ? "JSON Kredensial Baru" : "New Credential JSON") : (isId ? "API Key Baru" : "New API Key")}</FieldCaption>
              {isVertex ? (
                <textarea
                  rows={5}
                  required
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={isId ? "Tempel JSON Service Account baru..." : "Paste rotated Service Account JSON..."}
                  value={rotateSecret}
                  onChange={(e) => setRotateSecret(e.target.value)}
                />
              ) : (
                <PasswordInput
                  required
                  minLength={16}
                  maxLength={512}
                  autoComplete="off"
                  placeholder={isId ? "Tempel API key baru..." : "Paste rotated API key..."}
                  showLabel={showSecretLabel}
                  hideLabel={hideSecretLabel}
                  value={rotateSecret}
                  onChange={(e) => setRotateSecret(e.target.value)}
                />
              )}
            </label>
            <div className={styles.formActions}>
              <button
                type="button"
                className={workspace.secondary}
                disabled={busyKeyId === rotatingKey.id}
                onClick={() => {
                  setRotatingKey(null);
                  setRotateSecret("");
                }}
              >
                {isId ? "Batal" : "Cancel"}
              </button>
              <button
                type="submit"
                className={workspace.primary}
                disabled={busyKeyId === rotatingKey.id || !rotateSecret.trim()}
              >
                <Icon name="save" size={14} />
                {isId ? "Simpan Rotasi" : "Save Rotation"}
              </button>
            </div>
          </form>
        )}
      </StudioActionDialog>

      {deletingKey && (
        <ConfirmationDialog
          title={isId ? "Hapus Kredensial" : "Delete Credential"}
          label={isId ? "Hapus" : "Delete"}
          destructive
          message={
            isId
              ? `Hapus kredensial "${deletingKey.label}" (${deletingKey.keyPrefix}) dari pool terenkripsi?`
              : `Delete credential "${deletingKey.label}" (${deletingKey.keyPrefix}) from the encrypted pool?`
          }
          onConfirm={() => removeKey(deletingKey.id)}
          onClose={() => setDeletingKey(null)}
        />
      )}
    </section>
  );
}
