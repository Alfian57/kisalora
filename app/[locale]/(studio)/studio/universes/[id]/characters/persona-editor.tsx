"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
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

type TraitListFieldProps = {
  label: string;
  items: string[];
  tone: "green" | "gold" | "amber" | "neutral";
  disabled: boolean;
  onChange: (next: string[]) => void;
};

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY)) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function TraitListEditor({ label, items, tone, disabled, onChange }: TraitListFieldProps) {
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
      <small>{label}</small>
      {items.length > 0 && (
        <ul className={css.traitList}>
          {items.map((item) => (
            <li key={item} className={`${css.traitListItem} ${css.traitEditItem}`} data-tone={tone}>
              <span className={css.traitDot} aria-hidden="true" />
              <span className={css.traitItemText}>{item}</span>
              <button
                type="button"
                className={css.traitRemoveBtn}
                disabled={disabled}
                aria-label={t("removeTag", { tag: item })}
                title={t("removeTag", { tag: item })}
                onClick={() => onChange(items.filter((entry) => entry !== item))}
              >
                <Icon name="close" size={12} />
              </button>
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
        <button
          type="button"
          className={css.traitAddBtn}
          disabled={disabled || !draft.trim()}
          aria-label={t("addTag")}
          title={t("addTag")}
          onClick={commitItem}
        >
          <Icon name="plus" size={14} />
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
  const [footerVisible, setFooterVisible] = useState(true);
  const footerRef = useRef<HTMLDivElement | null>(null);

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

  function scrollToSave() {
    footerRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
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
        <div className={css.identityHead}>
          <span className={css.cardTitle}>
            <span className={css.cardTitleLabel}>
              <Icon name="persona" size={14} />
              {t("identitySection")}
            </span>
          </span>
          <div className={css.archetypeField}>
            <Icon name="compass" size={14} />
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

        <textarea
          rows={3}
          maxLength={1200}
          value={draft.summary}
          disabled={busy}
          aria-label={t("summary")}
          placeholder={t("summaryPlaceholder")}
          onChange={(e) => setField("summary", e.target.value)}
        />

        <div className={css.traitListGrid}>
          <TraitListEditor label={t("coreValues")} items={draft.coreValues} tone="green" disabled={busy}
            onChange={(next) => setField("coreValues", next)} />
          <TraitListEditor label={t("strengths")} items={draft.strengths} tone="gold" disabled={busy}
            onChange={(next) => setField("strengths", next)} />
          <TraitListEditor label={t("flaws")} items={draft.flaws} tone="amber" disabled={busy}
            onChange={(next) => setField("flaws", next)} />
          <TraitListEditor label={t("quirks")} items={draft.quirks} tone="neutral" disabled={busy}
            onChange={(next) => setField("quirks", next)} />
        </div>
      </section>

      <section className={css.card}>
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="sliders" size={14} />
            {t("spectrumSection")}
          </span>
        </div>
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
        <div className={css.cardTitle}>
          <span className={css.cardTitleLabel}>
            <Icon name="sparkles" size={14} />
            {t("psychologySection")}
          </span>
        </div>
        <div className={css.gridTwo}>
          <div className={css.traitBox}>
            <small>{t("motivations")}</small>
            <textarea rows={3} maxLength={1200} value={draft.motivations} disabled={busy}
              aria-label={t("motivations")} placeholder={t("motivationsPlaceholder")}
              onChange={(e) => setField("motivations", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small>{t("goals")}</small>
            <textarea rows={3} maxLength={1200} value={draft.goals} disabled={busy}
              aria-label={t("goals")} placeholder={t("goalsPlaceholder")}
              onChange={(e) => setField("goals", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small>{t("fears")}</small>
            <textarea rows={3} maxLength={1200} value={draft.fears} disabled={busy}
              aria-label={t("fears")} placeholder={t("fearsPlaceholder")}
              onChange={(e) => setField("fears", e.target.value)} />
          </div>
          <div className={css.traitBox}>
            <small>{t("internalConflict")}</small>
            <textarea rows={3} maxLength={1200} value={draft.internalConflict} disabled={busy}
              aria-label={t("internalConflict")} placeholder={t("internalConflictPlaceholder")}
              onChange={(e) => setField("internalConflict", e.target.value)} />
          </div>
        </div>
        <div className={css.secretBox}>
          <small>{t("greatestSecret")}</small>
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
          <small>{t("voiceTone")}</small>
          <input maxLength={240} value={draft.voiceTone} disabled={busy}
            aria-label={t("voiceTone")} placeholder={t("voiceTonePlaceholder")}
            onChange={(e) => setField("voiceTone", e.target.value)} />
        </div>
        <div className={css.traitBox}>
          <small>{t("speechStyle")}</small>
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
        <textarea rows={5} maxLength={6000} value={draft.backstory} disabled={busy}
          aria-label={t("backstory")} placeholder={t("backstoryPlaceholder")}
          onChange={(e) => setField("backstory", e.target.value)} />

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
                className={css.traitRemoveBtn}
                disabled={busy}
                aria-label={t("removeArc")}
                title={t("removeArc")}
                onClick={() => setField("arcs", draft.arcs.filter((_, i) => i !== index))}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className={css.arcSteps}>
              <div className={css.arcStep}>
                <small>{t("startingState")}</small>
                <textarea rows={2} maxLength={600} value={arc.startingState} disabled={busy}
                  aria-label={t("startingState")}
                  onChange={(e) => updateArc(index, { startingState: e.target.value })} />
              </div>
              <div className={css.arcStep}>
                <small>{t("turningPoint")}</small>
                <textarea rows={2} maxLength={600} value={arc.turningPoint} disabled={busy}
                  aria-label={t("turningPoint")}
                  onChange={(e) => updateArc(index, { turningPoint: e.target.value })} />
              </div>
              <div className={css.arcStep}>
                <small>{t("endingState")}</small>
                <textarea rows={2} maxLength={600} value={arc.endingState} disabled={busy}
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
          <button
            type="button"
            className={css.saveFab}
            data-visible="true"
            aria-label={t("scrollToSave")}
            title={t("scrollToSave")}
            onClick={scrollToSave}
          >
            <Icon name="save" size={15} />
            <span>{t("save")}</span>
            <Icon name="chevronDown" size={14} />
          </button>
        </div>
      )}

      <div ref={footerRef} className={css.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>{t("cancel")}</button>
        <button type="submit" className={prodCss.primary} disabled={busy}>
          <Icon name="save" size={15} />{t("save")}
        </button>
      </div>
    </form>
  );
}
