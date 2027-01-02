"use client";

import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { ModelSelectDropdown } from "@/app/model-select-dropdown";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import workspace from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import { getProviderDisplayName } from "@/modules/generation/model-registry";
import {
  supportChatSettingSchema,
  type SupportChatMode,
} from "@/modules/support/settings-contract";
import { adminRequest } from "./admin-api";
import type { AdminModelVersion, AdminSupportChatSummary } from "./admin-types";
import { AdminStatus } from "./admin-ui";
import styles from "./admin.module.css";

type Copy = typeof messages.admin;

const patchResponseSchema = z.object({
  settings: supportChatSettingSchema,
  updatedAt: z.string().nullable(),
  llmProviderMode: z.enum(["mock", "live"]),
});

export function SupportChatModelCard({
  summary,
  llmModels,
  copy,
}: {
  summary: AdminSupportChatSummary;
  llmModels: AdminModelVersion[];
  copy: Copy;
}) {
  const router = useRouter();
  const isId = useLocale() === "id";
  const titleId = useId();
  const [mode, setMode] = useState<SupportChatMode>(summary.settings.mode);
  const [modelCode, setModelCode] = useState(
    summary.settings.modelCode
    ?? llmModels.find((m) => m.providerEnabled !== false && m.enabled)?.code
    ?? llmModels[0]?.code
    ?? "llm-qwen-flash",
  );
  const [maxOutputTokens, setMaxOutputTokens] = useState(String(summary.settings.maxOutputTokens));
  const [temperature, setTemperature] = useState(String(summary.settings.temperature));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const activeCatalogModel = llmModels.find((m) => m.code === modelCode);
  const effectiveRuntime = summary.effectiveRuntime;
  const isFailingOver = Boolean(effectiveRuntime?.fallbackFromModelCode);
  const runtimeTone =
    mode === "rag_only"
      ? "neutral"
      : isFailingOver || summary.llmProviderMode === "mock"
        ? "warning"
        : "success";
  const modeHelpText = mode === "rag_only" ? copy.supportChatRagOnlyNote : copy.supportChatCatalogNote;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const parsedTokens = Number(maxOutputTokens);
    const parsedTemp = Number(temperature);
    if (
      !Number.isInteger(parsedTokens) ||
      parsedTokens < 150 ||
      parsedTokens > 800 ||
      !Number.isFinite(parsedTemp) ||
      parsedTemp < 0 ||
      parsedTemp > 0.5
    ) {
      setError(copy.validationFailed);
      return;
    }

    setBusy(true);
    try {
      await adminRequest(
        "/api/v1/admin/support-chat",
        {
          method: "PATCH",
          body: JSON.stringify({
            mode,
            modelCode: mode === "catalog" ? modelCode : null,
            maxOutputTokens: parsedTokens,
            temperature: parsedTemp,
          }),
        },
        patchResponseSchema,
      );
      notifySuccess(copy.supportChatSaved);
      router.refresh();
    } catch {
      setError(copy.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={`${workspace.panel} ${styles.supportChatCard}`}
      onSubmit={handleSubmit}
      aria-busy={busy}
      aria-labelledby={titleId}
      data-support-chat-admin-card=""
    >
      <header className={styles.supportChatHeader}>
        <div className={styles.supportChatHeadCopy}>
          <div className={styles.titleWithInfo}>
            <h2 id={titleId} className={`${workspace.cardTitle} ${styles.cardTitleReset}`}>
              {copy.supportChatTitle}
            </h2>
            <Tooltip content={modeHelpText} side="top">
              <button type="button" className={styles.inlineInfoBtn} aria-label={modeHelpText}>
                <Icon name="info" size={15} />
              </button>
            </Tooltip>
          </div>
          <p className={styles.cardSubtext}>{copy.supportChatDescription}</p>
        </div>
        <div className={styles.supportChatStatus}>
          <AdminStatus tone={runtimeTone}>
            {copy.supportChatRuntime}: {summary.llmProviderMode}
          </AdminStatus>
          <span className={styles.metaDot} aria-hidden="true">·</span>
          <AdminStatus tone={mode === "rag_only" ? "neutral" : "success"}>
            {mode === "rag_only"
              ? copy.supportChatModeRagOnly
              : activeCatalogModel?.displayName ?? modelCode}
          </AdminStatus>
        </div>
      </header>

      {isFailingOver && effectiveRuntime && (
        <p className={styles.notice} data-tone="warning" role="status">
          {effectiveRuntime.mode === "rag_only"
            ? (isId
                ? `Model tersimpan (${effectiveRuntime.fallbackFromModelCode}) tidak tersedia karena provider AI dinonaktifkan. Support Chat otomatis berjalan dalam mode RAG-only sampai ada provider LLM yang aktif.`
                : `Configured model (${effectiveRuntime.fallbackFromModelCode}) is unavailable because its AI provider is disabled. Support Chat automatically fell back to RAG-only until an LLM provider is re-enabled.`)
            : (isId
                ? `Model tersimpan (${effectiveRuntime.fallbackFromModelCode}) sedang nonaktif/provider mati — Support Chat otomatis failover ke ${effectiveRuntime.displayName}.`
                : `Configured model (${effectiveRuntime.fallbackFromModelCode}) is unavailable — Support Chat automatically failed over to ${effectiveRuntime.displayName}.`)}
        </p>
      )}

      <div className={styles.supportChatFields} data-mode={mode}>
        <label>
          <FieldCaption required>{copy.supportChatModeLabel}</FieldCaption>
          <select
            name="supportChatMode"
            disabled={busy}
            value={mode}
            onChange={(e) => setMode(e.target.value as SupportChatMode)}
          >
            <option value="catalog">{copy.supportChatModeCatalog}</option>
            <option value="rag_only">{copy.supportChatModeRagOnly}</option>
          </select>
        </label>

        {mode === "catalog" && (
          <div className={styles.supportChatDropdownField}>
            <span className={styles.fieldLabelText}>
              <FieldCaption required>{copy.supportChatModelLabel}</FieldCaption>
            </span>
            <ModelSelectDropdown
              compact
              ariaLabel={copy.supportChatModelLabel}
              disabled={busy}
              value={modelCode}
              options={llmModels.map((model) => {
                const providerOff = model.providerEnabled === false;
                const locked = providerOff || !model.enabled;
                return {
                  code: model.code,
                  displayName: model.displayName ?? model.code,
                  endpoint: model.endpoint,
                  subtitle: `${getProviderDisplayName(model.provider, { short: true })} · ${model.endpoint || model.code}`,
                  locked,
                  lockLabel: providerOff
                    ? (isId ? "Provider Nonaktif" : "Provider Off")
                    : !model.enabled
                      ? copy.modelOff
                      : undefined,
                };
              })}
              onChange={(code) => setModelCode(code)}
            />
          </div>
        )}

        <label>
          <FieldCaption required>{copy.supportChatMaxTokens}</FieldCaption>
          <input
            placeholder="300"
            name="supportChatMaxTokens"
            type="number"
            disabled={busy}
            min={150}
            max={800}
            step={10}
            value={maxOutputTokens}
            onChange={(e) => setMaxOutputTokens(e.target.value)}
          />
        </label>

        <label>
          <FieldCaption required>{copy.supportChatTemperature}</FieldCaption>
          <input
            placeholder="0.2"
            name="supportChatTemperature"
            type="number"
            disabled={busy}
            min={0}
            max={0.5}
            step={0.05}
            value={temperature}
            onChange={(e) => setTemperature(e.target.value)}
          />
        </label>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.cardFooterActions}>
        <button className={workspace.primary} disabled={busy} type="submit">
          <Icon name="save" size={15} />
          {busy ? copy.working : copy.supportChatSave}
        </button>
      </div>
    </form>
  );
}
