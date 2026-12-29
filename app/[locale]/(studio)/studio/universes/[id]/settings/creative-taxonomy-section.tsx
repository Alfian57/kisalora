"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import {
  sanitizeSlug,
  type CustomCharacterField,
  type CustomTaxonomyItem,
  type CustomWorldCategory,
} from "@/modules/universe/creative-config";
import styles from "./creative-config-editor.module.css";

export function TaxonomyListEditor({
  title,
  hint,
  items,
  onChange,
  placeholder,
}: {
  title: string;
  hint: string;
  items: CustomTaxonomyItem[];
  onChange: (next: CustomTaxonomyItem[]) => void;
  placeholder: string;
}) {
  const t = useTranslations("universeUx.creativeConfig");
  const [draft, setDraft] = useState("");

  function addItem() {
    const label = draft.trim();
    if (!label || items.length >= 24) return;
    const slug = sanitizeSlug(label);
    if (items.some((item) => item.slug === slug)) return;
    onChange([...items, { slug, label }]);
    setDraft("");
  }

  return (
    <details className={styles.section}>
      <summary>
        <span>{title}</span>
        <span className={styles.summaryMeta}>{t("itemCount", { count: items.length })}</span>
      </summary>
      <div className={styles.sectionBody}>
        <p className={styles.hint}>{hint}</p>
        {items.map((item, idx) => (
          <div key={item.slug} className={styles.taxRow}>
            <label className="studioField">
              <FieldCaption required>{t("labelField")}</FieldCaption>
              <input required placeholder={t("labelField")}
              value={item.label}
              maxLength={60}
              aria-label={t("labelField")}
              onChange={(e) => {
                const next = [...items];
                next[idx] = { ...item, label: e.target.value };
                onChange(next);
              }}
            />
            </label>
            <label className="studioField">
              <FieldCaption required>{t("slugField")}</FieldCaption>
              <input required placeholder={t("slugField")}
              value={item.slug}
              maxLength={48}
              aria-label={t("slugField")}
              onChange={(e) => {
                const next = [...items];
                next[idx] = { ...item, slug: sanitizeSlug(e.target.value) };
                onChange(next);
              }}
            />
            </label>
            <div className={styles.rowActions}>
              <Tooltip content={t("remove")}>
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={t("remove")}
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        ))}
        <div className={styles.taxRow}>
          <label className="studioField">
            <FieldCaption>{t("labelField")}</FieldCaption>
            <input
            value={draft}
            maxLength={60}
            placeholder={placeholder}
            aria-label={title}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addItem();
              }
            }}
          />
          </label>
          <span />
          <button type="button" className={styles.ghostBtn} disabled={!draft.trim() || items.length >= 24} onClick={addItem}>
            <Icon name="plus" size={14} />
            {t("addItem")}
          </button>
        </div>
      </div>
    </details>
  );
}

export function WorldCategoriesEditor({
  items,
  onChange,
}: {
  items: CustomWorldCategory[];
  onChange: (next: CustomWorldCategory[]) => void;
}) {
  const t = useTranslations("universeUx.creativeConfig");
  const [name, setName] = useState("");
  const [sectionsRaw, setSectionsRaw] = useState("");

  function addCategory() {
    const label = name.trim();
    if (!label || items.length >= 24) return;
    const slug = sanitizeSlug(label);
    if (items.some((c) => c.slug === slug)) return;
    const sections = sectionsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10)
      .map((s) => ({ key: sanitizeSlug(s), label: s }));
    onChange([...items, { slug, label, description: "", sections }]);
    setName("");
    setSectionsRaw("");
  }

  return (
    <details className={styles.section}>
      <summary>
        <span>{t("worldCategoriesTitle")}</span>
        <span className={styles.summaryMeta}>{t("itemCount", { count: items.length })}</span>
      </summary>
      <div className={styles.sectionBody}>
        <p className={styles.hint}>{t("worldCategoriesHint")}</p>
        {items.map((cat, idx) => (
          <div key={cat.slug} className={styles.worldCatCard}>
            <div className={styles.taxRow}>
              <label className="studioField">
                <FieldCaption required>{t("labelField")}</FieldCaption>
                <input required placeholder={t("labelField")}
                value={cat.label}
                maxLength={60}
                aria-label={t("labelField")}
                onChange={(e) => {
                  const next = [...items];
                  next[idx] = { ...cat, label: e.target.value };
                  onChange(next);
                }}
              />
              </label>
              <label className="studioField">
                <FieldCaption>{t("worldSectionsLabel")}</FieldCaption>
                <input
                value={cat.sections.map((s) => s.label).join(", ")}
                placeholder={t("worldSectionsPlaceholder")}
                aria-label={t("worldSectionsLabel")}
                onChange={(e) => {
                  const parsed = e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 12)
                    .map((s) => ({ key: sanitizeSlug(s), label: s }));
                  const next = [...items];
                  next[idx] = { ...cat, sections: parsed };
                  onChange(next);
                }}
              />
              </label>
              <Tooltip content={t("remove")}>
                <button
                  type="button"
                  className={styles.iconBtn}
                  aria-label={t("remove")}
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </Tooltip>
            </div>
          </div>
        ))}
        <div className={styles.taxRow}>
          <label className="studioField">
            <FieldCaption>{t("labelField")}</FieldCaption>
            <input
            value={name}
            maxLength={60}
            placeholder={t("worldCategoryPlaceholder")}
            aria-label={t("worldCategoryPlaceholder")}
            onChange={(e) => setName(e.target.value)}
          />
          </label>
          <label className="studioField">
            <FieldCaption>{t("worldSectionsLabel")}</FieldCaption>
            <input
            value={sectionsRaw}
            maxLength={240}
            placeholder={t("worldSectionsPlaceholder")}
            aria-label={t("worldSectionsLabel")}
            onChange={(e) => setSectionsRaw(e.target.value)}
          />
          </label>
          <button type="button" className={styles.ghostBtn} disabled={!name.trim() || items.length >= 24} onClick={addCategory}>
            <Icon name="plus" size={14} />
            {t("addCategory")}
          </button>
        </div>
      </div>
    </details>
  );
}

