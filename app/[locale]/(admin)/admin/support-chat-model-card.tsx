"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { ModelSelectDropdown } from "@/app/model-select-dropdown";
import { Icon } from "@/app/studio-icon";
import workspace from "@/app/workspace.module.css";
import { notifySuccess } from "@/lib/ui/toast";
import type messages from "@/messages/en.json";
import {
  CUSTOM_MODEL_ENDPOINT_PATTERN,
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
  llmProviderMode: z.enum(["mock", "openrouter", "direct"]),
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
  const titleId = useId();
  const [mode, setMode] = useState<SupportChatMode>(summary.settings.mode);
  const [modelCode, setModelCode] = useState(
    summary.settings.modelCode ?? llmModels[0]?.code ?? "llm-deepseek-v3",
  );
  const [customModelEndpoint, setCustomModelEndpoint] = useState(
    summary.settings.customModelEndpoint ?? "",
  );
  const [maxOutputTokens, setMaxOutputTokens] = useState(String(summary.settings.maxOutputTokens));
  const [temperature, setTemperature] = useState(String(summary.settings.temperature));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const activeCatalogModel = llmModels.find((m) => m.code === modelCode);
  const runtimeTone =
    mode === "rag_only"
      ? "neutral"
      : summary.llmProviderMode === "mock"
        ? "warning"
        : "success";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const trimmedCustom = customModelEndpoint.trim();
    if (mode === "custom" && !CUSTOM_MODEL_ENDPOINT_PATTERN.test(trimmedCustom)) {
      setError(copy.supportChatCustomInvalid);
      return;
    }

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
            modelCode: mode === "catalog" ? modelCode : summary.settings.modelCode ?? modelCode,
            customModelEndpoint: mode === "custom" ? trimmedCustom : null,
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
      <header className={styles.panelHeader}>
        <div className={styles.identification}>
          <span className={styles.itemIcon}>
            <Icon name="chat" size={18} />
          </span>
          <div>
            <h2 id={titleId} className={workspace.cardTitle}>
              {copy.supportChatTitle}
            </h2>
            <p className={styles.muted}>{copy.supportChatDescription}</p>
          </div>
        </div>
        <div className={styles.itemMetadata}>
          <AdminStatus tone={runtimeTone}>
            {copy.supportChatRuntime}: {summary.llmProviderMode}
          </AdminStatus>
          <AdminStatus tone={mode === "rag_only" ? "neutral" : "success"}>
            {mode === "rag_only"
              ? copy.supportChatModeRagOnly
              : mode === "custom"
                ? customModelEndpoint.trim() || copy.supportChatModeCustom
                : activeCatalogModel?.displayName ?? modelCode}
          </AdminStatus>
        </div>
      </header>

      <div className={styles.supportChatFields}>
        <label>
          <FieldCaption required>{copy.supportChatModeLabel}</FieldCaption>
          <select
            name="supportChatMode"
            disabled={busy}
            value={mode}
            onChange={(e) => setMode(e.target.value as SupportChatMode)}
          >
            <option value="catalog">{copy.supportChatModeCatalog}</option>
            <option value="custom">{copy.supportChatModeCustom}</option>
            <option value="rag_only">{copy.supportChatModeRagOnly}</option>
          </select>
        </label>

        {mode === "catalog" && (
          <div style={{ display: "grid", gap: "0.35rem", minWidth: 0 }}>
            <span style={{ fontSize: "0.8125rem", fontWeight: 550 }}>
              <FieldCaption required>{copy.supportChatModelLabel}</FieldCaption>
            </span>
            <ModelSelectDropdown
              ariaLabel={copy.supportChatModelLabel}
              disabled={busy}
              value={modelCode}
              options={llmModels.map((model) => ({
                code: model.code,
                displayName: model.displayName ?? model.code,
                endpoint: model.endpoint,
                subtitle: model.endpoint || model.code,
                locked: !model.enabled,
                lockLabel: !model.enabled ? copy.modelOff : undefined,
              }))}
              onChange={(code) => setModelCode(code)}
            />
          </div>
        )}

        {mode === "custom" && (
          <label>
            <FieldCaption required>{copy.supportChatCustomLabel}</FieldCaption>
            <input
              name="supportChatCustomEndpoint"
              type="text"
              disabled={busy}
              maxLength={150}
              placeholder="google/gemini-2.5-flash-lite"
              value={customModelEndpoint}
              onChange={(e) => setCustomModelEndpoint(e.target.value)}
            />
          </label>
        )}

        <label>
          <FieldCaption required>{copy.supportChatMaxTokens}</FieldCaption>
          <input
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

      <p className={styles.muted}>
        {mode === "rag_only"
          ? copy.supportChatRagOnlyNote
          : mode === "custom"
            ? copy.supportChatCustomNote
            : copy.supportChatCatalogNote}
      </p>

      <div className={styles.formActions}>
        <button className={workspace.primary} disabled={busy} type="submit">
          <Icon name="save" size={16} />
          {busy ? copy.working : copy.supportChatSave}
        </button>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
