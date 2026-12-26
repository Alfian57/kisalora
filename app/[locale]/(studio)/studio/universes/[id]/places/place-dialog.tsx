"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { WorkspaceDialog } from "@/app/workspace-dialog";
import dialogStyles from "@/app/dialog.module.css";
import {
  defaultPlaceProfile,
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
import relCss from "../relationships/relationships.module.css";
import css from "./places.module.css";

type PlaceDialogProps = {
  universeId: string;
  creativeConfig?: NormalizedCreativeConfig;
  editing: PlaceNodeItem | null;
  characters: Option[];
  stories: Option[];
  images: Option[];
  onClose: () => void;
  onSaved: (place: PlaceNodeItem, isNew: boolean) => void;
};

const builtinTypeSet = new Set<string>(placeTypes);

export function PlaceDialog({ universeId, creativeConfig, editing, characters, stories, images, onClose, onSaved }: PlaceDialogProps) {
  const t = useTranslations("places");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialProfile = editing?.placeProfile ?? defaultPlaceProfile();
  const customTypes = creativeConfig?.placeTypes ?? [];
  const typeOptions = [
    ...placeTypes.map((value) => ({ value, label: t(`types.${value}`) })),
    ...customTypes.filter((item) => !builtinTypeSet.has(item.slug)).map((item) => ({ value: item.slug, label: item.label })),
  ];
  const isKnownType = typeOptions.some((o) => o.value === initialProfile.placeType);

  const initialRefIds = resolveReferenceImageIds(editing?.imageId, editing?.referenceImageIds);
  const [name, setName] = useState(editing?.name ?? "");
  const [shortDesc, setShortDesc] = useState(editing?.description ?? "");
  const [referenceIds, setReferenceIds] = useState<string[]>(initialRefIds);
  const [placeType, setPlaceType] = useState<PlaceType>(isKnownType ? initialProfile.placeType : "__custom__");
  const [customPlaceType, setCustomPlaceType] = useState<string>(isKnownType ? "" : initialProfile.placeType);
  const [summary, setSummary] = useState(initialProfile.summary);
  const [atmosphere, setAtmosphere] = useState(initialProfile.atmosphere);
  const [architecture, setArchitecture] = useState(initialProfile.architecture);
  const [history, setHistory] = useState(initialProfile.history);
  const [secrets, setSecrets] = useState(initialProfile.secrets);
  const [tags, setTags] = useState<string[]>(initialProfile.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [linkedCharacterIds, setLinkedCharacterIds] = useState<string[]>(initialProfile.linkedCharacterIds);
  const [linkedStoryIds, setLinkedStoryIds] = useState<string[]>(initialProfile.linkedStoryIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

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
    const coreDesc = (shortDesc.trim() || summary.trim()).slice(0, 2000);
    if (!cleanName || (!editing && !coreDesc)) {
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
      customFields: initialProfile.customFields ?? [],
      linkedCharacterIds,
      linkedStoryIds,
    };

    setBusy(true);
    setError("");
    try {
      if (!editing) {
        const nextDetails = referenceIds.length > 0 ? { referenceImageIds: referenceIds } : {};
        const createRes = await fetch(`/api/v1/universes/${universeId}/locations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: cleanName,
            description: coreDesc,
            imageId: referenceIds[0] ?? null,
            details: nextDetails,
          }),
        });
        if (!createRes.ok) {
          const code = await requestError(createRes);
          setError(code === "PLAN_LIMIT_REACHED" ? t("planLimitError") : code === "VALIDATION_ERROR" ? t("validationError") : t("saveFailed"));
          return;
        }
        const createdJson = (await createRes.json()) as {
          data: { id: string; name: string; versionId: string; version: number; revision?: number };
        };
        const profRes = await fetch(`/api/v1/locations/${createdJson.data.id}/profile`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: 1, name: cleanName, profile: profilePayload }),
        });
        const profJson = profRes.ok
          ? ((await profRes.json()) as { data: { placeProfile: NormalizedPlaceProfile; placeRevision: number } }).data
          : { placeProfile: profilePayload, placeRevision: 1 };

        onSaved({
          id: createdJson.data.id,
          name: cleanName,
          description: coreDesc,
          imageId: referenceIds[0] ?? null,
          referenceImageIds: referenceIds,
          approved: true,
          version: createdJson.data.version,
          versionId: createdJson.data.versionId,
          versionRevision: createdJson.data.revision ?? 1,
          details: nextDetails,
          placeProfile: profJson.placeProfile,
          placeRevision: profJson.placeRevision,
          mapX: null,
          mapY: null,
        }, true);
        return;
      }

      const patchRes = await fetch(`/api/v1/locations/${editing.id}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: editing.placeRevision,
          name: cleanName,
          profile: profilePayload,
        }),
      });
      if (!patchRes.ok) {
        const code = await requestError(patchRes);
        setError(patchRes.status === 409 ? t("conflictError") : code === "VALIDATION_ERROR" ? t("validationError") : t("saveFailed"));
        return;
      }
      const saved = (await patchRes.json()) as {
        data: { id: string; name: string; placeProfile: NormalizedPlaceProfile; placeRevision: number };
      };

      let nextImageId = editing.imageId;
      let nextReferenceIds = editing.referenceImageIds;
      let nextVersionRevision = editing.versionRevision;
      let nextDetails = editing.details;
      const refsChanged = referenceIds.join(",") !== initialRefIds.join(",");
      if (refsChanged) {
        const updatedDetails = {
          ...editing.details,
          referenceImageIds: referenceIds,
        };
        const verRes = await fetch(`/api/v1/location-versions/${editing.versionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            revision: editing.versionRevision,
            description: editing.description || summary.trim() || cleanName,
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
        nextVersionRevision = verJson.data?.revision ?? editing.versionRevision + 1;
        nextDetails = referenceIds.length > 0 ? updatedDetails : { ...editing.details, referenceImageIds: undefined };
      }

      onSaved({
        ...editing,
        name: saved.data.name,
        imageId: nextImageId,
        referenceImageIds: nextReferenceIds,
        versionRevision: nextVersionRevision,
        details: nextDetails,
        placeProfile: saved.data.placeProfile,
        placeRevision: saved.data.placeRevision,
      }, false);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog
      ref={dialogRef}
      size="xl"
      busy={busy}
      title={editing ? t("editPlace") : t("addPlace")}
      onClose={onClose}
    >
      <form className={relCss.formGrid} onSubmit={handleSubmit}>
        <div className={dialogStyles.cols2}>
          <label className={relCss.field}>
            <FieldCaption required>{t("placeName")}</FieldCaption>
            <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}
              placeholder={t("placeNamePlaceholder")} disabled={busy} />
          </label>
          <label className={relCss.field}>
            <FieldCaption required>{t("placeType")}</FieldCaption>
            <select value={placeType} onChange={(e) => setPlaceType(e.target.value)} disabled={busy}>
              {typeOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              <option value="__custom__">+ {t("customTypeOption")}</option>
            </select>
            {placeType === "__custom__" && (
              <input
                value={customPlaceType}
                maxLength={48}
                required
                disabled={busy}
                placeholder={t("customTypePlaceholder")}
                aria-label={t("customTypeOption")}
                onChange={(e) => setCustomPlaceType(e.target.value)}
              />
            )}
          </label>
        </div>

        <div className={editing ? undefined : dialogStyles.cols2}>
          {!editing && (
            <label className={relCss.field}>
              <FieldCaption required>{t("shortDescription")}</FieldCaption>
              <textarea rows={3} required maxLength={500} value={shortDesc} onChange={(e) => setShortDesc(e.target.value)}
                placeholder={t("shortDescriptionPlaceholder")} disabled={busy} />
            </label>
          )}
          <label className={relCss.field}>
            <FieldCaption>{t("summary")}</FieldCaption>
            <textarea rows={3} maxLength={6000} value={summary} onChange={(e) => setSummary(e.target.value)}
              placeholder={t("summaryPlaceholder")} disabled={busy} />
          </label>
        </div>

        <div className={dialogStyles.cols2}>
          <label className={relCss.field}>
            <FieldCaption>{t("atmosphere")}</FieldCaption>
            <textarea rows={2} maxLength={1600} value={atmosphere} onChange={(e) => setAtmosphere(e.target.value)}
              placeholder={t("atmospherePlaceholder")} disabled={busy} style={{ minHeight: 74 }} />
          </label>
          <label className={relCss.field}>
            <FieldCaption>{t("architecture")}</FieldCaption>
            <textarea rows={2} maxLength={1600} value={architecture} onChange={(e) => setArchitecture(e.target.value)}
              placeholder={t("architecturePlaceholder")} disabled={busy} style={{ minHeight: 74 }} />
          </label>
        </div>

        <div className={dialogStyles.cols2}>
          <label className={relCss.field}>
            <FieldCaption>{t("history")}</FieldCaption>
            <textarea rows={2} maxLength={3000} value={history} onChange={(e) => setHistory(e.target.value)}
              placeholder={t("historyPlaceholder")} disabled={busy} style={{ minHeight: 74 }} />
          </label>
          <label className={relCss.field}>
            <FieldCaption>{t("secrets")}</FieldCaption>
            <textarea rows={2} maxLength={2000} value={secrets} onChange={(e) => setSecrets(e.target.value)}
              placeholder={t("secretsPlaceholder")} disabled={busy} style={{ minHeight: 74 }} />
          </label>
        </div>

        <div className={dialogStyles.cols3}>
          <div className={relCss.field}>
            <FieldCaption>{t("tags")}</FieldCaption>
            {tags.length > 0 && (
              <div className={css.tagWrap}>
                {tags.map((item) => (
                  <span key={item} className={css.tagChip}>
                    {item}
                    <Tooltip content={t("removeTag", { tag: item })} wrapDisabled>
                      <button type="button" aria-label={t("removeTag", { tag: item })}
                        style={{ border: 0, background: "transparent", color: "inherit", padding: 0 }}
                        disabled={busy} onClick={() => setTags(tags.filter((v) => v !== item))}>
                        <Icon name="close" size={11} />
                      </button>
                    </Tooltip>
                  </span>
                ))}
              </div>
            )}
            <div className={css.tagInputRow}>
              <input value={tagDraft} maxLength={60} placeholder={t("tagPlaceholder")} disabled={busy}
                onChange={(e) => setTagDraft(e.target.value)} onKeyDown={handleTagKey} />
              <button type="button" className={relCss.btn} disabled={busy || !tagDraft.trim()} onClick={commitTag}>
                {t("addTag")}
              </button>
            </div>
          </div>

          <div className={relCss.field}>
            <FieldCaption>{t("linkedCharacters")}</FieldCaption>
            {characters.length ? (
              <div className={css.checkGrid}>
                {characters.map((ch) => (
                  <label key={ch.value} className={css.checkItem}>
                    <input type="checkbox" checked={linkedCharacterIds.includes(ch.value)} disabled={busy}
                      onChange={() => toggleId(linkedCharacterIds, ch.value, setLinkedCharacterIds)} />
                    <span>{ch.label}</span>
                  </label>
                ))}
              </div>
            ) : <small style={{ color: "var(--studio-muted)" }}>{t("noCharacters")}</small>}
          </div>

          <div className={relCss.field}>
            <FieldCaption>{t("linkedStories")}</FieldCaption>
            {stories.length ? (
              <div className={css.checkGrid}>
                {stories.map((st) => (
                  <label key={st.value} className={css.checkItem}>
                    <input type="checkbox" checked={linkedStoryIds.includes(st.value)} disabled={busy}
                      onChange={() => toggleId(linkedStoryIds, st.value, setLinkedStoryIds)} />
                    <span>{st.label}</span>
                  </label>
                ))}
              </div>
            ) : <small style={{ color: "var(--studio-muted)" }}>{t("noStories")}</small>}
          </div>
        </div>

        <ReferenceGalleryPicker
          label={t("referenceImage")}
          images={toGalleryOptions(images)}
          selectedIds={referenceIds}
          onChange={setReferenceIds}
          max={6}
          disabled={busy}
        />

        {error && <p className={dialogStyles.error} role="alert">{error}</p>}

        <div className={dialogStyles.actions}>
          <button type="button" className={relCss.btn} onClick={onClose} disabled={busy}>{t("cancel")}</button>
          <button type="submit" className={relCss.primaryBtn} disabled={busy}>
            <Icon name={editing ? "save" : "plus"} size={15} />
            {editing ? t("save") : t("create")}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
