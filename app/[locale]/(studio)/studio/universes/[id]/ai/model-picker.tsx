"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { z } from "zod";
import { FieldCaption } from "@/app/form-fields";
import { ModelSelectDropdown, type ModelSelectOption } from "@/app/model-select-dropdown";
import { Icon } from "@/app/studio-icon";
import {
  formatModelTierLabel,
  getModelBestFor,
  pickRecommendedModelCode,
} from "@/modules/generation/model-presentation";
import type { ModelKind } from "@/modules/generation/model-registry";
import css from "./ai-studio.module.css";

const durationSpecSchema = z.object({
  mode: z.enum(["enum", "range"]),
  allowedSeconds: z.array(z.number()).optional(),
  minSeconds: z.number().optional(),
  maxSeconds: z.number().optional(),
  defaultSeconds: z.number(),
});

const modelCapabilitiesSchema = z.object({
  minReferences: z.number().optional(),
  maxReferences: z.number().optional(),
  durationSeconds: z.number().optional(),
  durationSpec: durationSpecSchema.optional(),
  endFrameParam: z.string().nullable().optional(),
  creditsPerSecond: z.number().optional(),
  supportsNativeAudio: z.boolean().optional(),
  supportsAudioInput: z.boolean().optional(),
  requiresVideoInput: z.boolean().optional(),
  requiresAudioInput: z.boolean().optional(),
  supportedAspectRatios: z.array(z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"])).optional(),
  supportsNegativePrompt: z.boolean().optional(),
  language: z.enum(["en", "id"]).optional(),
  resolutionPricing: z.record(z.string(), z.object({ credits: z.number(), costMicroUsd: z.number() })).optional(),
  videoRateByResolution: z.record(z.string(), z.object({
    creditsPerSecond: z.number(),
    costMicroUsdPerSecond: z.number(),
    audioCreditsPerSecond: z.number().optional(),
    audioCostMicroUsdPerSecond: z.number().optional(),
  })).optional(),
}).passthrough();

const modelSchema = z.object({
  code: z.string(),
  displayName: z.string(),
  kind: z.enum(["image", "video", "llm", "audio"]),
  tier: z.enum(["draft", "standard", "premium"]),
  credits: z.number(),
  minReferences: z.number().optional(),
  maxReferences: z.number().optional(),
  durationSeconds: z.number().optional(),
  language: z.enum(["en", "id"]).optional(),
  capabilities: modelCapabilitiesSchema.optional(),
  allowedByPlan: z.boolean().optional(),
  requiredPlan: z.string().nullable().optional(),
  monthlyCap: z.number().nullable().optional(),
  provider: z.string(),
});

const modelsResponseSchema = z.object({
  data: z.object({
    planCode: z.string(),
    models: z.array(modelSchema),
    groups: z.object({
      image: z.array(modelSchema),
      video: z.array(modelSchema),
      llm: z.array(modelSchema),
      audio: z.array(modelSchema),
    }),
  }),
});

export type SelectableAiModel = z.infer<typeof modelSchema>;

export function ModelPicker({
  kind,
  universeId,
  value,
  onChange,
  onModelsLoaded,
  languageFilter,
  disabled = false,
  allowAudioInput = false,
  label,
}: {
  kind: ModelKind;
  universeId?: string;
  value: string;
  onChange: (modelCode: string, model: SelectableAiModel | undefined) => void;
  onModelsLoaded?: (models: SelectableAiModel[]) => void;
  languageFilter?: "en" | "id";
  disabled?: boolean;
  allowAudioInput?: boolean;
  label?: string;
}) {
  const locale = useLocale();
  const isId = locale === "id";
  const [models, setModels] = useState<SelectableAiModel[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/v1/ai/models${universeId ? `?universeId=${encodeURIComponent(universeId)}` : ""}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!active || !json) return;
        const parsed = modelsResponseSchema.safeParse(json);
        if (!parsed.success) return;
        const list = (parsed.data.data.groups[kind] ?? []).filter((model) =>
          model.code !== "video-lipsync" && !model.capabilities?.requiresVideoInput && (allowAudioInput || !model.capabilities?.requiresAudioInput));
        setModels(list);
        onModelsLoaded?.(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kind, onModelsLoaded, universeId, allowAudioInput]);

  const filtered = useMemo(
    () => models.filter((m) =>
      m.code !== "audio-scribe"
      && !m.capabilities?.hiddenFromGenericPicker
      && (!languageFilter || !m.language || m.language === languageFilter)),
    [models, languageFilter],
  );

  const recommendedCode = useMemo(
    () => pickRecommendedModelCode(filtered, kind, locale),
    [filtered, kind, locale],
  );

  useEffect(() => {
    if (loading) return;
    if (!filtered.length) {
      if (value !== "") {
        onChange("", undefined);
      }
      return;
    }
    const current = filtered.find((m) => m.code === value);
    if (!current || current.allowedByPlan === false) {
      const preferred =
        (recommendedCode ? filtered.find((m) => m.code === recommendedCode) : undefined)
        ?? filtered.find((m) => m.allowedByPlan !== false)
        ?? filtered[0];
      if (preferred && preferred.code !== value) {
        onChange(preferred.code, preferred);
      }
    }
  }, [loading, filtered, recommendedCode, value, onChange]);

  const selected = filtered.find((m) => m.code === value);
  const groupTitle =
    label ??
    (isId
      ? kind === "image"
        ? "Model Gambar"
        : kind === "video"
          ? "Model Video"
          : kind === "llm"
            ? "Model LLM (Storyboard & Naskah)"
            : "Model Suara"
      : kind === "image"
        ? "Image Model"
        : kind === "video"
          ? "Video Model"
          : kind === "llm"
            ? "LLM Model (Storyboard & Script)"
            : "Voice Model");

  const options: ModelSelectOption[] = filtered.map((model) => {
    const locked = model.allowedByPlan === false;
    const subParts: string[] = [];
    const spec = model.capabilities?.durationSpec;
    if (spec?.mode === "enum" && spec.allowedSeconds && spec.allowedSeconds.length > 0) {
      subParts.push(`${spec.allowedSeconds.join("/")}s`);
    } else if (spec?.mode === "range" && spec.minSeconds && spec.maxSeconds) {
      subParts.push(`${spec.minSeconds}–${spec.maxSeconds}s`);
    } else if (model.durationSeconds) {
      subParts.push(`${model.durationSeconds}s`);
    }
    if (model.capabilities?.endFrameParam) {
      subParts.push("start–end frame");
    }
    if (model.maxReferences && model.maxReferences > 0) {
      subParts.push(isId ? `maks ${model.maxReferences} ref` : `up to ${model.maxReferences} refs`);
    }
    if (model.monthlyCap) {
      subParts.push(isId ? `maks ${model.monthlyCap}/bln` : `max ${model.monthlyCap}/mo`);
    }
    return {
      code: model.code,
      displayName: model.displayName,
      bestFor: getModelBestFor(model.code, locale),
      subtitle: subParts.join(" · ") || undefined,
      tier: model.tier,
      tierLabel: formatModelTierLabel(model.tier, locale),
      recommended: model.code === recommendedCode,
      recommendedLabel: isId ? "Rekomendasi" : "Recommended",
      rightText: `${model.credits} cr`,
      locked,
      lockLabel: locked ? (model.requiredPlan ?? "Upgrade") : undefined,
    };
  });

  return (
    <div className={css.field}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <FieldCaption required>{groupTitle}</FieldCaption>
        {selected && (
          <small className={css.muted}>
            {selected.credits} {isId ? "kredit" : "credits"} · {selected.tier}
            {selected.durationSeconds ? ` · ${selected.durationSeconds}s` : ""}
          </small>
        )}
      </div>
      <ModelSelectDropdown
        ariaLabel={groupTitle}
        options={options}
        value={selected?.code ?? value}
        disabled={disabled}
        loading={loading}
        loadingText={isId ? "Memuat model..." : "Loading models..."}
        emptyText={isId ? "Tidak ada model tersedia" : "No models available"}
        onChange={(code) => {
          const picked = filtered.find((m) => m.code === code);
          onChange(code, picked);
        }}
      />
      {!loading && filtered.length === 0 && (
        <small className={css.muted} role="status">
          {isId
            ? "Semua model untuk kategori ini sedang tidak tersedia saat ini."
            : "No models are currently available for this category."}
        </small>
      )}
      {filtered.some((m) => m.allowedByPlan === false) && (
        <small className={css.muted} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Icon name="lock" size={12} />
          {isId ? "Beberapa model terkunci pada paket saat ini." : "Some models require a higher plan."}{" "}
          <Link href={`/${locale}/studio/billing`} style={{ textDecoration: "underline" }}>
            {isId ? "Upgrade paket" : "Upgrade plan"}
          </Link>
        </small>
      )}
    </div>
  );
}
