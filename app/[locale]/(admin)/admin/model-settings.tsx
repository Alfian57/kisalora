"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { BrowseSearchInput } from "@/app/browse-search-input";
import { useBrowseUrl, useLocalBrowseSearch } from "@/app/browse-url";
import { FieldCaption } from "@/app/form-fields";
import { ModelBrandLogo } from "@/app/model-select-dropdown";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import { Icon } from "@/app/studio-icon";
import { StudioPagination } from "@/app/studio-pagination";
import { Tooltip } from "@/app/studio-tooltip";
import { useClientPagination } from "@/app/use-client-pagination";
import dialogStyles from "@/app/dialog.module.css";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { formatAppDate } from "@/lib/time/jakarta";
import type messages from "@/messages/en.json";
import workspace from "@/app/workspace.module.css";
import { modelKinds, MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT, type ModelKind } from "@/modules/generation/model-registry";
import { adminRequest } from "./admin-api";
import { AdminEmpty, AdminHeading, AdminNumberInput, AdminStatus } from "./admin-ui";
import type { AdminModelVersion, AdminSupportChatSummary } from "./admin-types";
import { SupportChatModelCard } from "./support-chat-model-card";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;
type KindFilter = "all" | ModelKind;

const kindLabels: Record<ModelKind, { en: string; id: string }> = {
  image: { en: "Image Models", id: "Model Gambar" },
  video: { en: "Video Models", id: "Model Video" },
  llm: { en: "LLM Models (Storyboard & Text)", id: "Model LLM (Storyboard & Naskah)" },
  audio: { en: "Voice & Audio Models", id: "Model Suara & Audio" },
};

const shortKindLabels: Record<ModelKind, { en: string; id: string }> = {
  image: { en: "Image", id: "Gambar" },
  video: { en: "Video", id: "Video" },
  llm: { en: "LLM", id: "LLM" },
  audio: { en: "Audio", id: "Audio" },
};

function providerLabel(provider: string | undefined) {
  if (provider === "vertex") return "Vertex AI";
  if (provider === "alibaba") return "Alibaba";
  if (provider === "elevenlabs") return "ElevenLabs";
  return provider ?? "AI";
}

function modelDurationLabel(model: AdminModelVersion) {
  const durationSpec = model.capabilities?.durationSpec;
  if (durationSpec?.mode === "enum" && durationSpec.allowedSeconds?.length) {
    return `${durationSpec.allowedSeconds.join("/")}s`;
  }
  if (durationSpec?.mode === "range" && durationSpec.minSeconds && durationSpec.maxSeconds) {
    return `${durationSpec.minSeconds}–${durationSpec.maxSeconds}s`;
  }
  if (model.capabilities?.durationSeconds) {
    return `${model.capabilities.durationSeconds}s`;
  }
  return null;
}