export function CharacterFieldsEditor({
  hideSpecies,
  speciesLabel,
  customFields,
  onChange,
}: {
  hideSpecies: boolean;
  speciesLabel: string;
  customFields: CustomCharacterField[];
  onChange: (next: { hideSpecies: boolean; speciesLabel: string; customFields: CustomCharacterField[] }) => void;
}) {
  const t = useTranslations("universeUx.creativeConfig");
  const [label, setLabel] = useState("");
  const [placeholder, setPlaceholder] = useState("");

  function addField() {
    const clean = label.trim();
    if (!clean || customFields.length >= 20) return;
    const id = sanitizeSlug(clean);
    if (customFields.some((f) => f.id === id)) return;
    onChange({
      hideSpecies,
      speciesLabel,
      customFields: [...customFields, { id, label: clean, placeholder: placeholder.trim() }],
    });
    setLabel("");
    setPlaceholder("");
  }

  return (
    <details className={styles.section}>
      <summary>
        <span>{t("characterFieldsTitle")}</span>
        <span className={styles.summaryMeta}>{t("itemCount", { count: customFields.length })}</span>
      </summary>
      <div className={styles.sectionBody}>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={hideSpecies}
            onChange={(e) => onChange({ hideSpecies: e.target.checked, speciesLabel, customFields })}
          />
          <span>{t("hideSpeciesField")}</span>
        </label>
        {!hideSpecies && (
          <label className={styles.field}>
            <FieldCaption>{t("speciesRenameLabel")}</FieldCaption>
            <input
              value={speciesLabel}
              maxLength={60}
              placeholder={t("speciesRenamePlaceholder")}
              onChange={(e) => onChange({ hideSpecies, speciesLabel: e.target.value, customFields })}
            />
          </label>
        )}
        {customFields.map((field, idx) => (
          <div key={field.id} className={styles.taxRow}>
            <label className="studioField">
              <FieldCaption required>{t("labelField")}</FieldCaption>
              <input required placeholder={t("labelField")}
              value={field.label}
              maxLength={60}
              aria-label={t("labelField")}
              onChange={(e) => {
                const next = [...customFields];
                next[idx] = { ...field, label: e.target.value };
                onChange({ hideSpecies, speciesLabel, customFields: next });
              }}
            />
            </label>
            <label className="studioField">
              <FieldCaption>{t("placeholderField")}</FieldCaption>
              <input
              value={field.placeholder}
              maxLength={120}
              placeholder={t("placeholderField")}
              aria-label={t("placeholderField")}
              onChange={(e) => {
                const next = [...customFields];
                next[idx] = { ...field, placeholder: e.target.value };
                onChange({ hideSpecies, speciesLabel, customFields: next });
              }}
            />
            </label>
            <Tooltip content={t("remove")}>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label={t("remove")}
                onClick={() => onChange({
                  hideSpecies,
                  speciesLabel,
                  customFields: customFields.filter((_, i) => i !== idx),
                })}
              >
                <Icon name="trash" size={14} />
              </button>
            </Tooltip>
          </div>
        ))}
        <div className={styles.taxRow}>
          <label className="studioField">
            <FieldCaption>{t("labelField")}</FieldCaption>
            <input
            value={label}
            maxLength={60}
            placeholder={t("customFieldPlaceholder")}
            aria-label={t("customFieldPlaceholder")}
            onChange={(e) => setLabel(e.target.value)}
          />
          </label>
          <label className="studioField">
            <FieldCaption>{t("placeholderField")}</FieldCaption>
            <input
            value={placeholder}
            maxLength={120}
            placeholder={t("placeholderField")}
            aria-label={t("placeholderField")}
            onChange={(e) => setPlaceholder(e.target.value)}
          />
          </label>
          <button type="button" className={styles.ghostBtn} disabled={!label.trim() || customFields.length >= 20} onClick={addField}>
            <Icon name="plus" size={14} />
            {t("addField")}
          </button>
        </div>
      </div>
    </details>
  );
}
