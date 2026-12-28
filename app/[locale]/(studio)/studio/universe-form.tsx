"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import type messages from "@/messages/en.json";
import { FieldCaption } from "@/app/form-fields";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import styles from "@/app/workspace.module.css";
import { getThemeStarterPack, THEME_STARTER_PACKS, type ThemePresetId } from "@/modules/universe/creative-config";
import type { TemplateSummary } from "@/modules/universe/template-contracts";
import { requestError } from "./studio-actions";

const created = z.object({ data: z.object({ id: z.uuid() }) });

type Draft = {
  id: string;
  name: string;
  description: string;
  genre: string;
  projectLanguage: string;
  revision: number;
};

export type AvailableTemplates = {
  personal: TemplateSummary[];
  global: TemplateSummary[];
};

export function UniverseForm({ copy, defaultLanguage, destination, universe, preset, templates, folderId, cover, layout = "default", actions,
  onCreated, onBusyChange }: {
  copy: typeof messages.studio;
  defaultLanguage: string;
  destination: string;
  universe?: Draft;
  preset?: { name?: string; template?: "blank" | "verdant"; templateId?: string };
  templates?: AvailableTemplates;
  folderId?: string;
  cover?: { label: string; auto: string; value: string | null; items: { id: string; label: string }[] };
  layout?: "default" | "project-settings" | "dialog";
  actions?: ReactNode;
  onCreated?: (id: string) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const router = useRouter();
  const locale = useLocale();
  const tt = useTranslations("templates");
  const ct = useTranslations("universeUx.creativeConfig");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const initialTemplate = preset?.templateId ?? preset?.template ?? "blank";
  const [selectedTemplate, setSelectedTemplate] = useState<string>(initialTemplate);
  const [themePreset, setThemePreset] = useState<ThemePresetId>("custom");
  const [genreValue, setGenreValue] = useState<string | undefined>(universe?.genre);
  const [descriptionValue, setDescriptionValue] = useState<string | undefined>(universe?.description);
  const [languageEdited, setLanguageEdited] = useState(Boolean(universe));

  const customTemplates = [...(templates?.global ?? []), ...(templates?.personal ?? [])];
  const chosenCustom = customTemplates.find((item) => item.id === selectedTemplate);
  const initialLang = universe?.projectLanguage ?? chosenCustom?.projectLanguage ?? defaultLanguage;
  const normalizedInitialLang = initialLang === "en" || initialLang === "id" ? initialLang : "other";
  const [languageChoice, setLanguageChoice] = useState<string>(normalizedInitialLang);
  const [customLanguage, setCustomLanguage] = useState<string>(initialLang);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    let createdId: string | null = null;

    const isBuiltIn = selectedTemplate === "blank" || selectedTemplate === "verdant";
    const templatePayload = isBuiltIn
      ? { template: selectedTemplate, folderId, ...(selectedTemplate === "blank" ? { themePreset } : {}) }
      : { template: "blank" as const, templateId: selectedTemplate, folderId };

    try {
      const response = await fetch(universe ? `/api/v1/universes/${universe.id}` : "/api/v1/universes", {
        method: universe ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fields.get("name"),
          description: fields.get("description"),
          genre: fields.get("genre"),
          projectLanguage: fields.get("language"),
          ...(universe ? { revision: universe.revision, ...(cover && { coverAssetId: fields.get("cover") || null }) }
            : templatePayload),
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        if (code === "VALIDATION_ERROR") {
          setError(copy.validation);
        } else if (code === "PLAN_LIMIT_REACHED") {
          notifyError(copy.planLimit);
        } else if (code === "UNAUTHENTICATED") {
          notifyError(copy.unauthenticated);
        } else if (code === "NOT_FOUND") {
          notifyError(copy.notFound);
        } else if (code === "REVISION_CONFLICT") {
          notifyError(copy.conflict);
        } else {
          notifyError(copy.unavailable);
        }
        return;
      }
      const result = created.parse(await response.json());
      if (!universe) {
        if (onCreated) createdId = result.data.id;
        else router.push(`${destination}/${result.data.id}`);
      } else {
        notifySuccess(copy.saved);
      }
      if (universe || !onCreated) router.refresh();
    } catch {
      notifyError(copy.unavailable);
    } finally {
      setBusy(false);
      onBusyChange?.(false);
      if (createdId) onCreated?.(createdId);
    }
  }

  return (
    <form
      className={styles.form}
      data-layout={layout}
      data-theme-preset={!universe && selectedTemplate === "blank" ? "visible" : undefined}
      onSubmit={save}
    >
      <label data-field="name"><FieldCaption required>{copy.name}</FieldCaption>
        <input defaultValue={universe?.name ?? preset?.name ?? ""} maxLength={120} name="name" placeholder={copy.namePlaceholder} required />
      </label>
      <label data-field="description"><FieldCaption>{copy.descriptionField}</FieldCaption>
        <textarea value={descriptionValue ?? chosenCustom?.description ?? ""} onChange={(event) => setDescriptionValue(event.target.value)} maxLength={2000} name="description" placeholder={copy.descriptionPlaceholder} />
      </label>
      <label data-field="genre"><FieldCaption>{copy.genre}</FieldCaption>
        <input
          value={genreValue ?? chosenCustom?.genre ?? ""}
          onChange={(e) => setGenreValue(e.target.value)}
          maxLength={80}
          name="genre"
          placeholder={copy.genrePlaceholder}
        />
      </label>
      {!universe && selectedTemplate === "blank" && (
        <div data-field="themePreset" style={{ display: "grid", gap: "0.35rem" }}>
          <label>
            <FieldCaption>{ct("themeStarterField")}</FieldCaption>
            <select
              value={themePreset}
              onChange={(event) => {
                const next = event.target.value as ThemePresetId;
                setThemePreset(next);
                const pack = getThemeStarterPack(next);
                if (pack) {
                  const localized = locale === "id" ? pack.idCopy : pack.en;
                  if (localized.genre) setGenreValue(localized.genre);
                }
              }}
            >
              {THEME_STARTER_PACKS.map((pack) => {
                const localized = locale === "id" ? pack.idCopy : pack.en;
                return <option key={pack.id} value={pack.id}>{localized.name}</option>;
              })}
            </select>
          </label>
          {themePreset !== "custom" && (
            <small style={{ color: "var(--text-muted)", lineHeight: 1.45 }}>
              {(() => {
                const pack = getThemeStarterPack(themePreset);
                if (!pack) return "";
                return locale === "id" ? pack.idCopy.tagline : pack.en.tagline;
              })()}
            </small>
          )}
        </div>
      )}
      <div data-field="language" style={{ display: "grid", gap: "0.35rem" }}>
        <label><FieldCaption required>{copy.language}</FieldCaption>
          <select
            name={languageChoice === "other" ? undefined : "language"}
            required={languageChoice !== "other"}
            value={languageChoice}
            onChange={(event) => {
              const val = event.target.value;
              setLanguageEdited(true);
              setLanguageChoice(val);
              if (val === "en" || val === "id") setCustomLanguage(val);
            }}
          >
            <option value="en">{copy.english} (en)</option>
            <option value="id">{copy.indonesian} (id)</option>
            <option value="other">{copy.otherLanguage}</option>
          </select>
        </label>
        {languageChoice === "other" && (
          <label className="studioField">
            <FieldCaption required>{copy.otherLanguage}</FieldCaption>
            <input
            aria-label={copy.otherLanguage}
            maxLength={35}
            name="language"
            placeholder={copy.languagePlaceholder}
            required
            value={customLanguage}
            onChange={(event) => { setLanguageEdited(true); setCustomLanguage(event.target.value); }}
          />
          </label>
        )}
      </div>
      {!universe && (
        <div data-field="template" style={{ display: "grid", gap: "0.35rem" }}>
          <label>
            <FieldCaption required>{copy.template}</FieldCaption>
            <select
              data-template-select="true"
              name="template"
              required
              value={selectedTemplate}
              onChange={(event) => {
                const nextId = event.target.value;
                setSelectedTemplate(nextId);
                const nextCustom = customTemplates.find((item) => item.id === nextId);
                if (!languageEdited) {
                  const lang = nextCustom?.projectLanguage ?? defaultLanguage;
                  setLanguageChoice(lang === "en" || lang === "id" ? lang : "other");
                  setCustomLanguage(lang);
                }
              }}
            >
              <optgroup label={tt("builtInGroup")}>
                <option value="blank">{copy.blank}</option>
                <option value="verdant">{copy.demo}</option>
              </optgroup>
              {templates && templates.global.length > 0 && (
                <optgroup label={tt("globalGroup")}>
                  {templates.global.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </optgroup>
              )}
              {templates && templates.personal.length > 0 && (
                <optgroup label={tt("personalGroup")}>
                  {templates.personal.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {selectedTemplate !== "blank" && (
            <small style={{ color: "var(--text-muted)", lineHeight: 1.45 }}>
              {selectedTemplate === "verdant"
                ? tt("verdantDescription")
                : chosenCustom
                  ? [
                      chosenCustom.description,
                      `${tt("statsCharacters", { count: chosenCustom.stats.characters })} · ${tt("statsWorld", { count: chosenCustom.stats.locations + chosenCustom.stats.worldRecords })} · ${tt("statsStories", { count: chosenCustom.stats.stories })} · ${tt("statsAssets", { count: chosenCustom.stats.assets })}`,
                    ].filter(Boolean).join(" — ")
                  : null}
            </small>
          )}
        </div>
      )}
      {cover && <label data-field="cover"><FieldCaption>{cover.label}</FieldCaption>
        <select name="cover" defaultValue={cover.value ?? ""}>
          <option value="">{cover.auto}</option>
          {cover.items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>}
      <div className={styles.formActions} data-form-actions>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.formButtonRow} data-action-row>
          {actions}
          <button className={styles.primary} disabled={busy} type="submit">
            {busy ? copy.working : (universe ? copy.save : copy.create)}
          </button>
        </div>
      </div>
    </form>
  );
}
