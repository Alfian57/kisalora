"use client";

import { useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { formatAppDateTime } from "@/lib/time/jakarta";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { AdminProviderSnapshot } from "@/modules/admin/ai-providers";
import { AdminApiError, adminRequest } from "../admin-api";
import { providerHealthLabel } from "../admin-enum-labels";
import { AdminStatus } from "../admin-ui";
import styles from "../admin.module.css";

const VERTEX_LOCATIONS = [
  "global", "us-central1", "us-east4", "us-west1",
  "asia-southeast1", "asia-northeast1", "europe-west1", "europe-west4",
] as const;

const VERTEX_VIDEO_LOCATIONS = [
  "us-central1", "us-east4", "asia-southeast1", "asia-northeast1", "europe-west4",
] as const;

const ALIBABA_REGIONS = ["ap-southeast-1", "us-east-1", "eu-central-1"] as const;
const ELEVENLABS_RESIDENCIES = ["global", "eu", "in"] as const;
type NexabotPlanMode = "auto" | "credits" | "api_unlimited" | "muse_api_unlimited";

function microToUsdInput(val: number | null): string {
  if (val === null || val <= 0) return "";
  return String(Number((val / 1_000_000).toFixed(4)));
}

function usdInputToMicro(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 1_000_000);
}

