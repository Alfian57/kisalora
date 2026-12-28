"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { ModelBrandLogo } from "@/app/model-select-dropdown";
import { Icon } from "@/app/studio-icon";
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

const kindLabels: Record<ModelKind, { en: string; id: string }> = {
  image: { en: "Image Models", id: "Model Gambar" },
  video: { en: "Video Models", id: "Model Video" },
  llm: { en: "LLM Models (Storyboard & Text)", id: "Model LLM (Storyboard & Naskah)" },
  audio: { en: "Voice & Audio Models", id: "Model Suara & Audio" },
};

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
  const [syncing, setSyncing] = useState(false);
  const active = models.filter((model) => model.active);
  const llmModels = active.filter((model) => (model.kind ?? "image") === "llm");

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

  return (
    <div className={styles.pageStack}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <AdminHeading icon="sliders" title={copy.modelsTitle} description={copy.modelsDescription} />
        <button type="button" className={workspace.secondary} disabled={syncing} onClick={() => void syncCatalog()}>
          <Icon name="refresh" size={15} />
          {syncing
            ? (isId ? "Menyinkronkan Katalog AI..." : "Syncing AI Catalog...")
            : (isId ? "Sinkronisasi Katalog AI" : "Sync AI Model Catalog")}
        </button>
      </div>
      <SupportChatModelCard copy={copy} llmModels={llmModels} summary={supportChat} />
      {active.length ? (
        modelKinds.map((kind) => {
          const items = active.filter((m) => (m.kind ?? "image") === kind);
          if (!items.length) return null;
          return (
            <section key={kind} className={styles.sectionStack}>
              <div className={styles.modelGroupHeader}>
                <h2 className={styles.sectionTitle}>{isId ? kindLabels[kind].id : kindLabels[kind].en}</h2>
                <span className={styles.muted}>{items.length} {isId ? "model" : "models"}</span>
              </div>
              <div className={styles.modelList}>
                {items.map((model) => (
                  <ModelVersion copy={copy} key={model.id} model={model} isId={isId} />
                ))}
              </div>
            </section>
          );
        })
      ) : (
        <AdminEmpty icon="folder" title={copy.emptyModels} />
      )}
    </div>
  );
}

function ModelVersion({ copy, model, isId }: { copy: Copy; model: AdminModelVersion; isId: boolean }) {
  const router = useRouter();
  const titleId = useId();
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
  const durationSpec = model.capabilities?.durationSpec;
  const durationLabel = durationSpec?.mode === "enum" && durationSpec.allowedSeconds?.length
    ? `${durationSpec.allowedSeconds.join("/")}s`
    : durationSpec?.mode === "range" && durationSpec.minSeconds && durationSpec.maxSeconds
      ? `${durationSpec.minSeconds}–${durationSpec.maxSeconds}s`
      : model.capabilities?.durationSeconds
        ? `${model.capabilities.durationSeconds}s`
        : null;
  const driftTone = model.priceDriftStatus === "exceeded" ? "danger" : model.priceDriftStatus === "warning" ? "warning" : "success";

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
      router.refresh();
    } catch {
      setStatus(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`${workspace.panel} ${styles.modelCard}`} onSubmit={submit} aria-busy={busy} aria-labelledby={titleId}>
      <header className={styles.modelCardTop}>
        <div className={styles.identification}>
          <ModelBrandLogo code={model.code} endpoint={model.endpoint} displayName={model.displayName} size={20} />
          <div>
            <h3 id={titleId} className={workspace.cardTitle} style={{ margin: 0 }}>{model.displayName ?? model.code}</h3>
            <p className={`${styles.muted} ${styles.itemMetadata}`}>
              <span>{model.code}</span>
              <span>·</span>
              <span>{copy.version} {model.version}</span>
              <span>·</span>
              <span>{model.provider === "vertex" ? "Vertex AI" : model.provider === "alibaba" ? "Alibaba" : model.provider === "elevenlabs" ? "ElevenLabs" : (model.provider ?? "ai")}</span>
              <span>·</span>
              <span>{model.tier ?? "standard"}</span>
              {durationLabel && <><span>·</span><span>{durationLabel}</span></>}
              {model.lastSyncedAt && (
                <>
                  <span>·</span>
                  <span>
                    {isId ? "Sync" : "Synced"} {formatAppDate(model.lastSyncedAt, isId ? "id" : "en")}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>
        <div className={styles.modelCardStatus}>
          {model.priceDriftStatus && model.priceDriftStatus !== "ok" && (
            <AdminStatus tone={driftTone}>
              {isId ? `Drift: ${model.priceDriftStatus}` : `Drift: ${model.priceDriftStatus}`}
            </AdminStatus>
          )}
          <span className={styles.modelCostText} data-unsafe={!safeMargin || undefined}>
            ${(costPerCreditMicro / 1_000_000).toFixed(4)}/cr
          </span>
          <AdminStatus tone={model.enabled ? "success" : "neutral"}>
            {model.enabled ? copy.modelOn : copy.modelOff}
          </AdminStatus>
        </div>
      </header>

      <div className={styles.modelCardControls}>
        <label>
          <FieldCaption required>{copy.modelBaseCredits}</FieldCaption>
          <AdminNumberInput
            disabled={busy}
            max={1000000}
            min={1}
            onChange={(event) => setCredits(event.target.value)}
            required
            unit={copy.creditUnit}
            value={credits}
          />
        </label>
        <label>
          <FieldCaption>{isId ? "Nama tampilan" : "Display name"}</FieldCaption>
          <input disabled={busy} maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label>
          <FieldCaption>{isId ? "Est. biaya API (µUSD)" : "Est. API cost (µUSD)"}</FieldCaption>
          <input
            disabled={busy}
            type="number"
            min={0}
            max={100000000}
            value={costMicroUsd}
            onChange={(e) => setCostMicroUsd(e.target.value)}
          />
        </label>
        <label className={`${styles.checkbox} ${styles.modelAvailability}`}>
          <input checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />
          {copy.modelEnabled}
        </label>
        <div className={styles.modelActions}>
          <button className={workspace.primary} disabled={busy} type="submit">
            <Icon name="save" size={15} />{busy ? copy.working : copy.saveModel}
          </button>
        </div>
      </div>

      {status && <p className={styles.error} role="alert">{status}</p>}
    </form>
  );
}
