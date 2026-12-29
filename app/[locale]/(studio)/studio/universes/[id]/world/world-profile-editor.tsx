"use client";

import { FieldCaption } from "@/app/form-fields";
import { useCallback, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifySuccess } from "@/lib/ui/toast";
import {
  worldKindSectionKeys,
  type BuiltinWorldRecordKind,
  type NormalizedWorldProfile,
  type WorldRecordKind,
  type WorldRelationItem,
  type WorldSectionKey,
} from "@/modules/world/world-profile";
import { sanitizeSlug, type NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import { CardField, ScrollToSaveFab } from "../studio-cards";
import { useEditorSaveShortcut } from "../use-editor-save-shortcut";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";
import personaCss from "../characters/persona.module.css";
import css from "./world-profile.module.css";

type EditorProps = {
  recordId: string;
  kind: WorldRecordKind;
  creativeConfig?: NormalizedCreativeConfig;
  initialProfile: NormalizedWorldProfile;
  revision: number;
  people: Option[];
  places: Option[];
  stories: Option[];
  otherRecords: Option[];
  onSaved: (profile: NormalizedWorldProfile, revision: number) => void;
  onCancel: () => void;
};

export function WorldProfileEditor({
  recordId, kind, creativeConfig, initialProfile, revision, people, places, stories, otherRecords, onSaved, onCancel,
}: EditorProps) {
  const t = useTranslations("worldDetails");
  const removeTagLabel = useLocale() === "id" ? "Hapus tag" : "Remove tag";
  const router = useRouter();
  const [draft, setDraft] = useState<NormalizedWorldProfile>(() => {
    const categoryDef = creativeConfig?.worldCategories.find((c) => c.slug === kind);
    const existing = [...(initialProfile.customSections ?? [])];
    for (const sec of categoryDef?.sections ?? []) {
      if (!existing.some((item) => item.id === sec.key)) {
        existing.push({ id: sec.key, title: sec.label, value: "" });
      }
    }
    return { ...initialProfile, customSections: existing };
  });
  const [tagInput, setTagInput] = useState("");
  const [newSectionLabel, setNewSectionLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const footerRef = useRef<HTMLDivElement | null>(null);

  const sectionKeys = useMemo<readonly WorldSectionKey[]>(
    () => (kind in worldKindSectionKeys ? worldKindSectionKeys[kind as BuiltinWorldRecordKind] : []),
    [kind],
  );

  function addCustomSection() {
    const title = newSectionLabel.trim();
    if (!title || draft.customSections.length >= 16) return;
    const id = sanitizeSlug(title);
    if (draft.customSections.some((s) => s.id === id)) return;
    setDraft((prev) => ({
      ...prev,
      customSections: [...prev.customSections, { id, title, value: "" }],
    }));
    setNewSectionLabel("");
  }

  function setSection(key: string, value: string) {
    setDraft((prev) => ({
      ...prev,
      sections: { ...prev.sections, [key]: value },
    }));
  }

  function commitTag() {
    const clean = tagInput.trim();
    if (!clean || draft.tags.length >= 20) return;
    if (!draft.tags.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setDraft((prev) => ({ ...prev, tags: [...prev.tags, clean.slice(0, 60)] }));
    }
    setTagInput("");
  }

  function onTagKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitTag();
    }
  }

  function toggleLink(field: "linkedCharacterIds" | "linkedLocationIds" | "linkedStoryIds", id: string) {
    setDraft((prev) => ({
      ...prev,
      [field]: prev[field].includes(id)
        ? prev[field].filter((item) => item !== id)
        : [...prev[field], id],
    }));
  }

  function addRelation() {
    if (!otherRecords.length || draft.relations.length >= 40) return;
    setDraft((prev) => ({
      ...prev,
      relations: [...prev.relations, { recordId: otherRecords[0].value, label: "", notes: "" }],
    }));
  }

  function updateRelation(index: number, patch: Partial<WorldRelationItem>) {
    setDraft((prev) => ({
      ...prev,
      relations: prev.relations.map((row, idx) => (idx === index ? { ...row, ...patch } : row)),
    }));
  }

  const saveDraft = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const cleanedSections: Record<string, string> = {};
      for (const key of sectionKeys) {
        const val = (draft.sections[key] ?? "").trim();
        if (val) cleanedSections[key] = val;
      }
      const cleanedCustomSections = draft.customSections
        .map((s) => ({ id: s.id, title: s.title.trim(), value: s.value.trim() }))
        .filter((s) => s.title);
      const cleanedRelations = draft.relations
        .map((rel) => ({ recordId: rel.recordId, label: rel.label.trim(), notes: rel.notes.trim() }))
        .filter((rel) => rel.recordId && rel.label);

      const response = await fetch(`/api/v1/world-records/${recordId}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          profile: {
            ...draft,
            sections: cleanedSections,
            customSections: cleanedCustomSections,
            relations: cleanedRelations,
          },
        }),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(response.status === 409 ? t("conflictError") : code ? t("saveFailed") : t("saveFailed"));
        return;
      }
      const json = (await response.json()) as {
        data: { profile: NormalizedWorldProfile; profileRevision: number };
      };
      notifySuccess(t("saved"));
      onSaved(json.data.profile, json.data.profileRevision);
      router.refresh();
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }, [busy, draft, onSaved, recordId, revision, router, sectionKeys, t]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveDraft();
  }

  useEditorSaveShortcut({
    enabled: !busy,
    dirty: true,
    onSave: () => { void saveDraft(); },
  });

  return (
    <form className={cardCss.panelStack} onSubmit={handleSubmit}>
      <section className={cardCss.card}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="book" size={14} />
            {t("overview")}
          </span>
        </div>

        <CardField
          title={t("overview")}
          value={draft.overview}
          controlled
          onChange={(next) => setDraft((prev) => ({ ...prev, overview: next }))}
          multiline
          rows={3}
          max={6000}
          disabled={busy}
          placeholder={t("overviewPlaceholder")}
        />

        <div className={cardCss.traitBox}>
          <FieldCaption>{t("tags")}</FieldCaption>
          {draft.tags.length > 0 && (
            <ul className={personaCss.traitList}>
              {draft.tags.map((tag) => (
                <li key={tag} className={`${personaCss.traitListItem} ${personaCss.traitEditItem}`} data-tone="green">
                  <span className={personaCss.traitItemText}>{tag}</span>
                  <Tooltip content={removeTagLabel} wrapDisabled>
                    <button
                      type="button"
                      className={personaCss.traitRemoveBtn}
                      disabled={busy}
                      aria-label={tag}
                      onClick={() => setDraft((prev) => ({ ...prev, tags: prev.tags.filter((v) => v !== tag) }))}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </Tooltip>
                </li>
              ))}
            </ul>
          )}
          <div className={personaCss.traitAddRow}>
            <input
              value={tagInput}
              maxLength={60}
              disabled={busy}
              placeholder={t("tagPlaceholder")}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={onTagKeyDown}
            />
            <Tooltip content={t("addTag")} wrapDisabled>
              <button
                type="button"
                className={personaCss.traitAddBtn}
                disabled={busy || !tagInput.trim()}
                aria-label={t("addTag")}
                onClick={commitTag}
              >
                <Icon name="plus" size={14} />
              </button>
            </Tooltip>
          </div>
        </div>
      </section>

      <section className={cardCss.card}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="layers" size={14} />
            {t("specificSection")}
          </span>
        </div>
        <div className={cardCss.traitGrid}>
          {sectionKeys.map((fieldKey) => (
            <CardField
              key={fieldKey}
              title={t(`fields.${fieldKey}`)}
              value={draft.sections[fieldKey] ?? ""}
              controlled
              onChange={(next) => setSection(fieldKey, next)}
              multiline
              rows={2}
              max={2400}
              disabled={busy}
            />
          ))}
          {draft.customSections.map((sec, idx) => (
            <div key={sec.id} className={cardCss.traitBox}>
              <div className={personaCss.traitBoxHead}>
                <small>{sec.title}</small>
                <Tooltip content={t("removeSection")}>
                  <button
                    type="button"
                    className={personaCss.traitRemoveBtn}
                    disabled={busy}
                    aria-label={t("removeSection")}
                    onClick={() => setDraft((prev) => ({
                      ...prev,
                      customSections: prev.customSections.filter((_, i) => i !== idx),
                    }))}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </Tooltip>
              </div>
              <textarea placeholder={sec.title}
                rows={2}
                maxLength={2400}
                value={sec.value}
                disabled={busy}
                aria-label={sec.title}
                onChange={(e) => setDraft((prev) => ({
                  ...prev,
                  customSections: prev.customSections.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item)),
                }))}
              />
            </div>
          ))}
        </div>
        <div className={personaCss.inlineAdderRow}>
          <input
            value={newSectionLabel}
            maxLength={80}
            disabled={busy || draft.customSections.length >= 16}
            placeholder={t("newSectionPlaceholder")}
            aria-label={t("newSectionPlaceholder")}
            onChange={(e) => setNewSectionLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomSection(); } }}
          />
          <button type="button" className={prodCss.btn} disabled={busy || !newSectionLabel.trim()} onClick={addCustomSection}>
            <Icon name="plus" size={14} />{t("addSection")}
          </button>
        </div>
      </section>

      <section className={cardCss.card}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="lock" size={14} />
            {t("secrets")} &amp; {t("continuityNotes")}
          </span>
        </div>
        <div className={cardCss.traitGrid}>
          <CardField
            title={t("secrets")}
            value={draft.secrets}
            controlled
            onChange={(next) => setDraft((prev) => ({ ...prev, secrets: next }))}
            multiline
            rows={2}
            max={2400}
            disabled={busy}
            placeholder={t("secretsPlaceholder")}
            tone="secret"
          />
          <CardField
            title={t("continuityNotes")}
            value={draft.continuityNotes}
            controlled
            onChange={(next) => setDraft((prev) => ({ ...prev, continuityNotes: next }))}
            multiline
            rows={2}
            max={2400}
            disabled={busy}
            placeholder={t("continuityPlaceholder")}
          />
        </div>
      </section>

      <section className={cardCss.card}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="link" size={14} />
            {t("linksSection")}
          </span>
        </div>
        <div className={cardCss.traitGrid}>
          {people.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedCharacters")}</small>
              <div className={css.checkGrid}>
                {people.map((ch) => (
                  <label key={ch.value} className={css.checkItem}>
                    <input type="checkbox" checked={draft.linkedCharacterIds.includes(ch.value)} disabled={busy}
                      onChange={() => toggleLink("linkedCharacterIds", ch.value)} />
                    <span>{ch.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {places.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedLocations")}</small>
              <div className={css.checkGrid}>
                {places.map((pl) => (
                  <label key={pl.value} className={css.checkItem}>
                    <input type="checkbox" checked={draft.linkedLocationIds.includes(pl.value)} disabled={busy}
                      onChange={() => toggleLink("linkedLocationIds", pl.value)} />
                    <span>{pl.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {stories.length > 0 && (
            <div className={cardCss.traitBox}>
              <small>{t("linkedStories")}</small>
              <div className={css.checkGrid}>
                {stories.map((st) => (
                  <label key={st.value} className={css.checkItem}>
                    <input type="checkbox" checked={draft.linkedStoryIds.includes(st.value)} disabled={busy}
                      onChange={() => toggleLink("linkedStoryIds", st.value)} />
                    <span>{st.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {otherRecords.length > 0 && (
          <div style={{ display: "grid", gap: 8 }}>
            <div className={cardCss.cardTitle}>
              <span>{t("relatedEntries")}</span>
              {draft.relations.length < 40 && (
                <button type="button" className={prodCss.btn} disabled={busy} onClick={addRelation}>
                  <Icon name="plus" size={14} />{t("addRelation")}
                </button>
              )}
            </div>
            {draft.relations.map((rel, idx) => (
              <div key={idx} className={css.relationRow}>
                <label className="studioField">
                  <FieldCaption required>{t("relatedRecord")}</FieldCaption>
                  <select required value={rel.recordId} disabled={busy}
                  onChange={(e) => updateRelation(idx, { recordId: e.target.value })}>
                  {otherRecords.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
                </label>
                <label className="studioField">
                  <FieldCaption required>{t("relationLabel")}</FieldCaption>
                  <input required maxLength={80} value={rel.label} placeholder={t("relationLabelPlaceholder")} disabled={busy}
                  onChange={(e) => updateRelation(idx, { label: e.target.value })} />
                </label>
                <label className="studioField">
                  <FieldCaption>{t("relationNotes")}</FieldCaption>
                  <input maxLength={400} value={rel.notes} placeholder={t("relationNotes")} disabled={busy}
                  onChange={(e) => updateRelation(idx, { notes: e.target.value })} />
                </label>
                <Tooltip content={t("removeRelation")} wrapDisabled>
                  <button type="button" className={prodCss.tab} disabled={busy}
                    aria-label={t("removeRelation")}
                    onClick={() => setDraft((prev) => ({ ...prev, relations: prev.relations.filter((_, i) => i !== idx) }))}>
                    <Icon name="close" size={14} />
                  </button>
                </Tooltip>
              </div>
            ))}
          </div>
        )}
      </section>

      {error && <p className={prodCss.bad} role="alert">{error}</p>}

      <ScrollToSaveFab footerRef={footerRef} busy={busy} label={t("save")} />

      <div ref={footerRef} className={cardCss.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>{t("cancel")}</button>
        <button type="submit" className={prodCss.primary} disabled={busy}>
          <Icon name="save" size={15} />{t("save")}
        </button>
      </div>
    </form>
  );
}
