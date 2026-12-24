"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import {
  worldKindSectionKeys,
  type NormalizedWorldProfile,
  type WorldRecordKind,
  type WorldRelationItem,
} from "@/modules/world/world-profile";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import { CardField, ScrollToSaveFab } from "../studio-cards";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";
import personaCss from "../characters/persona.module.css";
import css from "./world-profile.module.css";

type EditorProps = {
  recordId: string;
  kind: WorldRecordKind;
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
  recordId, kind, initialProfile, revision, people, places, stories, otherRecords, onSaved, onCancel,
}: EditorProps) {
  const t = useTranslations("worldDetails");
  const router = useRouter();
  const [draft, setDraft] = useState<NormalizedWorldProfile>(initialProfile);
  const [tagInput, setTagInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const footerRef = useRef<HTMLDivElement | null>(null);

  const sectionKeys = worldKindSectionKeys[kind];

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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const cleanedSections: Record<string, string> = {};
      for (const key of sectionKeys) {
        const val = (draft.sections[key] ?? "").trim();
        if (val) cleanedSections[key] = val;
      }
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
  }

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
          <small>{t("tags")}</small>
          {draft.tags.length > 0 && (
            <ul className={personaCss.traitList}>
              {draft.tags.map((tag) => (
                <li key={tag} className={`${personaCss.traitListItem} ${personaCss.traitEditItem}`} data-tone="green">
                  <span className={personaCss.traitDot} aria-hidden="true" />
                  <span className={personaCss.traitItemText}>{tag}</span>
                  <button
                    type="button"
                    className={personaCss.traitRemoveBtn}
                    disabled={busy}
                    aria-label={tag}
                    onClick={() => setDraft((prev) => ({ ...prev, tags: prev.tags.filter((v) => v !== tag) }))}
                  >
                    <Icon name="close" size={12} />
                  </button>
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
            <button
              type="button"
              className={personaCss.traitAddBtn}
              disabled={busy || !tagInput.trim()}
              aria-label={t("addTag")}
              title={t("addTag")}
              onClick={commitTag}
            >
              <Icon name="plus" size={14} />
            </button>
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
                <select value={rel.recordId} disabled={busy}
                  onChange={(e) => updateRelation(idx, { recordId: e.target.value })}>
                  {otherRecords.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
                <input maxLength={80} value={rel.label} placeholder={t("relationLabelPlaceholder")} disabled={busy}
                  onChange={(e) => updateRelation(idx, { label: e.target.value })} />
                <input maxLength={400} value={rel.notes} placeholder={t("relationNotes")} disabled={busy}
                  onChange={(e) => updateRelation(idx, { notes: e.target.value })} />
                <button type="button" className={prodCss.tab} disabled={busy}
                  onClick={() => setDraft((prev) => ({ ...prev, relations: prev.relations.filter((_, i) => i !== idx) }))}>
                  <Icon name="close" size={14} />
                </button>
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
