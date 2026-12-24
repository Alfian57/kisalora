"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { z } from "zod";
import { Icon } from "@/app/studio-icon";
import type { ModelKind } from "@/modules/generation/model-registry";
import css from "./ai-studio.module.css";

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
  value,
  onChange,
  languageFilter,
  disabled = false,
  label,
}: {
  kind: ModelKind;
  value: string;
  onChange: (modelCode: string, model: SelectableAiModel | undefined) => void;
  languageFilter?: "en" | "id";
  disabled?: boolean;
  label?: string;
}) {
  const locale = useLocale();
  const [models, setModels] = useState<SelectableAiModel[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/ai/models", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: unknown) => {
        if (!active || !json) return;
        const parsed = modelsResponseSchema.safeParse(json);
        if (!parsed.success) return;
        const list = parsed.data.data.groups[kind] ?? [];
        setModels(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kind]);

  const filtered = languageFilter
    ? models.filter((m) => !m.language || m.language === languageFilter)
    : models;

  useEffect(() => {
    if (!filtered.length) return;
    const current = filtered.find((m) => m.code === value);
    if (!current || current.allowedByPlan === false) {
      const firstAllowed = filtered.find((m) => m.allowedByPlan !== false) ?? filtered[0];
      if (firstAllowed && firstAllowed.code !== value) {
        onChange(firstAllowed.code, firstAllowed);
      }
    }
  }, [filtered, value, onChange]);

  const selected = filtered.find((m) => m.code === value);
  const groupTitle =
    label ??
    (locale === "id"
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

  return (
    <div className={css.field}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>{groupTitle}</span>
        {selected && (
          <small className={css.muted}>
            {selected.credits} {locale === "id" ? "kredit" : "credits"} · {selected.tier}
            {selected.durationSeconds ? ` · ${selected.durationSeconds}s` : ""}
          </small>
        )}
      </div>
      <select
        aria-label={groupTitle}
        disabled={disabled || loading || filtered.length === 0}
        value={selected?.code ?? value}
        onChange={(e) => {
          const picked = filtered.find((m) => m.code === e.target.value);
          onChange(e.target.value, picked);
        }}
      >
        {loading && <option value={value}>{locale === "id" ? "Memuat model..." : "Loading models..."}</option>}
        {!loading && filtered.length === 0 && (
          <option value={value}>{locale === "id" ? "Tidak ada model tersedia" : "No models available"}</option>
        )}
        {filtered.map((model) => {
          const locked = model.allowedByPlan === false;
          const capText = model.monthlyCap ? ` (${locale === "id" ? `maks ${model.monthlyCap}/bln` : `max ${model.monthlyCap}/mo`})` : "";
          const lockText = locked
            ? ` [${locale === "id" ? `Perlu ${model.requiredPlan ?? "upgrade"}` : `Requires ${model.requiredPlan ?? "upgrade"}`}]`
            : "";
          return (
            <option key={model.code} value={model.code} disabled={locked}>
              {model.displayName} — {model.credits} cr{capText}{lockText}
            </option>
          );
        })}
      </select>
      {filtered.some((m) => m.allowedByPlan === false) && (
        <small className={css.muted} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Icon name="lock" size={12} />
          {locale === "id" ? "Beberapa model terkunci pada paket saat ini." : "Some models require a higher plan."}{" "}
          <Link href={`/${locale}/studio/billing`} style={{ textDecoration: "underline" }}>
            {locale === "id" ? "Upgrade paket" : "Upgrade plan"}
          </Link>
        </small>
      )}
    </div>
  );
}