export function ModelSettings({
  models,
  supportChat,
  copy,
}: {
  models: AdminModelVersion[];
  supportChat: AdminSupportChatSummary;
  copy: Copy;
}) {
  const router = useRouter();
  const locale = useLocale();
  const isId = locale === "id";
  const { params, pushLocal } = useBrowseUrl();
  const { query, onSearch } = useLocalBrowseSearch("q");
  const rawKind = params.get("kind");
  const kindFilter: KindFilter = modelKinds.includes(rawKind as ModelKind) ? (rawKind as ModelKind) : "all";
  const rawProvider = params.get("provider");
  const providerFilter =
    rawProvider === "vertex" || rawProvider === "alibaba" || rawProvider === "elevenlabs"
      ? rawProvider
      : "all";
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<AdminModelVersion | null>(null);
  const [togglingCode, setTogglingCode] = useState<string | null>(null);

  const active = models.filter((model) => model.active);
  const disabledProviderKeys = [...new Set(
    active.filter((m) => m.providerEnabled === false && m.provider).map((m) => m.provider!),
  )];
  const llmModels = active.filter((model) => (model.kind ?? "image") === "llm");
  const needle = query.toLowerCase();
  const filtered = active.filter((model) => {
    const kind = (model.kind ?? "image") as ModelKind;
    if (kindFilter !== "all" && kind !== kindFilter) return false;
    if (providerFilter !== "all" && model.provider !== providerFilter) return false;
    if (!needle) return true;
    return `${model.displayName ?? ""} ${model.code} ${model.provider ?? ""} ${model.tier ?? ""}`
      .toLowerCase()
      .includes(needle);
  });

  async function syncCatalog() {
    if (syncing) return;
    setSyncing(true);
    try {
      const result = await adminRequest(
        "/api/v1/admin/models/sync",
        { method: "POST" },
        z.object({
          syncedCount: z.number(),
          updatedCount: z.number(),
          deactivatedCount: z.number().optional(),
          driftAlertCount: z.number(),
          skippedCount: z.number(),
        }),
      );
      notifySuccess(
        isId
          ? `Sinkronisasi katalog AI selesai: ${result.updatedCount} diperbarui, ${result.driftAlertCount} peringatan drift harga.`
          : `AI model catalog sync complete: ${result.updatedCount} updated, ${result.driftAlertCount} price drift alerts.`,
      );
      router.refresh();
    } catch {
      notifyError(isId ? "Sinkronisasi katalog model AI gagal." : "AI model catalog sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  async function quickToggle(model: AdminModelVersion, nextEnabled: boolean) {
    if (togglingCode) return;
    setTogglingCode(model.code);
    try {
      await adminRequest(
        `/api/v1/admin/models/${encodeURIComponent(model.code)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            enabled: nextEnabled,
            credits: model.credits,
            displayName: model.displayName ?? model.code,
            estimatedCostMicroUsd: model.estimatedCostMicroUsd ?? 0,
          }),
        },
        z.object({ code: z.string(), version: z.number().int() }),
      );
      notifySuccess(copy.modelSaved);
      router.refresh();
    } catch {
      notifyError(copy.requestFailed);
    } finally {
      setTogglingCode(null);
    }
  }

  const visibleKinds = kindFilter === "all" ? modelKinds : [kindFilter];
  const pagedModels = useClientPagination(filtered, 12);

  return (
    <div className={styles.pageStack}>
      <AdminHeading
        title={copy.modelsTitle}
        description={copy.modelsDescription}
        action={(
          <button type="button" className={workspace.secondary} disabled={syncing} onClick={() => void syncCatalog()}>
            <Icon name="refresh" size={15} />
            {syncing
              ? (isId ? "Menyinkronkan..." : "Syncing...")
              : (isId ? "Sinkronisasi Katalog AI" : "Sync AI Model Catalog")}
          </button>
        )}
      />

      {disabledProviderKeys.length > 0 && (
        <p className={styles.notice} data-tone="warning" role="status">
          {isId
            ? `Provider AI sedang nonaktif: ${disabledProviderKeys.map(providerLabel).join(", ")}. Model dari provider tersebut otomatis disembunyikan dari pengguna meski saklar modelnya tetap tersimpan. `
            : `Disabled AI providers: ${disabledProviderKeys.map(providerLabel).join(", ")}. Models from these providers are hidden from users while preserving their individual toggles. `}
          <Link href={`/${locale}/admin/ai-providers`} style={{ textDecoration: "underline" }}>
            {isId ? "Kelola Provider AI" : "Manage AI Providers"}
          </Link>
        </p>
      )}

      <SupportChatModelCard copy={copy} llmModels={llmModels} summary={supportChat} />

      <div className={`${workspace.panel} ${styles.filterBar}`}>
        <div className={styles.reviewTabs} role="tablist" aria-label={isId ? "Filter kategori model" : "Filter model category"}>
          <button
            type="button"
            role="tab"
            aria-selected={kindFilter === "all"}
            onClick={() => pushLocal({ kind: null }, true)}
          >
            <span>{isId ? "Semua" : "All"}</span>
            <span className={styles.reviewTabCount}>{active.length}</span>
          </button>
          {modelKinds.map((kind) => {
            const count = active.filter((m) => (m.kind ?? "image") === kind).length;
            if (!count) return null;
            return (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={kindFilter === kind}
                onClick={() => pushLocal({ kind }, true)}
              >
                <span>{isId ? shortKindLabels[kind].id : shortKindLabels[kind].en}</span>
                <span className={styles.reviewTabCount}>{count}</span>
              </button>
            );
          })}
        </div>

        <select
          aria-label={isId ? "Filter provider AI" : "Filter AI provider"}
          value={providerFilter}
          onChange={(e) => pushLocal({ provider: e.target.value === "all" ? null : e.target.value }, true)}
        >
          <option value="all">{isId ? "Semua Provider" : "All Providers"}</option>
          <option value="vertex">{providerLabel("vertex")}</option>
          <option value="alibaba">{providerLabel("alibaba")}</option>
          <option value="elevenlabs">{providerLabel("elevenlabs")}</option>
        </select>

        <div className={styles.searchField}>
          <Icon name="search" size={15} className={styles.searchFieldIcon} />
          <BrowseSearchInput
            query={query}
            onSearch={onSearch}
            label={isId ? "Cari model AI" : "Search AI models"}
            placeholder={isId ? "Cari nama model, kode, atau provider..." : "Search model name, code, or provider..."}
          />
        </div>
      </div>

      {filtered.length ? (
        <>
          {visibleKinds.map((kind) => {
            const items = pagedModels.items.filter((m) => (m.kind ?? "image") === kind);
            if (!items.length) return null;
            const totalForKind = filtered.filter((m) => (m.kind ?? "image") === kind).length;
            return (
              <section key={kind} className={styles.sectionStack}>
                <div className={styles.modelGroupHeader}>
                  <h2 className={styles.sectionTitle}>{isId ? kindLabels[kind].id : kindLabels[kind].en}</h2>
                  <span className={styles.muted}>{totalForKind} {isId ? "model" : "models"}</span>
                </div>

              <div className={styles.tableCard}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Model</th>
                      <th scope="col">{isId ? "Provider · Tier" : "Provider · Tier"}</th>
                      <th scope="col" className={styles.tableAmount}>{copy.modelBaseCredits}</th>
                      <th scope="col" className={styles.tableAmount}>{isId ? "Biaya / Kredit" : "Cost / Credit"}</th>
                      <th scope="col">Status</th>
                      <th scope="col" className={styles.tableActionsCell}>{isId ? "Aksi" : "Action"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((model) => {
                      const costPerCreditMicro = Math.round(
                        Math.max(0, model.estimatedCostMicroUsd ?? 0) / Math.max(1, model.credits),
                      );
                      const safeMargin = costPerCreditMicro <= MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT;
                      const duration = modelDurationLabel(model);
                      const driftTone = model.priceDriftStatus === "exceeded"
                        ? "danger"
                        : model.priceDriftStatus === "warning"
                          ? "warning"
                          : "success";

                      return (
                        <tr key={model.id}>
                          <td>
                            <div className={styles.modelTableIdentity}>
                              <ModelBrandLogo code={model.code} endpoint={model.endpoint} displayName={model.displayName} size={18} />
                              <div className={styles.tableUserCell}>
                                <strong>{model.displayName ?? model.code}</strong>
                                <span className={styles.tableSubtext}>
                                  <span className={styles.tableMono}>{model.code}</span>
                                  {" · "}v{model.version}
                                  {duration ? ` · ${duration}` : ""}
                                  {model.lastSyncedAt ? ` · ${formatAppDate(model.lastSyncedAt, isId ? "id" : "en")}` : ""}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className={styles.tableUserCell}>
                              <span>{providerLabel(model.provider)}</span>
                              <span className={`${styles.tableSubtext} ${styles.capitalizeText}`}>
                                {model.tier ?? "standard"}
                              </span>
                            </div>
                          </td>
                          <td className={styles.tableAmount}>
                            <strong>{model.credits}</strong> <span className={styles.muted}>{copy.creditUnit}</span>
                          </td>
                          <td className={styles.tableAmount}>
                            <div className={styles.modelCostCell}>
                              <span className={styles.modelCostText} data-unsafe={!safeMargin || undefined}>
                                ${(costPerCreditMicro / 1_000_000).toFixed(4)}/cr
                              </span>
                              {model.priceDriftStatus && model.priceDriftStatus !== "ok" && (
                                <AdminStatus tone={driftTone}>
                                  {isId ? `Drift: ${model.priceDriftStatus}` : `Drift: ${model.priceDriftStatus}`}
                                </AdminStatus>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className={styles.inlineActionRow}>
                              <label className={styles.matrixSwitch}>
                                <input
                                  type="checkbox"
                                  checked={model.enabled}
                                  disabled={togglingCode === model.code}
                                  aria-label={`${model.displayName ?? model.code} · ${copy.modelEnabled}`}
                                  onChange={(e) => void quickToggle(model, e.target.checked)}
                                />
                                <span className={styles.matrixSwitchTrack} aria-hidden="true" />
                              </label>
                              {model.providerEnabled === false ? (
                                <AdminStatus tone="warning">
                                  {isId ? "Provider Nonaktif" : "Provider Off"}
                                </AdminStatus>
                              ) : (
                                <AdminStatus tone={model.enabled ? "success" : "neutral"}>
                                  {model.enabled ? copy.modelOn : copy.modelOff}
                                </AdminStatus>
                              )}
                            </div>
                          </td>
                          <td className={styles.tableActionsCell}>
                            <Tooltip content={isId ? "Ubah pengaturan model" : "Edit model settings"} side="top">
                              <button
                                type="button"
                                className={styles.iconActionBtn}
                                aria-label={`${isId ? "Ubah" : "Edit"} ${model.displayName ?? model.code}`}
                                onClick={() => setEditing(model)}
                              >
                                <Icon name="edit" size={15} />
                              </button>
                            </Tooltip>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
          })}
          <StudioPagination
            local
            page={pagedModels.pagination.page}
            totalPages={pagedModels.pagination.totalPages}
            total={pagedModels.pagination.total}
            pageSize={pagedModels.pagination.pageSize}
            itemCount={pagedModels.items.length}
          />
        </>
      ) : (
        <AdminEmpty
          icon={query ? "search" : "sliders"}
          title={query ? (isId ? "Tidak ada model yang cocok" : "No matching models") : copy.emptyModels}
        />
      )}

      {editing && (
        <EditModelDialog
          key={`${editing.id}-${editing.version}`}
          model={editing}
          copy={copy}
          isId={isId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function EditModelDialog({
  model,
  copy,
  isId,
  onClose,
  onSaved,
}: {
  model: AdminModelVersion;
  copy: Copy;
  isId: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [credits, setCredits] = useState(String(model.credits));
  const [displayName, setDisplayName] = useState(model.displayName ?? model.code);
  const [costMicroUsd, setCostMicroUsd] = useState(String(model.estimatedCostMicroUsd ?? 0));
  const [enabled, setEnabled] = useState(model.enabled);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const numericCredits = Math.max(1, Number(credits) || 1);
  const numericCost = Math.max(0, Number(costMicroUsd) || 0);
  const costPerCreditMicro = Math.round(numericCost / numericCredits);
  const safeMargin = costPerCreditMicro <= MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await adminRequest(
        `/api/v1/admin/models/${encodeURIComponent(model.code)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            enabled,
            credits: Number(credits),
            displayName: displayName.trim() || model.code,
            estimatedCostMicroUsd: numericCost,
          }),
        },
        z.object({ code: z.string(), version: z.number().int() }),
      );
      notifySuccess(copy.modelSaved);
      onSaved();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioActionDialog
      open
      wide
      busy={busy}
      title={model.displayName ?? model.code}
      description={`${model.code} · ${providerLabel(model.provider)} · ${copy.version} ${model.version}`}
      onClose={onClose}
    >
      <form className={`${styles.adminForm} ${styles.dialogForm}`} onSubmit={submit} aria-busy={busy}>
        <div className={dialogStyles.cols2}>
          <label className={dialogStyles.span2}>
            <FieldCaption>{isId ? "Nama tampilan" : "Display name"}</FieldCaption>
            <input
              placeholder={isId ? "Nama tampilan model" : "Model display name"}
              disabled={busy}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          <label>
            <FieldCaption required>{copy.modelBaseCredits}</FieldCaption>
            <AdminNumberInput
              disabled={busy}
              max={1000000}
              min={1}
              placeholder="1"
              onChange={(event) => setCredits(event.target.value)}
              required
              unit={copy.creditUnit}
              value={credits}
            />
          </label>
          <label>
            <FieldCaption>{isId ? "Est. biaya API (µUSD)" : "Est. API cost (µUSD)"}</FieldCaption>
            <input
              placeholder="0"
              disabled={busy}
              type="number"
              min={0}
              max={100000000}
              value={costMicroUsd}
              onChange={(e) => setCostMicroUsd(e.target.value)}
            />
          </label>
        </div>

        <div className={styles.modelDialogMeta}>
          <label className={styles.checkbox}>
            <input checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />
            {copy.modelEnabled}
          </label>
          <span className={styles.modelCostText} data-unsafe={!safeMargin || undefined}>
            ${(costPerCreditMicro / 1_000_000).toFixed(4)}/cr
          </span>
        </div>

        {status && <p className={styles.error} role="alert">{status}</p>}

        <div className={styles.formActions}>
          <button className={workspace.secondary} disabled={busy} onClick={onClose} type="button">
            {isId ? "Batal" : "Cancel"}
          </button>
          <button className={workspace.primary} disabled={busy} type="submit">
            <Icon name="save" size={15} />
            {busy ? copy.working : copy.saveModel}
          </button>
        </div>
      </form>
    </StudioActionDialog>
  );
}
