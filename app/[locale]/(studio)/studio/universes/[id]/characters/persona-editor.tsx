"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  resolveEffectiveSpectrum,
  spectrumAxes,
  type CharacterArc,
  type NormalizedCharacterPersona,
  type PersonaCustomAxis,
} from "@/modules/story/persona";
import {
  sanitizeSlug,
  THEME_STARTER_PACKS,
  type NormalizedCreativeConfig,
} from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import { useEditorSaveShortcut } from "../use-editor-save-shortcut";
import prodCss from "../production.module.css";
import css from "./persona.module.css";

type EditorProps = {
  universeId: string;
  universeRevision: number;
  creativeConfig: NormalizedCreativeConfig;
  isOwner: boolean;
  characterId: string;
  initialPersona: NormalizedCharacterPersona;
  revision: number;
  stories: Option[];
  onSaved: (persona: NormalizedCharacterPersona, revision: number) => void;
  onCancel: () => void;
};

type TraitListFieldProps = {
  label: string;
  items: string[];
  tone: "green" | "gold" | "amber" | "neutral";
  disabled: boolean;
  onChange: (next: string[]) => void;
  onRemoveGroup?: () => void;
};

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY)) return node;
    node = node.parentElement;
  }
  return null;
}

function TraitListEditor({ label, items, tone, disabled, onChange, onRemoveGroup }: TraitListFieldProps) {
  const t = useTranslations("persona");
  const [draft, setDraft] = useState("");

  function commitItem() {
    const clean = draft.trim();
    if (!clean || items.length >= 20) return;
    if (items.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setDraft("");
      return;
    }
    onChange([...items, clean.slice(0, 60)]);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitItem();
    }
  }

  return (
    <div className={css.traitBox}>
      <div className={css.traitBoxHead}>
        <small>{label}</small>
        {onRemoveGroup && (
          <Tooltip content={t("removeGroup")}>
            <button
              type="button"
              className={css.traitRemoveBtn}
              disabled={disabled}
              aria-label={t("removeGroup")}
              onClick={onRemoveGroup}
            >
              <Icon name="trash" size={12} />
            </button>
          </Tooltip>
        )}
      </div>
      {items.length > 0 && (
        <ul className={css.traitList}>
          {items.map((item) => (
            <li key={item} className={`${css.traitListItem} ${css.traitEditItem}`} data-tone={tone}>
              <span className={css.traitItemText}>{item}</span>
              <Tooltip content={t("removeTag", { tag: item })}>
                <button
                  type="button"
                  className={css.traitRemoveBtn}
                  disabled={disabled}
                  aria-label={t("removeTag", { tag: item })}
                  onClick={() => onChange(items.filter((entry) => entry !== item))}
                >
                  <Icon name="close" size={12} />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      <div className={css.traitAddRow}>
        <input
          value={draft}
          maxLength={60}
          disabled={disabled || items.length >= 20}
          aria-label={label}
          placeholder={t("tagPlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <Tooltip content={t("addTag")} wrapDisabled>
          <button
            type="button"
            className={css.traitAddBtn}
            disabled={disabled || !draft.trim()}
            aria-label={t("addTag")}
            onClick={commitItem}
          >
            <Icon name="plus" size={14} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export function PersonaEditor({
  universeId,
  universeRevision,
  creativeConfig,
  isOwner,
  characterId,
  initialPersona,
  revision,
  stories,
  onSaved,
  onCancel,
}: EditorProps) {
  const t = useTranslations("persona");
  const locale = useLocale();
  const router = useRouter();
  const [draft, setDraft] = useState<NormalizedCharacterPersona>(() => {
    const seededAxes = resolveEffectiveSpectrum(initialPersona, creativeConfig.personaSpectrumAxes, locale);
    const universeCustomFields = creativeConfig.characterFieldOverrides.customFields;
    const mergedFields = [...initialPersona.customFields];
    for (const def of universeCustomFields) {
      if (!mergedFields.some((f) => f.id === def.id)) {
        mergedFields.push({ id: def.id, label: def.label, value: "" });
      }
    }
    return {
      ...initialPersona,
      customSpectrum: seededAxes,
      customFields: mergedFields,
    };
  });
  const [busy, setBusy] = useState(false);
  const [savingDefault, setSavingDefault] = useState(false);
  const [uRev, setURev] = useState(universeRevision);
  const [error, setError] = useState("");
  const [footerVisible, setFooterVisible] = useState(true);
  const [newLeft, setNewLeft] = useState("");
  const [newRight, setNewRight] = useState("");
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newGroupLabel, setNewGroupLabel] = useState("");
  const footerRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    const footerEl = footerRef.current;
    if (!footerEl || typeof IntersectionObserver === "undefined") return;
    const root = findScrollParent(footerEl);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setFooterVisible(entry.isIntersecting);
      },
      { root, rootMargin: "0px 0px 96px 0px", threshold: 0 },
    );
    observer.observe(footerEl);
    return () => observer.disconnect();
  }, []);

  function setField<K extends keyof NormalizedCharacterPersona>(key: K, value: NormalizedCharacterPersona[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function updateCustomAxis(index: number, patch: Partial<PersonaCustomAxis>) {
    setDraft((prev) => {
      const nextAxes = prev.customSpectrum.map((axis, idx) => (idx === index ? { ...axis, ...patch } : axis));
      const updated = nextAxes[index];
      const nextSpectrum = { ...prev.spectrum };
      if (updated && (spectrumAxes as readonly string[]).includes(updated.id) && patch.value !== undefined) {
        nextSpectrum[updated.id as (typeof spectrumAxes)[number]] = patch.value;
      }
      return { ...prev, customSpectrum: nextAxes, spectrum: nextSpectrum };
    });
  }

  function addCustomAxis() {
    const left = newLeft.trim();
    const right = newRight.trim();
    if (!left || !right || draft.customSpectrum.length >= 16) return;
    const id = sanitizeSlug(`${left}-${right}`);
    if (draft.customSpectrum.some((a) => a.id === id)) return;
    setField("customSpectrum", [...draft.customSpectrum, { id, leftLabel: left, rightLabel: right, value: 50 }]);
    setNewLeft("");
    setNewRight("");
  }

  function moveAxis(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= draft.customSpectrum.length) return;
    const next = [...draft.customSpectrum];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setField("customSpectrum", next);
  }

  function applyPackAxes(presetId: string) {
    const pack = THEME_STARTER_PACKS.find((p) => p.id === presetId);
    if (!pack) return;
    const localized = locale === "id" ? pack.idCopy : pack.en;
    const nextAxes: PersonaCustomAxis[] = localized.personaSpectrumAxes.map((axis) => {
      const prev = draft.customSpectrum.find((a) => a.id === axis.id);
      return {
        id: axis.id,
        leftLabel: axis.leftLabel,
        rightLabel: axis.rightLabel,
        value: prev?.value ?? axis.defaultValue,
      };
    });
    setField("customSpectrum", nextAxes);
  }

  async function saveAxesAsProjectDefault() {
    if (!isOwner || savingDefault || !draft.customSpectrum.length) return;
    setSavingDefault(true);
    try {
      const nextAxes = draft.customSpectrum.map((axis) => ({
        id: axis.id,
        leftLabel: axis.leftLabel,
        rightLabel: axis.rightLabel,
        defaultValue: 50,
      }));
      const res = await fetch(`/api/v1/universes/${encodeURIComponent(universeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: uRev,
          creativeConfig: { ...creativeConfig, personaSpectrumAxes: nextAxes },
        }),
      });
      if (!res.ok) {
        notifyError(t("saveFailed"));
        return;
      }
      const json = (await res.json()) as { data?: { revision?: number } };
      if (typeof json.data?.revision === "number") setURev(json.data.revision);
      notifySuccess(t("savedAxesAsDefault"));
      router.refresh();
    } catch {
      notifyError(t("saveFailed"));
    } finally {
      setSavingDefault(false);
    }
  }

  function addCustomField() {
    const label = newFieldLabel.trim();
    if (!label || draft.customFields.length >= 20) return;
    const id = sanitizeSlug(label);
    if (draft.customFields.some((f) => f.id === id)) return;
    setField("customFields", [...draft.customFields, { id, label, value: "" }]);
    setNewFieldLabel("");
  }

  function addTraitGroup() {
    const label = newGroupLabel.trim();
    if (!label || draft.customTraitGroups.length >= 12) return;
    const id = sanitizeSlug(label);
    if (draft.customTraitGroups.some((g) => g.id === id)) return;
    setField("customTraitGroups", [...draft.customTraitGroups, { id, label, items: [] }]);
    setNewGroupLabel("");
  }

  function addArc() {
    const used = new Set(draft.arcs.map((arc) => arc.storyId));
    const available = stories.find((st) => !used.has(st.value));
    if (!available) return;
    setField("arcs", [...draft.arcs, { storyId: available.value, startingState: "", turningPoint: "", endingState: "" }]);
  }

  function updateArc(index: number, patch: Partial<CharacterArc>) {
    setField("arcs", draft.arcs.map((arc, idx) => (idx === index ? { ...arc, ...patch } : arc)));
  }

  const submitDraft = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const cleanedDraft: NormalizedCharacterPersona = {
        ...draft,
        customSpectrum: draft.customSpectrum.filter((a) => a.leftLabel.trim() && a.rightLabel.trim()),
        customFields: draft.customFields.filter((f) => f.label.trim()),
        customTraitGroups: draft.customTraitGroups.filter((g) => g.label.trim()),
      };
      const response = await fetch(`/api/v1/characters/${characterId}/persona`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, persona: cleanedDraft }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(response.status === 409 ? t("conflictError") : code ? t("saveFailed") : t("saveFailed"));
        return;
      }
      const json = (await response.json()) as {
        data: { persona: NormalizedCharacterPersona; personaRevision: number };
      };
      notifySuccess(t("saved"));
      onSaved(json.data.persona, json.data.personaRevision);
      router.refresh();
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }, [busy, characterId, draft, onSaved, revision, router, t]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitDraft();
  }

  useEditorSaveShortcut({
    enabled: !busy,
    dirty: true,
    onSave: () => { void submitDraft(); },
  });

  const unusedStories = stories.filter((st) => !draft.arcs.some((arc) => arc.storyId === st.value));

  return (
    <form ref={formRef} className={css.studio} onSubmit={handleSubmit}>
      <section className={css.card}>
        <div className={css.identityHead}>
          <span className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="persona" size={14} />
              {t("identitySection")}
            </span>
          </span>
          <div className={css.archetypeField}>
            <FieldCaption>{t("archetype")}</FieldCaption>
            <input
              maxLength={240}
              value={draft.archetype}
              disabled={busy}
              aria-label={t("archetype")}
              placeholder={t("archetypePlaceholder")}
              onChange={(e) => setField("archetype", e.target.value)}
            />
          </div>
        </div>

        <div className={css.mottoClean}>
          <FieldCaption>{t("motto")}</FieldCaption>
          <input
            className={css.mottoInput}
            maxLength={240}
            value={draft.motto}
            disabled={busy}
            aria-label={t("motto")}
            placeholder={t("mottoPlaceholder")}
            onChange={(e) => setField("motto", e.target.value)}
          />
        </div>

        <label className={css.traitBox}>
          <small><FieldCaption>{t("summary")}</FieldCaption></small>
          <textarea
          rows={3}
          maxLength={1200}
          value={draft.summary}
          disabled={busy}
          aria-label={t("summary")}
          placeholder={t("summaryPlaceholder")}
          onChange={(e) => setField("summary", e.target.value)}
        />
        </label>

        <div className={css.traitListGrid}>
          <TraitListEditor label={t("coreValues")} items={draft.coreValues} tone="green" disabled={busy}
            onChange={(next) => setField("coreValues", next)} />
          <TraitListEditor label={t("strengths")} items={draft.strengths} tone="gold" disabled={busy}
            onChange={(next) => setField("strengths", next)} />
          <TraitListEditor label={t("flaws")} items={draft.flaws} tone="amber" disabled={busy}
            onChange={(next) => setField("flaws", next)} />
          <TraitListEditor label={t("quirks")} items={draft.quirks} tone="neutral" disabled={busy}
            onChange={(next) => setField("quirks", next)} />
          {draft.customTraitGroups.map((group, idx) => (
            <TraitListEditor
              key={group.id}
              label={group.label}
              items={group.items}
              tone="green"
              disabled={busy}
              onChange={(items) => setField(
                "customTraitGroups",
                draft.customTraitGroups.map((g, i) => (i === idx ? { ...g, items } : g)),
              )}
              onRemoveGroup={() => setField(
                "customTraitGroups",
                draft.customTraitGroups.filter((_, i) => i !== idx),
              )}
            />
          ))}
        </div>

        <div className={css.inlineAdderRow}>
          <input
            value={newGroupLabel}
            maxLength={60}
            disabled={busy || draft.customTraitGroups.length >= 12}
            placeholder={t("newTraitGroupPlaceholder")}
            aria-label={t("newTraitGroupPlaceholder")}
            onChange={(e) => setNewGroupLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTraitGroup(); } }}
          />
          <button type="button" className={prodCss.btn} disabled={busy || !newGroupLabel.trim()} onClick={addTraitGroup}>
            <Icon name="plus" size={14} />{t("addTraitGroup")}
          </button>
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="sliders" size={14} />
            {t("spectrumSection")}
          </span>
          <div className={css.spectrumToolbar}>
            <select
              aria-label={t("spectrumQuickPack")}
              defaultValue=""
              disabled={busy}
              onChange={(e) => {
                if (e.target.value) applyPackAxes(e.target.value);
                e.target.value = "";
              }}
            >
              <option value="" disabled>{t("spectrumQuickPack")}</option>
              {THEME_STARTER_PACKS.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {locale === "id" ? pack.idCopy.name : pack.en.name}
                </option>
              ))}
            </select>
            {isOwner && (
              <Tooltip content={t("saveAxesAsDefaultHint")} wrapDisabled>
                <button
                  type="button"
                  className={prodCss.btn}
                  disabled={busy || savingDefault || !draft.customSpectrum.length}
                  onClick={() => void saveAxesAsProjectDefault()}
                >
                  <Icon name="tune" size={13} />
                  {t("saveAxesAsDefault")}
                </button>
              </Tooltip>
            )}
          </div>
        </div>
        <p className={css.spectrumHint}>{t("customSpectrumHint")}</p>
        <div className={css.spectrumGrid}>
          {draft.customSpectrum.map((axis, idx) => (
            <div key={axis.id} className={css.axisEditCard}>
              <div className={css.axisEditHead}>
                <label className="studioField">
                  <FieldCaption required>{t("axisLeftLabel")}</FieldCaption>
                  <input required placeholder={t("axisLeftPlaceholder")}
                  value={axis.leftLabel}
                  maxLength={48}
                  disabled={busy}
                  aria-label={t("axisLeftPlaceholder")}
                  onChange={(e) => updateCustomAxis(idx, { leftLabel: e.target.value })}
                />
                </label>
                <span className={css.axisScore}>{axis.value}%</span>
                <label className="studioField">
                  <FieldCaption required>{t("axisRightLabel")}</FieldCaption>
                  <input required placeholder={t("axisRightPlaceholder")}
                  value={axis.rightLabel}
                  maxLength={48}
                  disabled={busy}
                  aria-label={t("axisRightPlaceholder")}
                  onChange={(e) => updateCustomAxis(idx, { rightLabel: e.target.value })}
                />
                </label>
                <div className={css.axisEditActions}>
                  <Tooltip content={t("moveUp")} wrapDisabled>
                    <button type="button" className={css.traitRemoveBtn} disabled={busy || idx === 0}
                      aria-label={t("moveUp")} onClick={() => moveAxis(idx, -1)}>
                      <Icon name="chevronUp" size={12} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("moveDown")} wrapDisabled>
                    <button type="button" className={css.traitRemoveBtn} disabled={busy || idx === draft.customSpectrum.length - 1}
                      aria-label={t("moveDown")} onClick={() => moveAxis(idx, 1)}>
                      <Icon name="chevronDown" size={12} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("removeAxis")} wrapDisabled>
                    <button type="button" className={css.traitRemoveBtn} disabled={busy || draft.customSpectrum.length <= 1}
                      aria-label={t("removeAxis")}
                      onClick={() => setField("customSpectrum", draft.customSpectrum.filter((_, i) => i !== idx))}>
                      <Icon name="trash" size={12} />
                    </button>
                  </Tooltip>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={busy}
                className={css.rangeInput}
                aria-label={`${axis.leftLabel} - ${axis.rightLabel}`}
                value={axis.value}
                onChange={(e) => updateCustomAxis(idx, { value: Number(e.target.value) })}
              />
            </div>
          ))}
        </div>
        <div className={css.axisAddRow}>
          <label className="studioField">
            <FieldCaption>{t("axisLeftLabel")}</FieldCaption>
            <input
            value={newLeft}
            maxLength={48}
            disabled={busy || draft.customSpectrum.length >= 16}
            placeholder={t("axisLeftPlaceholder")}
            aria-label={t("axisLeftPlaceholder")}
            onChange={(e) => setNewLeft(e.target.value)}
          />
          </label>
          <label className="studioField">
            <FieldCaption>{t("axisRightLabel")}</FieldCaption>
            <input
            value={newRight}
            maxLength={48}
            disabled={busy || draft.customSpectrum.length >= 16}
            placeholder={t("axisRightPlaceholder")}
            aria-label={t("axisRightPlaceholder")}
            onChange={(e) => setNewRight(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomAxis(); } }}
          />
          </label>
          <button
            type="button"
            className={prodCss.btn}
            disabled={busy || !newLeft.trim() || !newRight.trim() || draft.customSpectrum.length >= 16}
            onClick={addCustomAxis}
          >
            <Icon name="plus" size={14} />{t("addAxis")}
          </button>
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="tune" size={14} />
            {t("customFieldsSection")}
          </span>
        </div>
        {draft.customFields.length > 0 && (
          <div className={css.gridTwo}>
            {draft.customFields.map((field, idx) => (
              <div key={field.id} className={css.traitBox}>
                <div className={css.traitBoxHead}>
                  <small><FieldCaption>{field.label}</FieldCaption></small>
                  <Tooltip content={t("removeField")}>
                    <button type="button" className={css.traitRemoveBtn} disabled={busy}
                      aria-label={t("removeField")}
                      onClick={() => setField("customFields", draft.customFields.filter((_, i) => i !== idx))}>
                      <Icon name="close" size={12} />
                    </button>
                  </Tooltip>
                </div>
                <textarea placeholder={field.label}
                  rows={2}
                  maxLength={1200}
                  value={field.value}
                  disabled={busy}
                  aria-label={field.label}
                  onChange={(e) => setField(
                    "customFields",
                    draft.customFields.map((f, i) => (i === idx ? { ...f, value: e.target.value } : f)),
                  )}
                />
              </div>
            ))}
          </div>
        )}
        <div className={css.inlineAdderRow}>
          <input
            value={newFieldLabel}
            maxLength={60}
            disabled={busy || draft.customFields.length >= 20}
            placeholder={t("newCustomFieldPlaceholder")}
            aria-label={t("newCustomFieldPlaceholder")}
            onChange={(e) => setNewFieldLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomField(); } }}
          />
          <button type="button" className={prodCss.btn} disabled={busy || !newFieldLabel.trim()} onClick={addCustomField}>
            <Icon name="plus" size={14} />{t("addCustomField")}
          </button>
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="sparkles" size={14} />
            {t("psychologySection")}
          </span>
        </div>
        <div className={css.gridTwo}>
          <div className={css.traitBox}>
            <small><FieldCaption>{t("motivations")}</FieldCaption></small>
            <textarea rows={3} maxLength={1200} value={draft.motivations} disabled={busy}
              aria-label={t("motivations")} placeholder={t("motivationsPlaceholder")}
              onChange={(e) => setField("motivations", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small><FieldCaption>{t("goals")}</FieldCaption></small>
            <textarea rows={3} maxLength={1200} value={draft.goals} disabled={busy}
              aria-label={t("goals")} placeholder={t("goalsPlaceholder")}
              onChange={(e) => setField("goals", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small><FieldCaption>{t("fears")}</FieldCaption></small>
            <textarea rows={3} maxLength={1200} value={draft.fears} disabled={busy}
              aria-label={t("fears")} placeholder={t("fearsPlaceholder")}
              onChange={(e) => setField("fears", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small><FieldCaption>{t("internalConflict")}</FieldCaption></small>
            <textarea rows={3} maxLength={1200} value={draft.internalConflict} disabled={busy}
              aria-label={t("internalConflict")} placeholder={t("internalConflictPlaceholder")}
              onChange={(e) => setField("internalConflict", e.target.value)} />
          </div>
        </div>
        <div className={css.secretBox}>
          <small><FieldCaption>{t("greatestSecret")}</FieldCaption></small>
          <textarea rows={3} maxLength={1200} value={draft.greatestSecret} disabled={busy}
            aria-label={t("greatestSecret")} placeholder={t("greatestSecretPlaceholder")}
            onChange={(e) => setField("greatestSecret", e.target.value)} />
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="mic" size={14} />
            {t("voiceSection")}
          </span>
        </div>
        <div className={css.traitBox}>
          <small><FieldCaption>{t("voiceTone")}</FieldCaption></small>
          <input maxLength={240} value={draft.voiceTone} disabled={busy}
            aria-label={t("voiceTone")} placeholder={t("voiceTonePlaceholder")}
            onChange={(e) => setField("voiceTone", e.target.value)} />
        </div>
        <div className={css.traitBox}>
          <small><FieldCaption>{t("speechStyle")}</FieldCaption></small>
          <textarea rows={3} maxLength={1200} value={draft.speechStyle} disabled={busy}
            aria-label={t("speechStyle")} placeholder={t("speechStylePlaceholder")}
            onChange={(e) => setField("speechStyle", e.target.value)} />
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="book" size={14} />
            {t("backstorySection")}
          </span>
          {unusedStories.length > 0 && (
            <button type="button" className={prodCss.btn} disabled={busy} onClick={addArc}>
              <Icon name="plus" size={14} />{t("addArc")}
            </button>
          )}
        </div>
        <label className={css.traitBox}>
          <small><FieldCaption>{t("backstory")}</FieldCaption></small>
          <textarea rows={5} maxLength={6000} value={draft.backstory} disabled={busy}
          aria-label={t("backstory")} placeholder={t("backstoryPlaceholder")}
          onChange={(e) => setField("backstory", e.target.value)} />
        </label>

        {!stories.length && <small className={prodCss.muted}>{t("noEpisodes")}</small>}

        {draft.arcs.map((arc, index) => (
          <div key={arc.storyId} className={css.arcCard}>
            <div className={css.arcHeader}>
              <select
                aria-label={t("episode")}
                value={arc.storyId}
                disabled={busy}
                onChange={(e) => updateArc(index, { storyId: e.target.value })}
              >
                {stories
                  .filter((st) => st.value === arc.storyId || !draft.arcs.some((other) => other.storyId === st.value))
                  .map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
              </select>
              <Tooltip content={t("removeArc")}>
                <button
                  type="button"
                  className={css.traitRemoveBtn}
                  disabled={busy}
                  aria-label={t("removeArc")}
                  onClick={() => setField("arcs", draft.arcs.filter((_, i) => i !== index))}
                >
                  <Icon name="close" size={14} />
                </button>
              </Tooltip>
            </div>
            <div className={css.arcSteps}>
              <div className={css.arcStep}>
                <small><FieldCaption>{t("startingState")}</FieldCaption></small>
                <textarea placeholder={t("startingState")} rows={2} maxLength={600} value={arc.startingState} disabled={busy}
                  aria-label={t("startingState")}
                  onChange={(e) => updateArc(index, { startingState: e.target.value })} />
              </div>
              <div className={css.arcStep}>
                <small><FieldCaption>{t("turningPoint")}</FieldCaption></small>
                <textarea placeholder={t("turningPoint")} rows={2} maxLength={600} value={arc.turningPoint} disabled={busy}
                  aria-label={t("turningPoint")}
                  onChange={(e) => updateArc(index, { turningPoint: e.target.value })} />
              </div>
              <div className={css.arcStep}>
                <small><FieldCaption>{t("endingState")}</FieldCaption></small>
                <textarea placeholder={t("endingState")} rows={2} maxLength={600} value={arc.endingState} disabled={busy}
                  aria-label={t("endingState")}
                  onChange={(e) => updateArc(index, { endingState: e.target.value })} />
              </div>
            </div>
          </div>
        ))}
      </section>

      {error && <p className={prodCss.bad} role="alert">{error}</p>}

      {!footerVisible && !busy && (
        <div className={css.saveFabDock}>
          <Tooltip content={t("scrollToSave")} shortcut="Ctrl+S">
            <button
              type="button"
              className={css.saveFab}
              data-visible="true"
              aria-label={t("scrollToSave")}
              onClick={() => footerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
            >
              <Icon name="save" size={15} />
              <span>{t("save")}</span>
              <Icon name="chevronDown" size={14} />
            </button>
          </Tooltip>
        </div>
      )}

      <div ref={footerRef} className={css.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>{t("cancel")}</button>
        <Tooltip content={t("save")} shortcut="Ctrl+S" wrapDisabled>
          <button type="submit" className={prodCss.primary} disabled={busy}>
            <Icon name="save" size={15} />{t("save")}
          </button>
        </Tooltip>
      </div>
    </form>
  );
}
