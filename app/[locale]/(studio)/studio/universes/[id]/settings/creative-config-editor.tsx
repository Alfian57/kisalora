"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  buildCreativeConfigFromPreset,
  CURATED_ACCENT_SWATCHES,
  effectiveUniverseSpectrumAxes,
  normalizeCreativeConfig,
  sanitizeSlug,
  THEME_STARTER_PACKS,
  type CustomSpectrumAxis,
  type NormalizedCreativeConfig,
  type ThemePresetId,
  type UniverseCreativeConfig,
} from "@/modules/universe/creative-config";
import { useEditorSaveShortcut } from "../use-editor-save-shortcut";
import {
  CharacterFieldsEditor,
  TaxonomyListEditor,
  WorldCategoriesEditor,
} from "./creative-taxonomy-section";
import styles from "./creative-config-editor.module.css";

export function CreativeConfigEditor({
  universeId,
  initialRevision,
  initialConfig,
}: {
  universeId: string;
  initialRevision: number;
  initialConfig?: UniverseCreativeConfig | null;
}) {
  const t = useTranslations("universeUx.creativeConfig");
  const locale = useLocale();
  const router = useRouter();
  const [revision, setRevision] = useState(initialRevision);
  const [config, setConfig] = useState<NormalizedCreativeConfig>(() => {
    const normalized = normalizeCreativeConfig(initialConfig);
    return {
      ...normalized,
      personaSpectrumAxes: effectiveUniverseSpectrumAxes(normalized, locale),
    };
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newAxisLeft, setNewAxisLeft] = useState("");
  const [newAxisRight, setNewAxisRight] = useState("");

  function update(patch: Partial<NormalizedCreativeConfig>) {
    setConfig((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  }

  function applyStarterPack(presetId: ThemePresetId) {
    const built = buildCreativeConfigFromPreset(presetId, locale);
    setConfig(built);
    setDirty(true);
    notifySuccess(t("packAppliedNotice"));
  }

  function addSpectrumAxis() {
    const left = newAxisLeft.trim();
    const right = newAxisRight.trim();
    if (!left || !right || config.personaSpectrumAxes.length >= 16) return;
    const id = sanitizeSlug(`${left}-${right}`);
    if (config.personaSpectrumAxes.some((a) => a.id === id)) return;
    update({
      personaSpectrumAxes: [
        ...config.personaSpectrumAxes,
        { id, leftLabel: left, rightLabel: right, defaultValue: 50 },
      ],
    });
    setNewAxisLeft("");
    setNewAxisRight("");
  }

  function moveAxis(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= config.personaSpectrumAxes.length) return;
    const next = [...config.personaSpectrumAxes];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    update({ personaSpectrumAxes: next });
  }

  const save = useCallback(async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, creativeConfig: config }),
      });
      if (!response.ok) {
        notifyError(response.status === 409 ? t("conflict") : t("saveFailed"));
        return;
      }
      const json = (await response.json()) as { data?: { revision?: number } };
      if (typeof json.data?.revision === "number") setRevision(json.data.revision);
      setDirty(false);
      notifySuccess(t("saved"));
      router.refresh();
    } catch {
      notifyError(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }, [config, dirty, revision, router, saving, t, universeId]);

  useEditorSaveShortcut({
    enabled: true,
    dirty,
    onSave: () => { void save(); },
  });

  return (
    <section className={styles.panel} aria-labelledby="creative-system-heading">
      <div className={styles.header}>
        <div className={styles.headerText}>
          <h2 id="creative-system-heading">
            <Icon name="tune" size={18} />
            {t("title")}
          </h2>
          <p>{t("subtitle")}</p>
        </div>
        <div className={styles.saveRow}>
          {dirty && <span className={styles.dirtyHint}>{t("unsavedChanges")}</span>}
          <Tooltip content={t("save")} shortcut="Ctrl+S" wrapDisabled>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              <Icon name="save" size={14} />
              {saving ? t("saving") : t("save")}
            </button>
          </Tooltip>
        </div>
      </div>

      <details className={styles.section} open>
        <summary>
          <span>{t("themePacksTitle")}</span>
          <span className={styles.summaryMeta}>{t("themePacksHint")}</span>
        </summary>
        <div className={styles.sectionBody}>
          <div className={styles.packGrid}>
            {THEME_STARTER_PACKS.map((pack) => {
              const copy = locale === "id" ? pack.idCopy : pack.en;
              const active = config.themePreset === pack.id;
              return (
                <button
                  key={pack.id}
                  type="button"
                  className={styles.packCard}
                  aria-pressed={active}
                  onClick={() => applyStarterPack(pack.id)}
                >
                  <span className={styles.packTop}>
                    <i className={styles.packDot} style={{ backgroundColor: pack.accentColor ?? "#d6b56e" }} aria-hidden="true" />
                    {copy.name}
                  </span>
                  <span className={styles.packTagline}>{copy.tagline}</span>
                </button>
              );
            })}
          </div>
        </div>
      </details>

      <details className={styles.section} open>
        <summary>
          <span>{t("visualStyleTitle")}</span>
          <span className={styles.summaryMeta}>{t("visualStyleMeta")}</span>
        </summary>
        <div className={styles.sectionBody}>
          <label className={styles.field}>
            <FieldCaption>{t("visualStyleLabel")}</FieldCaption>
            <textarea
              rows={3}
              maxLength={600}
              value={config.visualStyleDirective}
              placeholder={t("visualStylePlaceholder")}
              onChange={(e) => update({ visualStyleDirective: e.target.value })}
            />
          </label>
          <div className={styles.field}>
            <FieldCaption informational>{t("accentColorLabel")}</FieldCaption>
            <div className={styles.swatchRow}>
              <button
                type="button"
                className={styles.swatchBtn}
                aria-pressed={!config.accentColor}
                onClick={() => update({ accentColor: null })}
              >
                <span className={styles.swatchChip} style={{ backgroundColor: "#d6b56e" }} aria-hidden="true" />
                {t("accentDefault")}
              </button>
              {CURATED_ACCENT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  className={styles.swatchBtn}
                  aria-pressed={config.accentColor?.toLowerCase() === swatch.hex.toLowerCase()}
                  onClick={() => update({ accentColor: swatch.hex })}
                >
                  <span className={styles.swatchChip} style={{ backgroundColor: swatch.hex }} aria-hidden="true" />
                  {locale === "id" ? swatch.labelId : swatch.labelEn}
                </button>
              ))}
            </div>
          </div>
        </div>
      </details>

      <details className={styles.section} open>
        <summary>
          <span>{t("spectrumTitle")}</span>
          <span className={styles.summaryMeta}>{t("itemCount", { count: config.personaSpectrumAxes.length })}</span>
        </summary>
        <div className={styles.sectionBody}>
          <p className={styles.hint}>{t("spectrumHint")}</p>
          {config.personaSpectrumAxes.map((axis: CustomSpectrumAxis, idx: number) => (
            <div key={axis.id} className={styles.axisRow}>
              <label className="studioField">
                <FieldCaption required>{t("axisLeftLabel")}</FieldCaption>
                <input required placeholder={t("axisLeftPlaceholder")}
                value={axis.leftLabel}
                maxLength={48}
                aria-label={t("axisLeftPlaceholder")}
                onChange={(e) => {
                  const next = [...config.personaSpectrumAxes];
                  next[idx] = { ...axis, leftLabel: e.target.value };
                  update({ personaSpectrumAxes: next });
                }}
              />
              </label>
              <label className="studioField">
                <FieldCaption required>{t("axisRightLabel")}</FieldCaption>
                <input required placeholder={t("axisRightPlaceholder")}
                value={axis.rightLabel}
                maxLength={48}
                aria-label={t("axisRightPlaceholder")}
                onChange={(e) => {
                  const next = [...config.personaSpectrumAxes];
                  next[idx] = { ...axis, rightLabel: e.target.value };
                  update({ personaSpectrumAxes: next });
                }}
              />
              </label>
              <div className={styles.rowActions}>
                <Tooltip content={t("moveUp")} wrapDisabled>
                  <button type="button" className={styles.iconBtn} disabled={idx === 0}
                    aria-label={t("moveUp")} onClick={() => moveAxis(idx, -1)}>
                    <Icon name="chevronUp" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content={t("moveDown")} wrapDisabled>
                  <button type="button" className={styles.iconBtn} disabled={idx === config.personaSpectrumAxes.length - 1}
                    aria-label={t("moveDown")} onClick={() => moveAxis(idx, 1)}>
                    <Icon name="chevronDown" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content={t("remove")} wrapDisabled>
                  <button type="button" className={styles.iconBtn}
                    disabled={config.personaSpectrumAxes.length <= 1}
                    aria-label={t("remove")}
                    onClick={() => update({ personaSpectrumAxes: config.personaSpectrumAxes.filter((_, i) => i !== idx) })}>
                    <Icon name="trash" size={14} />
                  </button>
                </Tooltip>
              </div>
            </div>
          ))}
          <div className={styles.axisRow}>
            <label className="studioField">
              <FieldCaption>{t("axisLeftLabel")}</FieldCaption>
              <input
              value={newAxisLeft}
              maxLength={48}
              placeholder={t("axisLeftPlaceholder")}
              aria-label={t("axisLeftPlaceholder")}
              onChange={(e) => setNewAxisLeft(e.target.value)}
            />
            </label>
            <label className="studioField">
              <FieldCaption>{t("axisRightLabel")}</FieldCaption>
              <input
              value={newAxisRight}
              maxLength={48}
              placeholder={t("axisRightPlaceholder")}
              aria-label={t("axisRightPlaceholder")}
              onChange={(e) => setNewAxisRight(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSpectrumAxis(); } }}
            />
            </label>
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={!newAxisLeft.trim() || !newAxisRight.trim() || config.personaSpectrumAxes.length >= 16}
              onClick={addSpectrumAxis}
            >
              <Icon name="plus" size={14} />
              {t("addAxis")}
            </button>
          </div>
        </div>
      </details>

      <WorldCategoriesEditor
        items={config.worldCategories}
        onChange={(worldCategories) => update({ worldCategories })}
      />
      <TaxonomyListEditor
        title={t("placeTypesTitle")}
        hint={t("placeTypesHint")}
        items={config.placeTypes}
        placeholder={t("placeTypePlaceholder")}
        onChange={(placeTypes) => update({ placeTypes })}
      />
      <TaxonomyListEditor
        title={t("connectionCategoriesTitle")}
        hint={t("connectionCategoriesHint")}
        items={config.connectionCategories}
        placeholder={t("connectionCategoryPlaceholder")}
        onChange={(connectionCategories) => update({ connectionCategories })}
      />
      <TaxonomyListEditor
        title={t("relationshipCategoriesTitle")}
        hint={t("relationshipCategoriesHint")}
        items={config.relationshipCategories}
        placeholder={t("relationshipCategoryPlaceholder")}
        onChange={(relationshipCategories) => update({ relationshipCategories })}
      />
      <CharacterFieldsEditor
        hideSpecies={config.characterFieldOverrides.hideSpecies}
        speciesLabel={config.characterFieldOverrides.speciesLabel}
        customFields={config.characterFieldOverrides.customFields}
        onChange={(characterFieldOverrides) => update({ characterFieldOverrides })}
      />
    </section>
  );
}
