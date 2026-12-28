"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { AdminProviderSnapshot } from "@/modules/admin/ai-providers";
import { AdminApiError, adminRequest } from "../admin-api";
import { AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";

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

  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [priority, setPriority] = useState("10");
  const [makeActive, setMakeActive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [rotatingKeyId, setRotatingKeyId] = useState<string | null>(null);
  const [rotateSecret, setRotateSecret] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState("");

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
        setRotatingKeyId(null);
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
      setConfirmDeleteId(null);
      notifySuccess(isId ? "Kredensial dihapus." : "Credential deleted.");
      await onUpdated();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        onReauthRequired(() => removeKey(keyId));
        return;
      }
      notifyError(isId ? "Gagal menghapus kredensial." : "Failed to delete credential.");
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
    <section className={workspace.panel} style={{ padding: "1.1rem", display: "grid", gap: "1rem" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
        <div>
          <h3 className={workspace.cardTitle} style={{ margin: 0 }}>
            {isVertex
              ? (isId ? "Kredensial GCP Vertex AI (DB Terenkripsi + Server ADC/WIF)" : "Vertex AI Credentials (Encrypted DB Pool + Server ADC/WIF)")
              : (isId ? "Pool API Key Terenkripsi (Sticky-Until-Error)" : "Encrypted API Key Pool (Sticky-Until-Error)")}
          </h3>
          <p className={styles.muted} style={{ margin: "0.2rem 0 0" }}>
            {isVertex
              ? (isId
                  ? "Unggah JSON Service Account / WIF (dienkripsi AES-256-GCM, diproses 100% di memori) atau gunakan ADC/WIF server."
                  : "Upload GCP Service Account / WIF JSON (AES-256-GCM encrypted, processed 100% in-memory) or rely on server ADC/WIF.")
              : (isId
                  ? "Secret lengkap tidak pernah dikirim ulang ke browser; key aktif dipakai terus hingga error lalu berpindah ke cadangan."
                  : "Raw secrets are never returned to the browser; active primary key stays sticky until failover.")}
          </p>
        </div>
        <AdminStatus tone={hasEnvFallback ? "success" : "neutral"}>
          {isVertex
            ? (adcHint?.configured
                ? `Server ADC/WIF: ${adcHint.source}`
                : (isId ? "Server ADC tidak terdeteksi" : "No server ADC detected"))
            : (hasEnvFallback
                ? (isId ? "Env fallback tersedia" : "Env fallback set")
                : (isId ? "Hanya DB pool" : "DB pool only"))}
        </AdminStatus>
      </header>

      <form onSubmit={handleAddForm} style={{ display: "grid", gap: "0.7rem", padding: "0.85rem", borderRadius: 10, border: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.65rem" }}>
          <label>
            <FieldCaption required>{isId ? "Label Kredensial" : "Credential Label"}</FieldCaption>
            <input required minLength={2} maxLength={80} disabled={adding} placeholder={isVertex ? "Vertex Prod SA #1" : "Primary Production Key"} value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label>
            <FieldCaption>{isId ? "Prioritas (kecil = utama)" : "Priority (lower = first)"}</FieldCaption>
            <input type="number" min={0} max={1000} disabled={adding} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </label>
          <label className={styles.checkbox} style={{ alignSelf: "end", paddingBottom: "0.45rem" }}>
            <input type="checkbox" checked={makeActive} disabled={adding} onChange={(e) => setMakeActive(e.target.checked)} />
            {isId ? "Jadikan key aktif utama" : "Set as active primary"}
          </label>
        </div>

        {isVertex ? (
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <label>
              <FieldCaption>{isId ? "Unggah file JSON Service Account / WIF" : "Upload Service Account / WIF .json file"}</FieldCaption>
              <input type="file" accept=".json,application/json" disabled={adding} onChange={(e) => void handleJsonFile(e)} />
            </label>
            <label>
              <FieldCaption required>{isId ? "Atau tempel JSON kredensial GCP" : "Or paste GCP credential JSON"}</FieldCaption>
              <textarea
                rows={4}
                required
                disabled={adding}
                autoComplete="off"
                spellCheck={false}
                placeholder='{"type":"service_account","project_id":"...","private_key":"-----BEGIN PRIVATE KEY-----...","client_email":"..."}'
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <label>
            <FieldCaption required>API Key</FieldCaption>
            <input
              type="password"
              required
              minLength={16}
              maxLength={512}
              autoComplete="off"
              disabled={adding}
              placeholder={provider === "elevenlabs" ? "sk_..." : "sk-..."}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
        )}

        {error && <p className={styles.error} role="alert" style={{ margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="submit" className={workspace.primary} disabled={adding || !label.trim() || !secret.trim()}>
            <Icon name="plus" size={14} />
            {adding ? (isId ? "Menyimpan..." : "Adding...") : (isId ? "Tambah Kredensial Terenkripsi" : "Add Encrypted Credential")}
          </button>
        </div>
      </form>

      {keys.length === 0 ? (
        <p className={styles.muted} style={{ margin: 0 }}>
          {isId ? "Belum ada kredensial tersimpan di DB untuk provider ini." : "No encrypted credentials stored in DB for this provider yet."}
        </p>
      ) : (
        <div style={{ display: "grid", gap: "0.65rem" }}>
          {keys.map((item) => {
            const busy = busyKeyId === item.id;
            const inCooldown = Boolean(item.cooldownUntil && new Date(item.cooldownUntil).getTime() > Date.now());
            return (
              <article key={item.id} style={{ padding: "0.85rem", borderRadius: 10, border: "1px solid rgba(255,255,255,0.08)", display: "grid", gap: "0.55rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div>
                    <strong>{item.label}</strong>{" "}
                    <code style={{ opacity: 0.85 }}>{item.keyPrefix}</code>
                    <div className={styles.muted} style={{ fontSize: "0.8rem" }}>
                      {isId ? "Prioritas" : "Priority"} {item.priority}
                      {item.credentialMetadata.projectId ? ` · Project: ${item.credentialMetadata.projectId}` : ""}
                      {item.cachedRemainingCredits !== null ? ` · ${item.cachedRemainingCredits.toLocaleString()} cr` : ""}
                      {item.lastUsedAt ? ` · ${isId ? "Dipakai" : "Used"} ${formatAppDateTime(item.lastUsedAt, isId ? "id" : "en")}` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {item.isActivePointer && <AdminStatus tone="success">{isId ? "Aktif Utama" : "Primary Active"}</AdminStatus>}
                    {!item.isActivePointer && item.enabled && <AdminStatus tone="neutral">{isId ? "Cadangan" : "Backup"}</AdminStatus>}
                    {!item.enabled && <AdminStatus tone="danger">{isId ? "Nonaktif" : "Disabled"}</AdminStatus>}
                    {inCooldown && <AdminStatus tone="warning">Cooldown</AdminStatus>}
                    {item.consecutiveErrors > 0 && <AdminStatus tone="danger">{item.consecutiveErrors} err</AdminStatus>}
                  </div>
                </div>

                {item.lastErrorMessage && (
                  <small style={{ color: "#E28A72" }}>
                    {item.lastErrorCode ?? "ERROR"}: {item.lastErrorMessage}
                  </small>
                )}

                {rotatingKeyId === item.id && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type={isVertex ? "text" : "password"}
                      autoComplete="off"
                      placeholder={isVertex ? (isId ? "Tempel JSON baru..." : "Paste rotated JSON...") : (isId ? "Tempel API key baru..." : "Paste rotated API key...")}
                      value={rotateSecret}
                      onChange={(e) => setRotateSecret(e.target.value)}
                      style={{ flex: "1 1 220px" }}
                    />
                    <button type="button" className={workspace.primary} disabled={busy || !rotateSecret.trim()} onClick={() => void mutateKey(item.id, { secret: rotateSecret.trim() }, isId ? "Kredensial dirotasi." : "Credential rotated.")}>
                      {isId ? "Simpan Rotasi" : "Save Rotation"}
                    </button>
                    <button type="button" className={workspace.secondary} onClick={() => { setRotatingKeyId(null); setRotateSecret(""); }}>
                      {isId ? "Batal" : "Cancel"}
                    </button>
                  </div>
                )}

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void checkKey(item.id)}>
                    <Icon name="refresh" size={13} />{isId ? "Cek Kesehatan" : "Check Health"}
                  </button>
                  {!item.isActivePointer && item.enabled && (
                    <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void mutateKey(item.id, { makeActive: true }, isId ? "Dipilih sebagai utama." : "Set as primary active.")}>
                      {isId ? "Jadikan Utama" : "Set Primary"}
                    </button>
                  )}
                  <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void mutateKey(item.id, { enabled: !item.enabled }, item.enabled ? (isId ? "Kredensial dinonaktifkan." : "Credential disabled.") : (isId ? "Kredensial diaktifkan." : "Credential enabled."))}>
                    {item.enabled ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                  </button>
                  {(inCooldown || item.consecutiveErrors > 0) && (
                    <button type="button" className={workspace.secondary} disabled={busy} onClick={() => void mutateKey(item.id, { clearCooldown: true }, isId ? "Cooldown & error direset." : "Cooldown & error count reset.")}>
                      {isId ? "Reset Cooldown" : "Reset Cooldown"}
                    </button>
                  )}
                  <button type="button" className={workspace.secondary} disabled={busy} onClick={() => { setRotatingKeyId(item.id); setRotateSecret(""); }}>
                    {isId ? "Rotasi" : "Rotate"}
                  </button>
                  {confirmDeleteId === item.id ? (
                    <>
                      <button type="button" className={workspace.primary} disabled={busy} onClick={() => void removeKey(item.id)}>
                        {isId ? "Konfirmasi Hapus" : "Confirm Delete"}
                      </button>
                      <button type="button" className={workspace.secondary} disabled={busy} onClick={() => setConfirmDeleteId(null)}>
                        {isId ? "Batal" : "Cancel"}
                      </button>
                    </>
                  ) : (
                    <button type="button" className={workspace.secondary} disabled={busy} onClick={() => setConfirmDeleteId(item.id)}>
                      <Icon name="trash" size={13} />{isId ? "Hapus" : "Delete"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
