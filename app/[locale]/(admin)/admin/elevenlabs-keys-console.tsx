"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminHeading, AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

export type ElevenLabsKeyRow = {
  id: string;
  label: string;
  keyPrefix: string;
  priority: number;
  enabled: boolean;
  isActivePointer: boolean;
  consecutiveErrors: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
  lastUsedAt: string | null;
  cachedCharacterCount: number | null;
  cachedCreditLimit: number | null;
  cachedRemainingCredits: number | null;
  cachedTier: string | null;
  cachedNextResetAt: string | null;
  creditsCheckedAt: string | null;
  createdAt: string;
};

const creditCheckSchema = z.object({
  id: z.string(),
  cachedCharacterCount: z.number().nullable(),
  cachedCreditLimit: z.number().nullable(),
  cachedRemainingCredits: z.number().nullable(),
  cachedTier: z.string().nullable(),
  cachedNextResetAt: z.string().nullable(),
  creditsCheckedAt: z.string().nullable(),
  lastErrorCode: z.string().nullable(),
  lastErrorMessage: z.string().nullable(),
});

export function ElevenLabsKeysConsole({
  initialKeys,
  locale,
  title,
  description,
}: {
  initialKeys: ElevenLabsKeyRow[];
  locale: string;
  title: string;
  description: string;
}) {
  const isId = locale === "id";
  const router = useRouter();
  const [keys, setKeys] = useState<ElevenLabsKeyRow[]>(initialKeys);
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [priority, setPriority] = useState("100");
  const [busy, setBusy] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function reloadKeys() {
    const res = await fetch("/api/v1/admin/elevenlabs-keys", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as { data?: { items: ElevenLabsKeyRow[] } };
    if (json.data?.items) setKeys(json.data.items);
  }

  async function addKey(event: FormEvent) {
    event.preventDefault();
    if (busy || !label.trim() || apiKey.trim().length < 10) return;
    setBusy(true);
    setError("");
    try {
      await adminRequest(
        "/api/v1/admin/elevenlabs-keys",
        {
          method: "POST",
          body: JSON.stringify({
            label: label.trim(),
            apiKey: apiKey.trim(),
            priority: Number(priority) || 100,
            enabled: true,
          }),
        },
        z.unknown(),
      );
      setLabel("");
      setApiKey("");
      await reloadKeys();
      notifySuccess(isId ? "API Key ElevenLabs berhasil disimpan terenkripsi." : "ElevenLabs API key saved securely.");
      router.refresh();
    } catch {
      const msg = isId ? "Gagal menyimpan API Key ElevenLabs." : "Failed to save ElevenLabs API key.";
      setError(msg);
      notifyError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function checkCredits(keyId: string) {
    if (checkingId) return;
    setCheckingId(keyId);
    try {
      const res = await adminRequest(
        `/api/v1/admin/elevenlabs-keys/${keyId}/check-credits`,
        { method: "POST" },
        creditCheckSchema,
      );
      setKeys((prev) =>
        prev.map((k) =>
          k.id === keyId
            ? {
                ...k,
                cachedCharacterCount: res.cachedCharacterCount,
                cachedCreditLimit: res.cachedCreditLimit,
                cachedRemainingCredits: res.cachedRemainingCredits,
                cachedTier: res.cachedTier,
                cachedNextResetAt: res.cachedNextResetAt,
                creditsCheckedAt: res.creditsCheckedAt,
                lastErrorCode: res.lastErrorCode,
                lastErrorMessage: res.lastErrorMessage,
              }
            : k,
        ),
      );
      const remaining = res.cachedRemainingCredits ?? 0;
      notifySuccess(
        isId
          ? `Sisa kredit: ${remaining.toLocaleString("id-ID")} karakter${res.cachedTier ? ` (${res.cachedTier})` : ""}.`
          : `Remaining credits: ${remaining.toLocaleString("en-US")} chars${res.cachedTier ? ` (${res.cachedTier})` : ""}.`,
      );
    } catch {
      notifyError(isId ? "Gagal mengecek kredit ElevenLabs untuk kunci ini." : "Failed to check ElevenLabs credits for this key.");
    } finally {
      setCheckingId(null);
    }
  }

  async function patchKey(keyId: string, payload: Record<string, unknown>, successMsg: string) {
    try {
      await adminRequest(`/api/v1/admin/elevenlabs-keys/${keyId}`, { method: "PATCH", body: JSON.stringify(payload) }, z.unknown());
      await reloadKeys();
      notifySuccess(successMsg);
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal memperbarui API Key." : "Failed to update API key.");
    }
  }

  async function removeKey(keyId: string) {
    try {
      await adminRequest(`/api/v1/admin/elevenlabs-keys/${keyId}`, { method: "DELETE" }, z.unknown());
      setKeys((prev) => prev.filter((k) => k.id !== keyId));
      notifySuccess(isId ? "API Key dihapus." : "API key deleted.");
      router.refresh();
    } catch {
      notifyError(isId ? "Gagal menghapus API Key." : "Failed to delete API key.");
    }
  }

  const fmtLocale = isId ? "id" : "en";

  return (
    <div className={styles.pageStack}>
      <AdminHeading icon="sliders" title={title} description={description} />

      <form className={`${workspace.panel} ${styles.adminForm}`} onSubmit={addKey} aria-busy={busy}>
        <h2 className={styles.sectionTitle}>{isId ? "Tambah API Key ElevenLabs Baru" : "Add ElevenLabs API Key"}</h2>
        <p className={styles.muted} style={{ margin: 0 }}>
          {isId
            ? "Mode Sticky-Until-Error aktif: sistem hanya memakai 1 kunci aktif sampai error, tanpa ping latar belakang ke kunci cadangan."
            : "Sticky-Until-Error failover: the pool exclusively uses the active key until it errors, with zero background pings to standby keys."}
        </p>
        <div className={styles.adminFormGrid}>
          <label>
            <FieldCaption required>{isId ? "Label Kunci" : "Key Label"}</FieldCaption>
            <input required minLength={2} maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Primary Account A" />
          </label>
          <label>
            <FieldCaption required>{isId ? "API Key ElevenLabs" : "ElevenLabs API Key"}</FieldCaption>
            <input required type="password" minLength={10} maxLength={256} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk_..." />
          </label>
          <label>
            <FieldCaption>{isId ? "Prioritas (kecil = utama)" : "Priority (lower = first)"}</FieldCaption>
            <input type="number" min={0} max={10000} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </label>
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.formActions}>
          <button type="submit" className={workspace.primary} disabled={busy}>
            <Icon name="plus" size={15} />
            {busy ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan API Key" : "Save API Key")}
          </button>
        </div>
      </form>

      {keys.length === 0 ? (
        <AdminEmpty icon="sliders" title={isId ? "Belum ada API Key ElevenLabs" : "No ElevenLabs API keys configured yet"} />
      ) : (
        <div className={styles.modelList}>
          {keys.map((k) => {
            const derivedStatus = !k.enabled ? "DISABLED" : k.consecutiveErrors > 0 ? "ERROR" : "ACTIVE";
            const tone = derivedStatus === "ACTIVE" ? "success" : derivedStatus === "DISABLED" ? "neutral" : "danger";
            return (
              <article key={k.id} className={`${workspace.panel} ${styles.voucherCard}`}>
                <header className={styles.voucherHeader}>
                  <div className={styles.voucherIdentity}>
                    <h3 className={styles.voucherCodeTitle}>
                      <span className={styles.voucherCodeMono}>{k.keyPrefix}••••</span>
                      <span>{k.label}</span>
                      {k.isActivePointer && <AdminStatus tone="success">{isId ? "Aktif Dipakai" : "Active Sticky"}</AdminStatus>}
                    </h3>
                    <p className={styles.muted} style={{ margin: 0 }}>
                      {isId ? "Prioritas" : "Priority"} #{k.priority}
                      {k.cachedTier ? ` · ${k.cachedTier}` : ""}
                    </p>
                  </div>
                  <div className={styles.voucherHeaderActions}>
                    <AdminStatus tone={tone}>{derivedStatus}</AdminStatus>
                    <button
                      type="button"
                      className={workspace.primary}
                      disabled={checkingId === k.id}
                      onClick={() => void checkCredits(k.id)}
                    >
                      <Icon name="refresh" size={14} />
                      {checkingId === k.id
                        ? (isId ? "Mengecek..." : "Checking...")
                        : (isId ? "Cek Kredit" : "Check Credits")}
                    </button>
                    {!k.isActivePointer && k.enabled && (
                      <button
                        type="button"
                        className={workspace.secondary}
                        onClick={() => void patchKey(k.id, { makeActive: true }, isId ? "Dipilih sebagai kunci aktif." : "Set as active sticky key.")}
                      >
                        {isId ? "Jadikan Aktif" : "Make Active"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={workspace.secondary}
                      onClick={() => void patchKey(k.id, { enabled: !k.enabled }, isId ? "Status diperbarui." : "Key toggled.")}
                    >
                      {k.enabled ? (isId ? "Nonaktifkan" : "Disable") : (isId ? "Aktifkan" : "Enable")}
                    </button>
                    <button type="button" className={workspace.secondary} onClick={() => void removeKey(k.id)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </header>

                <dl className={styles.voucherStatsGrid}>
                  <div>
                    <dt>{isId ? "Sisa Kredit ElevenLabs" : "Remaining ElevenLabs Credits"}</dt>
                    <dd>
                      {k.cachedRemainingCredits !== null
                        ? `${k.cachedRemainingCredits.toLocaleString(isId ? "id-ID" : "en-US")} / ${(k.cachedCreditLimit ?? 0).toLocaleString(isId ? "id-ID" : "en-US")}`
                        : (isId ? "Belum dicek" : "Not checked yet")}
                    </dd>
                  </div>
                  <div>
                    <dt>{isId ? "Terakhir Dicek" : "Last Checked"}</dt>
                    <dd>{k.creditsCheckedAt ? formatAppDateTime(k.creditsCheckedAt, fmtLocale) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{isId ? "Terakhir Dipakai" : "Last Used"}</dt>
                    <dd>{k.lastUsedAt ? formatAppDateTime(k.lastUsedAt, fmtLocale) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{isId ? "Error Terakhir" : "Last Error"}</dt>
                    <dd>{k.lastErrorCode ? `${k.lastErrorCode} (${k.consecutiveErrors}×)` : "—"}</dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
