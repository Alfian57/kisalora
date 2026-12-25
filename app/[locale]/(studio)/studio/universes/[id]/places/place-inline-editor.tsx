"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import {
  placeTypes,
  type NormalizedPlaceProfile,
  type PlaceNodeItem,
  type PlaceType,
} from "@/modules/world/place-contracts";
import type { NormalizedCreativeConfig } from "@/modules/universe/creative-config";
import { requestError } from "../../../studio-actions";
import {
  ReferenceGalleryPicker,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import type { Option } from "../creative-ui";
import { CardField } from "../studio-cards";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";
import personaCss from "../characters/persona.module.css";
import worldProfileCss from "../world/world-profile.module.css";

const builtinTypeSet = new Set<string>(placeTypes);

export function PlaceInlineEditor({
  place,
  creativeConfig,
  characters,
  stories,
  images,
  onCancel,
  onSaved,
}: {
  place: PlaceNodeItem;
  creativeConfig?: NormalizedCreativeConfig;
  characters: Option[];
  stories: Option[];
  images: Option[];
  onCancel: () => void;
  onSaved: (next: PlaceNodeItem) => void;
}) {
  const t = useTranslations("places");
  const c = useTranslations("creative");
  const initial = place.placeProfile;
  const initialRefIds = resolveReferenceImageIds(place.imageId, place.referenceImageIds);
  const typeOptions = [
    ...placeTypes.map((value) => ({ value, label: t(`types.${value}`) })),
    ...(creativeConfig?.placeTypes ?? [])
      .filter((item) => !builtinTypeSet.has(item.slug))
      .map((item) => ({ value: item.slug, label: item.label })),
  ];
  const isKnownType = typeOptions.some((o) => o.value === initial.placeType);

  const [name, setName] = useState(place.name);
  const [placeType, setPlaceType] = useState<PlaceType>(isKnownType ? initial.placeType : "__custom__");
  const [customPlaceType, setCustomPlaceType] = useState<string>(isKnownType ? "" : initial.placeType);
  const [summary, setSummary] = useState(initial.summary || place.description);
  const [atmosphere, setAtmosphere] = useState(initial.atmosphere);
  const [architecture, setArchitecture] = useState(initial.architecture);
  const [history, setHistory] = useState(initial.history);
  const [secrets, setSecrets] = useState(initial.secrets);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [linkedCharacterIds, setLinkedCharacterIds] = useState<string[]>(initial.linkedCharacterIds);
  const [linkedStoryIds, setLinkedStoryIds] = useState<string[]>(initial.linkedStoryIds);
  const [referenceIds, setReferenceIds] = useState<string[]>(initialRefIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function commitTag() {
    const clean = tagDraft.trim();
    if (!clean || tags.length >= 20) return;
    if (!tags.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setTags([...tags, clean.slice(0, 60)]);
    }
    setTagDraft("");
  }

  function handleTagKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitTag();
    }
  }

  function toggleId(list: string[], id: string, setter: (next: string[]) => void) {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError(t("validationError"));
      return;
    }

    const resolvedType = placeType === "__custom__" ? (customPlaceType.trim() || "other") : placeType;
    const profilePayload: NormalizedPlaceProfile = {
      placeType: resolvedType,
      summary: summary.trim(),
      atmosphere: atmosphere.trim(),
      architecture: architecture.trim(),
      history: history.trim(),
      secrets: secrets.trim(),
      tags,
      customFields: initial.customFields ?? [],
      linkedCharacterIds,
      linkedStoryIds,
    };

    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/v1/locations/${place.id}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: place.placeRevision,
          name: cleanName,
          profile: profilePayload,
        }),
      });
      if (!res.ok) {
        const code = await requestError(res);
        setError(res.status === 409 ? t("conflictError") : code ? t("saveFailed") : t("saveFailed"));
        return;
      }
      const json = (await res.json()) as {
        data: { id: string; name: string; placeProfile: NormalizedPlaceProfile; placeRevision: number };
      };

      let nextImageId = place.imageId;
      let nextReferenceIds = place.referenceImageIds;
      let nextVersionRevision = place.versionRevision;
      let nextDetails = place.details;
      if (referenceIds.join(",") !== initialRefIds.join(",")) {
        const updatedDetails = {
          ...place.details,
          referenceImageIds: referenceIds,
        };
        const verRes = await fetch(`/api/v1/location-versions/${place.versionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            revision: place.versionRevision,
            description: place.description || summary.trim() || cleanName,
            imageId: referenceIds[0] ?? null,
            details: updatedDetails,
          }),
        });
        if (!verRes.ok) {
          setError(verRes.status === 409 ? t("conflictError") : t("saveFailed"));
          return;
        }
        const verJson = (await verRes.json()) as { data?: { revision?: number } };
        nextImageId = referenceIds[0] ?? null;
        nextReferenceIds = referenceIds;
        nextVersionRevision = verJson.data?.revision ?? place.versionRevision + 1;
        nextDetails = referenceIds.length > 0 ? updatedDetails : { ...place.details, referenceImageIds: undefined };
      }

      onSaved({
        ...place,
        name: json.data.name,
        imageId: nextImageId,
        referenceImageIds: nextReferenceIds,
        versionRevision: nextVersionRevision,
        details: nextDetails,
        placeProfile: json.data.placeProfile,
        placeRevision: json.data.placeRevision,
      });
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={cardCss.panelStack} onSubmit={handleSubmit}>
      <CardField
        title={c("name")}
        value={name}
        controlled
        onChange={setName}
        max={120}
        required
        disabled={busy}
      />

      <CardField
        title={t("placeType")}
        value={placeType}
        controlled
        onChange={(next) => setPlaceType(next || "other")}
        options={[...typeOptions, { value: "__custom__", label: `+ ${t("customTypeOption")}` }]}
        required
        disabled={busy}
      />
      {placeType === "__custom__" && (
        <CardField
          title={t("customTypeOption")}
          value={customPlaceType}
          controlled
          onChange={setCustomPlaceType}
          max={48}
          required
          disabled={busy}
          placeholder={t("customTypePlaceholder")}
        />
      )}

      <div className={cardCss.traitBox}>
        <small>{t("tags")}</small>
        {tags.length > 0 && (
          <ul className={personaCss.traitList}>
            {tags.map((tag) => (
              <li key={tag} className={`${personaCss.traitListItem} ${personaCss.traitEditItem}`} data-tone="green">
                <span className={personaCss.traitDot} aria-hidden="true" />
                <span className={personaCss.traitItemText}>{tag}</span>
                <button
                  type="button"
                  className={personaCss.traitRemoveBtn}
                  disabled={busy}
                  aria-label={tag}
                  onClick={() => setTags(tags.filter((v) => v !== tag))}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={personaCss.traitAddRow}>
          <input
            value={tagDraft}
            maxLength={60}
            disabled={busy}
            placeholder={t("tagPlaceholder")}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={handleTagKey}
          />
          <Tooltip content={t("addTag")} wrapDisabled>
            <button
              type="button"
              className={personaCss.traitAddBtn}
              disabled={busy || !tagDraft.trim()}
              aria-label={t("addTag")}
              onClick={commitTag}
            >
              <Icon name="plus" size={14} />
            </button>
          </Tooltip>
        </div>
      </div>

      <CardField
        title={t("summary")}
        value={summary}
        controlled
        onChange={setSummary}
        multiline
        rows={2}
        max={1600}
        disabled={busy}
      />

      <CardField
        title={t("atmosphere")}
        value={atmosphere}
        controlled
        onChange={setAtmosphere}
        multiline
        rows={2}
        max={1600}
        disabled={busy}
      />

      <CardField
        title={t("architecture")}
        value={architecture}
        controlled
        onChange={setArchitecture}
        multiline
        rows={2}
        max={1600}
        disabled={busy}
      />

      <CardField
        title={t("history")}
        value={history}
        controlled
        onChange={setHistory}
        multiline
        rows={2}
        max={2400}
        disabled={busy}
      />

      <CardField
        title={t("secrets")}
        value={secrets}
        controlled
        onChange={setSecrets}
        multiline
        rows={2}
        max={1600}
        disabled={busy}
        tone="secret"
      />

      {characters.length > 0 && (
        <div className={cardCss.traitBox}>
          <small>{t("linkedCharacters")}</small>
          <div className={worldProfileCss.checkGrid}>
            {characters.map((ch) => (
              <label key={ch.value} className={worldProfileCss.checkItem}>
                <input
                  type="checkbox"
                  checked={linkedCharacterIds.includes(ch.value)}
                  disabled={busy}
                  onChange={() => toggleId(linkedCharacterIds, ch.value, setLinkedCharacterIds)}
                />
                <span>{ch.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {stories.length > 0 && (
        <div className={cardCss.traitBox}>
          <small>{t("linkedStories")}</small>
          <div className={worldProfileCss.checkGrid}>
            {stories.map((st) => (
              <label key={st.value} className={worldProfileCss.checkItem}>
                <input
                  type="checkbox"
                  checked={linkedStoryIds.includes(st.value)}
                  disabled={busy}
                  onChange={() => toggleId(linkedStoryIds, st.value, setLinkedStoryIds)}
                />
                <span>{st.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      <ReferenceGalleryPicker
        label={t("referenceImage")}
        images={toGalleryOptions(images)}
        selectedIds={referenceIds}
        onChange={setReferenceIds}
        max={6}
        disabled={busy}
      />

      {error && <p className={prodCss.bad} role="alert">{error}</p>}

      <div className={cardCss.footerActions}>
        <button type="button" className={prodCss.btn} onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </button>
        <button type="submit" className={prodCss.primary} disabled={busy}>
          <Icon name="save" size={14} />
          {t("save")}
        </button>
      </div>
    </form>
  );
}
