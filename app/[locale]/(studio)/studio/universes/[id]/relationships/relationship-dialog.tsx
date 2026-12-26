"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { FieldCaption } from "@/app/form-fields";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import {
  relationshipCategories,
  relationshipDirections,
  relationshipStatuses,
  type GraphCharacterNode,
  type RelationshipCategory,
  type RelationshipDirection,
  type RelationshipItem,
  type RelationshipStatus,
  type RelationshipStoryLink,
} from "@/modules/story/relationship-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import css from "./relationships.module.css";

export type RelationshipDraftSeed = {
  sourceCharacterId: string;
  targetCharacterId: string;
  editing?: RelationshipItem;
};

type DialogProps = {
  universeId: string;
  creativeConfig?: NormalizedCreativeConfig;
  characters: GraphCharacterNode[];
  stories: Option[];
  seed: RelationshipDraftSeed | null;
  onClose: () => void;
  onSaved: (item: RelationshipItem, isNew: boolean) => void;
};

const builtinCatSet = new Set<string>(relationshipCategories);

export function RelationshipDialog({ universeId, creativeConfig, characters, stories, seed, onClose, onSaved }: DialogProps) {
  const t = useTranslations("relationships");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const editing = seed?.editing;
  const catOptions = [
    ...relationshipCategories.map((cat) => ({ value: cat, label: t(`categories.${cat}`) })),
    ...(creativeConfig?.relationshipCategories ?? [])
      .filter((item) => !builtinCatSet.has(item.slug))
      .map((item) => ({ value: item.slug, label: item.label })),
  ];
  const initialCat = editing?.category ?? "family";
  const isKnownCat = catOptions.some((o) => o.value === initialCat);

  const [sourceId, setSourceId] = useState(seed?.sourceCharacterId ?? "");
  const [targetId, setTargetId] = useState(seed?.targetCharacterId ?? "");
  const [label, setLabel] = useState(editing?.label ?? "");
  const [reverseLabel, setReverseLabel] = useState(editing?.reverseLabel ?? "");
  const [category, setCategory] = useState<RelationshipCategory>(isKnownCat ? initialCat : "__custom__");
  const [customCategory, setCustomCategory] = useState(isKnownCat ? "" : initialCat);
  const [direction, setDirection] = useState<RelationshipDirection>(editing?.direction ?? "mutual");
  const [status, setStatus] = useState<RelationshipStatus>(editing?.status ?? "active");
  const [strength, setStrength] = useState(editing?.strength ?? 3);
  const [description, setDescription] = useState(editing?.description ?? "");
  const [storyLinks, setStoryLinks] = useState<RelationshipStoryLink[]>(editing?.storyLinks ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (seed) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [seed]);

  function swap() {
    setSourceId(targetId);
    setTargetId(sourceId);
  }

  function addMoment() {
    if (!stories.length || storyLinks.length >= 50) return;
    setStoryLinks([...storyLinks, { storyId: stories[0].value, moment: "" }]);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !seed) return;
    if (!sourceId || !targetId || sourceId === targetId) {
      setError(t("sameCharacterError"));
      return;
    }
    if (!label.trim()) {
      setError(t("validationError"));
      return;
    }

    const cleanedLinks = storyLinks
      .map((item) => ({ storyId: item.storyId, moment: item.moment.trim() }))
      .filter((item) => item.storyId && item.moment);

    setBusy(true);
    setError("");
    try {
      const endpoint = editing
        ? `/api/v1/universes/${universeId}/relationships/${editing.id}`
        : `/api/v1/universes/${universeId}/relationships`;
      const resolvedCat = category === "__custom__" ? (customCategory.trim() || "other") : category;
      const baseFields = {
        sourceCharacterId: sourceId,
        targetCharacterId: targetId,
        label: label.trim(),
        reverseLabel: reverseLabel.trim(),
        category: resolvedCat,
        direction,
        status,
        strength,
        description: description.trim(),
        storyLinks: cleanedLinks,
      };
      const payload = editing ? { revision: editing.revision, ...baseFields } : baseFields;

      const response = await fetch(endpoint, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(
          response.status === 409 ? t("conflictError")
            : code === "VALIDATION_ERROR" || response.status === 400 ? t("validationError")
              : t("saveFailed"),
        );
        return;
      }
      const json = (await response.json()) as { data: RelationshipItem };
      onSaved(json.data, !editing);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      wide
      busy={busy}
      title={editing ? t("edit") : t("add")}
      onClose={onClose}
    >
      <form className={css.formGrid} onSubmit={handleSubmit}>
        <div className={css.pairPicker}>
          <div className={css.pairPickerHead}>
            <FieldCaption required>{t("sourceCharacter")} → {t("targetCharacter")}</FieldCaption>
            <Tooltip content={t("swapCharacters")} wrapDisabled>
              <button type="button" className={`${css.btn} ${css.pairSwapBtn}`} onClick={swap} disabled={busy}
                aria-label={t("swapCharacters")}>
                <Icon name="swap" size={13} />{t("swapCharacters")}
              </button>
            </Tooltip>
          </div>
          <select required aria-label={t("sourceCharacter")} value={sourceId} onChange={(e) => setSourceId(e.target.value)} disabled={busy}>
            {characters.map((ch) => <option key={ch.id} value={ch.id}>{ch.name}</option>)}
          </select>
          <select required aria-label={t("targetCharacter")} value={targetId} onChange={(e) => setTargetId(e.target.value)} disabled={busy}>
            {characters.map((ch) => <option key={ch.id} value={ch.id}>{ch.name}</option>)}
          </select>
        </div>

        <div className={css.twoCol}>
          <label className={css.field}>
            <FieldCaption required>{t("label")}</FieldCaption>
            <input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)}
              placeholder={t("labelPlaceholder")} disabled={busy} />
          </label>
          <label className={css.field}>
            <FieldCaption>{t("reverseLabel")}</FieldCaption>
            <input maxLength={80} value={reverseLabel} onChange={(e) => setReverseLabel(e.target.value)}
              placeholder={t("reverseLabelPlaceholder")} disabled={busy} />
          </label>
        </div>

        <div className={css.twoCol}>
          <label className={css.field}>
            <FieldCaption required>{t("category")}</FieldCaption>
            <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}>
              {catOptions.map((cat) => (
                <option key={cat.value} value={cat.value}>{cat.label}</option>
              ))}
              <option value="__custom__">+ {t("customCategoryOption")}</option>
            </select>
            {category === "__custom__" && (
              <input
                value={customCategory}
                maxLength={48}
                required
                disabled={busy}
                placeholder={t("customCategoryPlaceholder")}
                aria-label={t("customCategoryOption")}
                onChange={(e) => setCustomCategory(e.target.value)}
              />
            )}
          </label>
          <label className={css.field}>
            <FieldCaption required>{t("direction")}</FieldCaption>
            <select value={direction} onChange={(e) => setDirection(e.target.value as RelationshipDirection)} disabled={busy}>
              {relationshipDirections.map((dir) => (
                <option key={dir} value={dir}>{t(`directions.${dir}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className={css.twoCol}>
          <label className={css.field}>
            <FieldCaption required>{t("status")}</FieldCaption>
            <select value={status} onChange={(e) => setStatus(e.target.value as RelationshipStatus)} disabled={busy}>
              {relationshipStatuses.map((st) => (
                <option key={st} value={st}>{t(`statuses.${st}`)}</option>
              ))}
            </select>
          </label>
          <label className={css.field}>
            <FieldCaption required>{t("strength")}</FieldCaption>
            <select value={String(strength)} onChange={(e) => setStrength(Number(e.target.value))} disabled={busy}>
              {([1, 2, 3, 4, 5] as const).map((level) => (
                <option key={level} value={level}>{t(`strengthLevels.${level}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <label className={css.field}>
          <FieldCaption>{t("description")}</FieldCaption>
          <textarea
            rows={5}
            maxLength={6000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("descriptionPlaceholder")}
            disabled={busy}
          />
          <span className={css.fieldMeta}>
            <span />
            <span>{description.length} / 6000</span>
          </span>
        </label>

        <div className={css.sectionBlock}>
          <div className={css.bondRowTop}>
            <span className={css.sectionLabel}>{t("storyLinks")}</span>
            {stories.length > 0 && storyLinks.length < 50 && (
              <button type="button" className={css.btn} onClick={addMoment} disabled={busy}>
                <Icon name="plus" size={14} />{t("addStoryLink")}
              </button>
            )}
          </div>
          {!stories.length && <small style={{ color: "var(--studio-muted)" }}>{t("noStories")}</small>}
          {storyLinks.map((link, index) => (
            <div key={index} className={css.storyRow}>
              <select
                aria-label={t("episode")}
                className={css.filterSelect}
                style={{ maxWidth: "none" }}
                value={link.storyId}
                disabled={busy}
                onChange={(e) => {
                  const next = [...storyLinks];
                  next[index] = { ...next[index], storyId: e.target.value };
                  setStoryLinks(next);
                }}
              >
                {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
              </select>
              <input
                className={css.searchInput}
                style={{ paddingInlineStart: 10 }}
                maxLength={600}
                value={link.moment}
                placeholder={t("momentPlaceholder")}
                disabled={busy}
                onChange={(e) => {
                  const next = [...storyLinks];
                  next[index] = { ...next[index], moment: e.target.value };
                  setStoryLinks(next);
                }}
              />
              <Tooltip content={t("delete")} wrapDisabled>
                <button
                  type="button"
                  className={css.iconBtn}
                  disabled={busy}
                  aria-label={t("delete")}
                  onClick={() => setStoryLinks(storyLinks.filter((_, i) => i !== index))}
                >
                  <Icon name="close" size={14} />
                </button>
              </Tooltip>
            </div>
          ))}
        </div>

        {error && <p className={dialogStyles.error} role="alert">{error}</p>}

        <div className={dialogStyles.actions}>
          <button type="button" className={css.btn} onClick={onClose} disabled={busy}>{t("cancel")}</button>
          <button type="submit" className={css.primaryBtn} disabled={busy}>
            <Icon name={editing ? "save" : "plus"} size={15} />
            {editing ? t("save") : t("create")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
