"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { notifySuccess } from "@/lib/ui/toast";
import {
  spectrumAxes,
  type CharacterArc,
  type NormalizedCharacterPersona,
  type SpectrumAxis,
} from "@/modules/story/persona";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import prodCss from "../production.module.css";
import css from "./persona.module.css";

type EditorProps = {
  characterId: string;
  initialPersona: NormalizedCharacterPersona;
  revision: number;
  stories: Option[];
  onSaved: (persona: NormalizedCharacterPersona, revision: number) => void;
  onCancel: () => void;
};

type TagFieldProps = {
  label: string;
  tags: string[];
  tone: "green" | "gold" | "amber" | "neutral";
  disabled: boolean;
  onChange: (next: string[]) => void;
};

function TagListInput({ label, tags, tone, disabled, onChange }: TagFieldProps) {
  const t = useTranslations("persona");
  const [draft, setDraft] = useState("");

  function commitTag() {
    const clean = draft.trim();
    if (!clean || tags.length >= 20) return;
    if (tags.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setDraft("");
      return;
    }
    onChange([...tags, clean.slice(0, 60)]);
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commitTag();
    }
  }

  return (
    <div className={css.traitBox}>
      <small>{label}</small>
      {tags.length > 0 && (
        <div className={css.tags}>
          {tags.map((item) => (
            <span key={item} className={css.tag} data-tone={tone === "neutral" ? undefined : tone}>
              {item}
              <button
                type="button"
                className={css.tagRemove}
                disabled={disabled}
                aria-label={t("removeTag", { tag: item })}
                onClick={() => onChange(tags.filter((entry) => entry !== item))}
              >
                <Icon name="close" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className={css.tagInputRow}>
        <input
          value={draft}
          maxLength={60}
          disabled={disabled || tags.length >= 20}
          placeholder={t("tagPlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button type="button" className={prodCss.btn} disabled={disabled || !draft.trim()} onClick={commitTag}>
          {t("addTag")}
        </button>
      </div>
    </div>
  );
}

export function PersonaEditor({ characterId, initialPersona, revision, stories, onSaved, onCancel }: EditorProps) {
  const t = useTranslations("persona");
  const router = useRouter();
  const [draft, setDraft] = useState<NormalizedCharacterPersona>(initialPersona);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function setField<K extends keyof NormalizedCharacterPersona>(key: K, value: NormalizedCharacterPersona[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function setAxis(axis: SpectrumAxis, value: number) {
    setDraft((prev) => ({ ...prev, spectrum: { ...prev.spectrum, [axis]: value } }));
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/characters/${characterId}/persona`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, persona: draft }),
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
  }

  const unusedStories = stories.filter((st) => !draft.arcs.some((arc) => arc.storyId === st.value));

  return (
    <form className={css.studio} onSubmit={handleSubmit}>
      <section className={css.card}>
        <div className={css.cardTitle}>{t("identitySection")}</div>
        <div className={css.gridTwo}>
          <label>
            {t("archetype")}
            <input maxLength={240} value={draft.archetype} disabled={busy}
              placeholder={t("archetypePlaceholder")} onChange={(e) => setField("archetype", e.target.value)} />
          </label>
          <label>
            {t("motto")}
            <input maxLength={240} value={draft.motto} disabled={busy}
              placeholder={t("mottoPlaceholder")} onChange={(e) => setField("motto", e.target.value)} />
          </label>
        </div>
        <label>
          {t("summary")}
          <textarea rows={3} maxLength={1200} value={draft.summary} disabled={busy}
            placeholder={t("summaryPlaceholder")} onChange={(e) => setField("summary", e.target.value)} />
        </label>
        <div className={css.gridTwo}>
          <TagListInput label={t("coreValues")} tags={draft.coreValues} tone="green" disabled={busy}
            onChange={(next) => setField("coreValues", next)} />
          <TagListInput label={t("strengths")} tags={draft.strengths} tone="gold" disabled={busy}
            onChange={(next) => setField("strengths", next)} />
          <TagListInput label={t("flaws")} tags={draft.flaws} tone="amber" disabled={busy}
            onChange={(next) => setField("flaws", next)} />
          <TagListInput label={t("quirks")} tags={draft.quirks} tone="neutral" disabled={busy}
            onChange={(next) => setField("quirks", next)} />
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>{t("spectrumSection")}</div>
        <div className={css.spectrumGrid}>
          {spectrumAxes.map((axis) => (
            <div key={axis} className={css.axisRow}>
              <div className={css.axisHead}>
                <span>{t(`axes.${axis}.left`)}</span>
                <span className={css.axisScore}>{draft.spectrum[axis]}%</span>
                <span>{t(`axes.${axis}.right`)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={busy}
                className={css.rangeInput}
                aria-label={`${t(`axes.${axis}.left`)} - ${t(`axes.${axis}.right`)}`}
                value={draft.spectrum[axis]}
                onChange={(e) => setAxis(axis, Number(e.target.value))}
              />
            </div>
          ))}
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>{t("psychologySection")}</div>
        <div className={css.gridTwo}>
          <label>
            {t("motivations")}
            <textarea rows={3} maxLength={1200} value={draft.motivations} disabled={busy}
              placeholder={t("motivationsPlaceholder")} onChange={(e) => setField("motivations", e.target.value)} />
          </label>
          <label>
            {t("goals")}
            <textarea rows={3} maxLength={1200} value={draft.goals} disabled={busy}
              placeholder={t("goalsPlaceholder")} onChange={(e) => setField("goals", e.target.value)} />
          </label>
          <label>
            {t("fears")}
            <textarea rows={3} maxLength={1200} value={draft.fears} disabled={busy}
              placeholder={t("fearsPlaceholder")} onChange={(e) => setField("fears", e.target.value)} />
          </label>
          <label>
            {t("internalConflict")}
            <textarea rows={3} maxLength={1200} value={draft.internalConflict} disabled={busy}
              placeholder={t("internalConflictPlaceholder")} onChange={(e) => setField("internalConflict", e.target.value)} />
          </label>
        </div>
        <label>
          {t("greatestSecret")}
          <textarea rows={3} maxLength={1200} value={draft.greatestSecret} disabled={busy}
            placeholder={t("greatestSecretPlaceholder")} onChange={(e) => setField("greatestSecret", e.target.value)} />
        </label>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>{t("voiceSection")}</div>
        <label>
          {t("voiceTone")}
          <input maxLength={240} value={draft.voiceTone} disabled={busy}
            placeholder={t("voiceTonePlaceholder")} onChange={(e) => setField("voiceTone", e.target.value)} />
        </label>
        <label>
          {t("speechStyle")}
          <textarea rows={3} maxLength={1200} value={draft.speechStyle} disabled={busy}
            placeholder={t("speechStylePlaceholder")} onChange={(e) => setField("speechStyle", e.target.value)} />
        </label>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span>{t("backstorySection")}</span>
          {unusedStories.length > 0 && (
            <button type="button" className={prodCss.btn} disabled={busy} onClick={addArc}>
              <Icon name="plus" size={14} />{t("addArc")}
            </button>
          )}
        </div>
        <label>
          {t("backstory")}
          <textarea rows={5} maxLength={6000} value={draft.backstory} disabled={busy}
            placeholder={t("backstoryPlaceholder")} onChange={(e) => setField("backstory", e.target.value)} />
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
              <button
                type="button"
                className={prodCss.tab}
                disabled={busy}
                onClick={() => setField("arcs", draft.arcs.filter((_, i) => i !== index))}
              >
                <Icon name="close" size={14} />{t("removeArc")}
              </button>
            </div>
            <div className={css.arcSteps}>
              <label>
                {t("startingState")}
                <textarea rows={2} maxLength={600} value={arc.startingState} disabled={busy}
                  onChange={(e) => updateArc(index, { startingState: e.target.value })} />
              </label>
              <label>
                {t("turningPoint")}
                <textarea rows={2} maxLength={600} value={arc.turningPoint} disabled={busy}
                  onChange={(e) => updateArc(index, { turningPoint: e.target.value })} />
              </label>
              <label>
                {t("endingState")}
                <textarea rows={2} maxLength={600} value={arc.endingState} disabled={busy}
                  onChange={(e) => updateArc(index, { endingState: e.target.value })} />
              </label>
            </div>
          </div>
        ))}
      </section>

      {error && <p className={prodCss.bad} role="alert">{error}</p>}

      <div className={css.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>{t("cancel")}</button>
        <button type="submit" className={prodCss.primary} disabled={busy}>
          <Icon name="save" size={15} />{t("save")}
        </button>
      </div>
    </form>
  );
}