export function ProviderSettingsCard({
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
  const { provider, config } = snapshot;
  const ec = config.endpointConfig;

  const [enabled, setEnabled] = useState(config.enabled);
  const [authMode, setAuthMode] = useState<"auto" | "db_pool" | "adc_env">(ec.authMode ?? "auto");
  const [projectId, setProjectId] = useState(ec.projectId ?? "");
  const [location, setLocation] = useState(ec.location ?? "global");
  const [videoLocation, setVideoLocation] = useState(ec.videoLocation ?? "us-central1");
  const [videoStorageUri, setVideoStorageUri] = useState(ec.videoStorageUri ?? "");
  const [alibabaRegion, setAlibabaRegion] = useState(ec.region ?? "ap-southeast-1");
  const [endpointMode, setEndpointMode] = useState<"dashscope_intl" | "workspace_maas">(
    ec.endpointMode ?? "dashscope_intl",
  );
  const [workspaceId, setWorkspaceId] = useState(ec.workspaceId ?? "");
  const [dataResidency, setDataResidency] = useState<"global" | "eu" | "in">(ec.dataResidency ?? "global");
  const [webhookEnabled, setWebhookEnabled] = useState(Boolean(ec.webhookEnabled));
  const [nexabotPlanMode, setNexabotPlanMode] = useState<NexabotPlanMode>(
    ec.nexabotPlanMode ?? "auto",
  );
  const [maxJobUsd, setMaxJobUsd] = useState(microToUsdInput(config.maxJobMicroUsd));
  const [dailyUsd, setDailyUsd] = useState(microToUsdInput(config.dailyBudgetMicroUsd));
  const [monthlyUsd, setMonthlyUsd] = useState(microToUsdInput(config.monthlyBudgetMicroUsd));
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");

  async function toggleEnabledImmediately(nextEnabled: boolean) {
    if (toggling || saving) return;
    setToggling(true);
    setError("");
    const previous = enabled;
    setEnabled(nextEnabled);
    try {
      await adminRequest(
        `/api/v1/admin/ai-providers/${provider}`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: nextEnabled }),
        },
        z.unknown(),
      );
      notifySuccess(
        nextEnabled
          ? (isId ? `${snapshot.displayName} diaktifkan kembali.` : `${snapshot.displayName} enabled.`)
          : (isId ? `${snapshot.displayName} dinonaktifkan. Model pengguna langsung menyesuaikan.` : `${snapshot.displayName} disabled. User models adjusted immediately.`),
      );
      await onUpdated();
    } catch (err) {
      setEnabled(previous);
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        onReauthRequired(() => toggleEnabledImmediately(nextEnabled));
        return;
      }
      setError(
        err instanceof AdminApiError
          ? err.message
          : (isId ? "Gagal mengubah status provider." : "Failed to toggle provider status."),
      );
    } finally {
      setToggling(false);
    }
  }

  const kindParts = [
    snapshot.models.byKind.image > 0 ? `${snapshot.models.byKind.image} ${isId ? "Gambar" : "Image"}` : "",
    snapshot.models.byKind.video > 0 ? `${snapshot.models.byKind.video} Video` : "",
    snapshot.models.byKind.llm > 0 ? `${snapshot.models.byKind.llm} LLM` : "",
    snapshot.models.byKind.audio > 0 ? `${snapshot.models.byKind.audio} Audio` : "",
  ].filter(Boolean);
  const impactNote = provider === "vertex"
    ? (isId
        ? "Saat nonaktif: semua model Vertex AI disembunyikan, paket Explorer beralih ke fallback video aktif berikutnya (Alibaba / NexaBot), dan fitur Draft Motion, Mask Inpaint, Vision QA, serta Sketch-to-Shots otomatis memakai provider aktif yang tersisa. Tes Koneksi tetap dapat dijalankan kapan saja."
        : "When off: all Vertex AI models are hidden, Explorer falls back to the next active video provider (Alibaba / NexaBot), and Draft Motion, Mask Inpaint, Vision QA, and Sketch-to-Shots automatically route to remaining active providers. Connection tests remain available.")
    : provider === "alibaba"
      ? (isId
          ? "Saat nonaktif: semua model Alibaba disembunyikan, Explorer otomatis mendapat fallback gambar aktif (Vertex AI / NexaBot), dan Prompt Expander, Casting Funnel, serta Support Chat otomatis beralih ke provider aktif yang tersisa."
          : "When off: all Alibaba models are hidden, Explorer automatically receives an active image fallback (Vertex AI / NexaBot), and Prompt Expander, Casting Funnel, and Support Chat automatically route to remaining active providers.")
      : provider === "nexabot"
        ? (isId
            ? "Provider opt-in (nonaktif secara bawaan): menyediakan NexaVids 2.0 (Muse 2), Omni Flash 1.2, Voice, SFX, Music, dan Nexa LLM. Layanan ini bergantung pada pihak ketiga tanpa garansi/SLA — cocok untuk pengujian, pembuatan demo, atau kapasitas tambahan."
            : "Opt-in provider (disabled by default): supplies NexaVids 2.0 (Muse 2), Omni Flash 1.2, Voice, SFX, Music, and Nexa LLM. Relies on third-party upstream methods with no warranty/SLA — best for testing, demo production, or opt-in burst capacity.")
        : (isId
            ? "Saat nonaktif: fitur eksklusif ElevenLabs (Lip Sync, Audio Isolation, Voice Changer, Persona Voice Design, Dubbing, Auto Caption) disembunyikan sementara, sedangkan TTS Dialog, SFX Room-Tone, dan Music otomatis beralih ke NexaBot jika aktif."
            : "When off: ElevenLabs-exclusive tools (Lip Sync, Audio Isolation, Voice Changer, Persona Voice Design, Dubbing, Auto Caption) are hidden, while Dialogue TTS, Room-Tone SFX, and Music automatically fail over to NexaBot if enabled.");

  async function saveConfig() {
    setSaving(true);
    setError("");
    const endpointConfig =
      provider === "vertex"
        ? {
            authMode,
            projectId: projectId.trim(),
            location,
            videoLocation,
            videoStorageUri: videoStorageUri.trim(),
          }
        : provider === "alibaba"
          ? {
              region: alibabaRegion,
              endpointMode,
              workspaceId: workspaceId.trim(),
            }
          : provider === "nexabot"
            ? {
                nexabotPlanMode,
              }
            : {
                dataResidency,
                webhookEnabled,
              };

    try {
      await adminRequest(
        `/api/v1/admin/ai-providers/${provider}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            enabled,
            endpointConfig,
            maxJobMicroUsd: usdInputToMicro(maxJobUsd),
            dailyBudgetMicroUsd: usdInputToMicro(dailyUsd),
            monthlyBudgetMicroUsd: usdInputToMicro(monthlyUsd),
          }),
        },
        z.unknown(),
      );
      notifySuccess(isId ? "Konfigurasi provider disimpan." : "Provider settings saved.");
      await onUpdated();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === "ADMIN_REAUTH_REQUIRED") {
        onReauthRequired(saveConfig);
        return;
      }
      setError(
        err instanceof AdminApiError
          ? err.message
          : (isId ? "Gagal menyimpan konfigurasi provider." : "Failed to save provider settings."),
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    await saveConfig();
  }

  async function runConnectionTest() {
    if (testing) return;
    setTesting(true);
    try {
      const res = await adminRequest(
        `/api/v1/admin/ai-providers/${provider}/test-connection`,
        { method: "POST" },
        z.object({ ok: z.boolean(), status: z.string(), error: z.string().nullable().optional() }),
      );
      if (res.ok) {
        notifySuccess(
          isId
            ? `Koneksi ${snapshot.displayName} berhasil (${res.status}).`
            : `${snapshot.displayName} connected (${res.status}).`,
        );
      } else {
        notifyError(
          res.error || (isId ? `Tes koneksi gagal (${res.status}).` : `Connection check failed (${res.status}).`),
        );
      }
      await onUpdated();
    } catch {
      notifyError(isId ? "Gagal menjalankan tes koneksi." : "Failed to run connection test.");
    } finally {
      setTesting(false);
    }
  }

  const healthTone =
    config.lastHealthStatus === "CONNECTED"
      ? "success"
      : config.lastHealthStatus
        ? "danger"
        : "neutral";

  return (
    <form className={`${workspace.panel} ${styles.panelCard} ${styles.adminForm}`} onSubmit={handleSubmit}>
      <header className={styles.aiCardHeader}>
        <div className={styles.aiCardIntro}>
          <h3 className={styles.aiCardTitle}>
            <Icon name="sliders" size={17} />
            <span>{isId ? "Pengaturan Dinamis & Endpoint" : "Dynamic Provider Settings & Endpoints"}</span>
          </h3>
          <p className={styles.cardSubtext}>
            {isId ? "Endpoint resmi tervalidasi allowlist:" : "Allowlisted official API endpoint:"}{" "}
            <code className={styles.tableMono}>{config.resolvedBaseUrl}</code>
          </p>
        </div>
        <div className={styles.aiCardActions}>
          <AdminStatus tone={healthTone}>
            {config.lastHealthStatus
              ? providerHealthLabel(config.lastHealthStatus, isId)
              : (isId ? "Belum diuji" : "Not tested")}
          </AdminStatus>
          <button
            type="button"
            className={`${workspace.secondary} ${styles.aiActionBtn}`}
            disabled={testing}
            onClick={() => void runConnectionTest()}
          >
            <Icon name="refresh" size={14} />
            {testing ? (isId ? "Menguji..." : "Testing...") : (isId ? "Tes Koneksi (Gratis)" : "Test Connection (Free)")}
          </button>
        </div>
      </header>

      {config.lastHealthCheckedAt && (
        <p className={styles.aiHealthNote}>
          <Icon name="clock" size={14} />
          <span>
            {isId ? "Pengecekan terakhir" : "Last checked"}: {formatAppDateTime(config.lastHealthCheckedAt, isId ? "id" : "en")}
            {config.lastHealthError ? ` — ${config.lastHealthError}` : ""}
          </span>
        </p>
      )}

      <div className={styles.aiSwitchBar}>
        <div className={styles.aiSwitchCopy}>
          <strong>{isId ? `Aktifkan provider ${snapshot.displayName}` : `Enable ${snapshot.displayName} provider`}</strong>
          <span className={styles.muted}>
            {kindParts.length > 0
              ? `${snapshot.models.configuredEnabled}/${snapshot.models.total} ${isId ? "model terkonfigurasi" : "configured models"} (${kindParts.join(" · ")}) — `
              : ""}
            {impactNote}
          </span>
        </div>
        <label className={styles.matrixSwitch}>
          <input
            type="checkbox"
            checked={enabled}
            disabled={saving || toggling}
            aria-label={isId ? `Aktifkan provider ${snapshot.displayName}` : `Enable ${snapshot.displayName} provider`}
            onChange={(e) => void toggleEnabledImmediately(e.target.checked)}
          />
          <span className={styles.matrixSwitchTrack} aria-hidden="true" />
        </label>
      </div>

      {!enabled && (
        <p className={styles.notice} data-tone="warning" role="status">
          {isId
            ? `${snapshot.displayName} sedang NONAKTIF. Pengaturan aktif/nonaktif masing-masing model tetap tersimpan dan akan pulih otomatis saat provider ini dinyalakan kembali.`
            : `${snapshot.displayName} is currently DISABLED. Individual per-model toggles are preserved and will restore automatically when re-enabled.`}
        </p>
      )}

      <div className={styles.aiFieldGroup}>
        <h4 className={styles.aiSectionSubhead}>
          {isId ? "Konfigurasi Endpoint" : "Endpoint Configuration"}
        </h4>
        <div className={styles.adminFormGrid}>
          {provider === "vertex" && (
            <>
              <label>
                <FieldCaption required>{isId ? "Mode Autentikasi" : "Auth Mode"}</FieldCaption>
                <select disabled={saving} value={authMode} onChange={(e) => setAuthMode(e.target.value as typeof authMode)}>
                  <option value="auto">{isId ? "Otomatis (DB Pool / Server ADC)" : "Auto (DB Pool / Server ADC)"}</option>
                  <option value="db_pool">{isId ? "Hanya Pool JSON Terenkripsi DB" : "Encrypted DB JSON Pool Only"}</option>
                  <option value="adc_env">{isId ? "Hanya Server ADC / WIF / Secret File" : "Server ADC / WIF / Secret File Only"}</option>
                </select>
              </label>
              <label>
                <FieldCaption>GCP Project ID</FieldCaption>
                <input
                  disabled={saving}
                  maxLength={64}
                  placeholder="my-kisalora-prod"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                />
              </label>
              <label>
                <FieldCaption required>{isId ? "Region LLM & Gambar" : "LLM & Image Location"}</FieldCaption>
                <select disabled={saving} value={location} onChange={(e) => setLocation(e.target.value)}>
                  {VERTEX_LOCATIONS.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
                </select>
              </label>
              <label>
                <FieldCaption required>{isId ? "Region Video (Veo)" : "Video Location (Veo)"}</FieldCaption>
                <select disabled={saving} value={videoLocation} onChange={(e) => setVideoLocation(e.target.value)}>
                  {VERTEX_VIDEO_LOCATIONS.map((loc) => <option key={loc} value={loc}>{loc}</option>)}
                </select>
              </label>
              <label>
                <FieldCaption>{isId ? "GCS Bucket Video" : "GCS Video URI"}</FieldCaption>
                <input
                  disabled={saving}
                  maxLength={256}
                  placeholder="gs://my-bucket/veo-output/"
                  value={videoStorageUri}
                  onChange={(e) => setVideoStorageUri(e.target.value)}
                />
              </label>
            </>
          )}

          {provider === "alibaba" && (
            <>
              <label>
                <FieldCaption required>{isId ? "Region Model Studio" : "Model Studio Region"}</FieldCaption>
                <select disabled={saving} value={alibabaRegion} onChange={(e) => setAlibabaRegion(e.target.value)}>
                  {ALIBABA_REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
              <label>
                <FieldCaption required>{isId ? "Mode Endpoint" : "Endpoint Mode"}</FieldCaption>
                <select disabled={saving} value={endpointMode} onChange={(e) => setEndpointMode(e.target.value as typeof endpointMode)}>
                  <option value="dashscope_intl">
                    {isId ? "DashScope Internasional (Standar)" : "DashScope International (Standard)"}
                  </option>
                  <option value="workspace_maas">
                    {isId ? "Workspace MaaS (ID Workspace Kustom)" : "Workspace MaaS (Custom Workspace ID)"}
                  </option>
                </select>
              </label>
              {endpointMode === "workspace_maas" && (
                <label>
                  <FieldCaption>Workspace ID</FieldCaption>
                  <input
                    disabled={saving}
                    maxLength={64}
                    placeholder="ws-abc12345"
                    value={workspaceId}
                    onChange={(e) => setWorkspaceId(e.target.value)}
                  />
                </label>
              )}
            </>
          )}

          {provider === "elevenlabs" && (
            <>
              <label>
                <FieldCaption required>{isId ? "Residensi Data" : "Data Residency"}</FieldCaption>
                <select disabled={saving} value={dataResidency} onChange={(e) => setDataResidency(e.target.value as typeof dataResidency)}>
                  {ELEVENLABS_RESIDENCIES.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
                </select>
              </label>
              <div className={styles.aiInlineSwitchField}>
                <span className={styles.aiInlineSwitchLabel}>
                  {isId ? "ElevenLabs Webhook" : "ElevenLabs Webhooks"}
                </span>
                <label className={styles.matrixSwitch}>
                  <input
                    type="checkbox"
                    checked={webhookEnabled}
                    disabled={saving}
                    aria-label={isId ? "Aktifkan ElevenLabs Webhook" : "Enable ElevenLabs Webhooks"}
                    onChange={(e) => setWebhookEnabled(e.target.checked)}
                  />
                  <span className={styles.matrixSwitchTrack} aria-hidden="true" />
                </label>
              </div>
            </>
          )}

          {provider === "nexabot" && (
            <label>
              <FieldCaption required>{isId ? "Mode Paket NexaBot" : "NexaBot Billing Mode"}</FieldCaption>
              <select
                disabled={saving}
                value={nexabotPlanMode}
                onChange={(e) => setNexabotPlanMode(e.target.value as NexabotPlanMode)}
              >
                <option value="auto">{isId ? "Otomatis (Ikuti saldo / paket akun API)" : "Auto (Match API account balance / pass)"}</option>
                <option value="credits">{isId ? "Pay-as-you-go (Regular & Premium Credit)" : "Pay-as-you-go (Regular & Premium Credit)"}</option>
                <option value="api_unlimited">{isId ? "API Unlimited (Omni Flash & Audio)" : "API Unlimited (Omni Flash & Audio)"}</option>
                <option value="muse_api_unlimited">{isId ? "Muse API Unlimited (NexaVids 2.0)" : "Muse API Unlimited (NexaVids 2.0)"}</option>
              </select>
            </label>
          )}
        </div>
      </div>

      <hr className={styles.aiDivider} />

      <div className={styles.aiFieldGroup}>
        <h4 className={styles.aiSectionSubhead}>
          {isId ? "Batas Anggaran Server (USD)" : "Server Budget Guardrails (USD)"}
        </h4>
        <div className={styles.adminFormGrid}>
          <label>
            <FieldCaption>{isId ? "Batas Maks / Job (USD)" : "Max Cost / Job (USD)"}</FieldCaption>
            <input
              type="number"
              step="0.01"
              min="0.01"
              disabled={saving}
              placeholder="5.00"
              value={maxJobUsd}
              onChange={(e) => setMaxJobUsd(e.target.value)}
            />
          </label>
          <label>
            <FieldCaption>{isId ? "Anggaran Harian (USD)" : "Daily Budget Cap (USD)"}</FieldCaption>
            <input
              type="number"
              step="0.1"
              min="0.01"
              disabled={saving}
              placeholder="25.00"
              value={dailyUsd}
              onChange={(e) => setDailyUsd(e.target.value)}
            />
          </label>
          <label>
            <FieldCaption>{isId ? "Anggaran Bulanan (USD)" : "Monthly Budget Cap (USD)"}</FieldCaption>
            <input
              type="number"
              step="1"
              min="0.01"
              disabled={saving}
              placeholder="300.00"
              value={monthlyUsd}
              onChange={(e) => setMonthlyUsd(e.target.value)}
            />
          </label>
        </div>
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}

      <div className={styles.formActions}>
        <button type="submit" className={`${workspace.primary} ${styles.aiActionBtn}`} disabled={saving}>
          <Icon name="save" size={15} />
          {saving ? (isId ? "Menyimpan..." : "Saving...") : (isId ? "Simpan Pengaturan Provider" : "Save Provider Settings")}
        </button>
      </div>
    </form>
  );
}
