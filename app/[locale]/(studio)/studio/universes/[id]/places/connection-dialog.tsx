"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { StudioActionDialog } from "@/app/studio-action-dialog";
import dialogStyles from "@/app/dialog.module.css";
import {
  locationConnectionCategories,
  locationConnectionDirections,
  locationConnectionStatuses,
  type LocationConnectionCategory,
  type LocationConnectionDirection,
  type LocationConnectionItem,
  type LocationConnectionStatus,
  type PlaceNodeItem,
  type PlaceStoryLink,
} from "@/modules/world/place-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import type { Option } from "../creative-ui";
import css from "../relationships/relationships.module.css";

export type ConnectionDraftSeed = {
  sourceLocationId: string;
  targetLocationId: string;
  editing?: LocationConnectionItem;
};

type DialogProps = {
  universeId: string;
  creativeConfig?: NormalizedCreativeConfig;
  places: PlaceNodeItem[];
  stories: Option[];
  seed: ConnectionDraftSeed;
  onClose: () => void;
  onSaved: (item: LocationConnectionItem, isNew: boolean) => void;
};

const builtinCatSet = new Set<string>(locationConnectionCategories);

export function PlaceConnectionDialog({ universeId, creativeConfig, places, stories, seed, onClose, onSaved }: DialogProps) {
  const t = useTranslations("places");
  const editing = seed.editing;
  const catOptions = [
    ...locationConnectionCategories.map((cat) => ({ value: cat, label: t(`categories.${cat}`) })),
    ...(creativeConfig?.connectionCategories ?? [])
      .filter((item) => !builtinCatSet.has(item.slug))
      .map((item) => ({ value: item.slug, label: item.label })),
  ];
  const initialCat = editing?.category ?? "route";
  const isKnownCat = catOptions.some((o) => o.value === initialCat);

  const [sourceId, setSourceId] = useState(seed.sourceLocationId);
  const [targetId, setTargetId] = useState(seed.targetLocationId);
  const [label, setLabel] = useState(editing?.label ?? "");
  const [reverseLabel, setReverseLabel] = useState(editing?.reverseLabel ?? "");
  const [category, setCategory] = useState<LocationConnectionCategory>(isKnownCat ? initialCat : "__custom__");
  const [customCategory, setCustomCategory] = useState(isKnownCat ? "" : initialCat);
  const [direction, setDirection] = useState<LocationConnectionDirection>(editing?.direction ?? "mutual");
  const [status, setStatus] = useState<LocationConnectionStatus>(editing?.status ?? "open");
  const [travelTime, setTravelTime] = useState(editing?.travelTime ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [storyLinks, setStoryLinks] = useState<PlaceStoryLink[]>(editing?.storyLinks ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
    if (busy) return;
    if (!sourceId || !targetId || sourceId === targetId) {
      setError(t("samePlaceError"));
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
        ? `/api/v1/universes/${universeId}/place-connections/${editing.id}`
        : `/api/v1/universes/${universeId}/place-connections`;
      const resolvedCategory = category === "__custom__" ? (customCategory.trim() || "route") : category;
      const baseBody = {
        sourceLocationId: sourceId,
        targetLocationId: targetId,
        label: label.trim(),
        reverseLabel: reverseLabel.trim(),
        category: resolvedCategory,
        direction,
        status,
        travelTime: travelTime.trim(),
        description: description.trim(),
        storyLinks: cleanedLinks,
      };
      const response = await fetch(endpoint, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { revision: editing.revision, ...baseBody } : baseBody),
      });
      if (!response.ok) {
        const code = await requestError(response);
        setError(response.status === 409 ? t("conflictError") : code === "VALIDATION_ERROR" ? t("validationError") : t("saveFailed"));
        return;
      }
      const json = (await response.json()) as { data: LocationConnectionItem };
      onSaved(json.data, !editing);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioActionDialog
      open
      wide
      busy={busy}
      title={editing ? t("editConnection") : t("addConnection")}
      onClose={onClose}
    >
      <form className={css.formGrid} onSubmit={handleSubmit}>
        <div className={css.pairPicker}>
          <div className={dialogStyles.cols2}>
            <label className={css.field}>
              <FieldCaption required>{t("sourcePlace")}</FieldCaption>
              <select required value={sourceId} onChange={(e) => setSourceId(e.target.value)} disabled={busy}>
                {places.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
              </select>
            </label>
            <label className={css.field}>
              <FieldCaption required>{t("targetPlace")}</FieldCaption>
              <select required value={targetId} onChange={(e) => setTargetId(e.target.value)} disabled={busy}>
                {places.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
              </select>
            </label>
          </div>
          <div className={css.pairPickerHead}>
            <span />
            <button type="button" className={`${css.btn} ${css.pairSwapBtn}`} onClick={swap} disabled={busy}>
              <Icon name="swap" size={13} />{t("swapPlaces")}
            </button>
          </div>
        </div>

        <div className={dialogStyles.cols2}>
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

        <div className={dialogStyles.cols2}>
          <div className={css.field}>
            <label>
              <FieldCaption required>{t("category")}</FieldCaption>
              <select required value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}>
                {catOptions.map((cat) => (
                  <option key={cat.value} value={cat.value}>{cat.label}</option>
                ))}
                <option value="__custom__">{t("customCategoryOption")}</option>
              </select>
            </label>
            {category === "__custom__" && (
              <label>
                <FieldCaption required>{t("customCategoryOption")}</FieldCaption>
                <input
                  value={customCategory}
                  maxLength={48}
                  required
                  disabled={busy}
                  placeholder={t("customCategoryPlaceholder")}
                  onChange={(e) => setCustomCategory(e.target.value)}
                />
              </label>
            )}
          </div>
          <label className={css.field}>
            <FieldCaption required>{t("direction")}</FieldCaption>
            <select required value={direction} onChange={(e) => setDirection(e.target.value as LocationConnectionDirection)} disabled={busy}>
              {locationConnectionDirections.map((dir) => (
                <option key={dir} value={dir}>{t(`directions.${dir}`)}</option>
              ))}
            </select>
          </label>
        </div>

        <div className={dialogStyles.cols2}>
          <label className={css.field}>
            <FieldCaption required>{t("status")}</FieldCaption>
            <select required value={status} onChange={(e) => setStatus(e.target.value as LocationConnectionStatus)} disabled={busy}>
              {locationConnectionStatuses.map((st) => (
                <option key={st} value={st}>{t(`statuses.${st}`)}</option>
              ))}
            </select>
          </label>
          <label className={css.field}>
            <FieldCaption>{t("travelTime")}</FieldCaption>
            <input maxLength={120} value={travelTime} onChange={(e) => setTravelTime(e.target.value)}
              placeholder={t("travelTimePlaceholder")} disabled={busy} />
          </label>
        </div>

        <label className={css.field}>
          <FieldCaption>{t("connectionDescription")}</FieldCaption>
          <textarea rows={4} maxLength={6000} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder={t("connectionDescriptionPlaceholder")} disabled={busy} />
        </label>

        <div className={css.sectionBlock}>
          <div className={css.bondRowTop}>
            <FieldCaption>{t("storyLinks")}</FieldCaption>
            {stories.length > 0 && storyLinks.length < 50 && (
              <button type="button" className={css.btn} onClick={addMoment} disabled={busy}>
                <Icon name="plus" size={14} />{t("addStoryLink")}
              </button>
            )}
          </div>
          {!stories.length && <small className={css.bondRowSub}>{t("noStories")}</small>}
          {storyLinks.map((link, index) => (
            <div key={index} className={css.storyRow}>
              <select
                aria-label={t("storyLinks")}
                className={css.filterSelect}
                style={{ maxWidth: "none" }}
                value={link.storyId}
                disabled={busy}
                onChange={(e) => setStoryLinks(storyLinks.map((row, i) => i === index ? { ...row, storyId: e.target.value } : row))}
              >
                {stories.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
              </select>
              <input
                aria-label={t("momentPlaceholder")}
                className={css.searchInput}
                style={{ paddingInlineStart: 10 }}
                maxLength={600}
                value={link.moment}
                placeholder={t("momentPlaceholder")}
                disabled={busy}
                onChange={(e) => setStoryLinks(storyLinks.map((row, i) => i === index ? { ...row, moment: e.target.value } : row))}
              />
              <Tooltip content={t("removeStoryLink")} wrapDisabled>
                <button type="button" className={css.iconBtn} disabled={busy}
                  aria-label={t("removeStoryLink")}
                  onClick={() => setStoryLinks(storyLinks.filter((_, i) => i !== index))}>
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
    </StudioActionDialog>
  );
}
