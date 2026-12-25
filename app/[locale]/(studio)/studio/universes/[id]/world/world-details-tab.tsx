"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { detailFields } from "@/modules/world/contracts";
import {
  ReferenceGalleryPicker,
  ReferenceImageStrip,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import type { Place } from "../reference-data";
import { EditForm, Field, Rows, read, values, type Option } from "../creative-ui";
import { CardField, ScrollToSaveFab, StudioEmptyState } from "../studio-cards";
import { locationFields, type Entry, type Kind } from "./world-form";
import prodCss from "../production.module.css";
import cardCss from "../studio-cards.module.css";

const labelOf = (options: Option[], id?: string | null) => options.find((item) => item.value === id)?.label;

type WorldDetailsTabProps = {
  universeId: string;
  path: string;
  kind: Kind;
  place?: Place;
  entry?: Entry;
  version?: Entry["versions"][number];
  editable: boolean;
  editing: boolean;
  images: Option[];
  people: Option[];
  places: Option[];
  regions: Option[];
  other: Option[];
  stories: Option[];
  allItems: Array<{ id: string; name: string }>;
  onSelectItem: (id: string) => void;
  onEditingChange: (next: boolean) => void;
  onSaved: (key: string) => void;
};

export function WorldDetailsTab({
  universeId,
  path,
  kind,
  place,
  entry,
  version,
  editable,
  editing,
  images,
  people,
  places,
  regions,
  other,
  stories,
  allItems,
  onSelectItem,
  onEditingChange,
  onSaved,
}: WorldDetailsTabProps) {
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const w = useTranslations("world");
  const pt = useTranslations("persona");
  const footerRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);

  const isLocation = kind === "location";
  const d = version?.details;
  const activeDetailFields = detailFields.filter((field) => kind === "style" || field === "constraints" || field === "chronology");
  const savedRefIds = resolveReferenceImageIds(
    place?.imageId ?? version?.referenceId,
    isLocation ? place?.details.referenceImageIds : d?.referenceImageIds,
  );
  const galleryImages = toGalleryOptions(images);
  const syncKey = `${place?.versionId ?? version?.id ?? ""}:${place?.revision ?? version?.revision ?? 0}:${editing ? "1" : "0"}:${savedRefIds.join(",")}`;
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  const [referenceIds, setReferenceIds] = useState<string[]>(savedRefIds);
  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    setReferenceIds(savedRefIds);
  }

  if (editing && editable && (place || (entry && version))) {
    const apiPath = place
      ? `/api/v1/location-versions/${place.versionId}`
      : `/api/v1/world-records/${entry!.id}`;

    function payload(data: FormData) {
      const description = read(data, "description");
      if (isLocation && place) {
        return {
          revision: place.revision,
          description,
          imageId: referenceIds[0] ?? null,
          details: {
            ...Object.fromEntries(locationFields.map((key) => [key, read(data, key)])),
            regionId: data.get("regionId") || null,
            parentLocationId: data.get("parentLocationId") || null,
            space: data.get("space") || undefined,
            referenceImageIds: referenceIds,
          },
        };
      }
      return {
        action: "edit",
        versionId: version!.id,
        revision: version!.revision,
        title: read(data, "name"),
        description,
        referenceId: referenceIds[0] ?? null,
        referenceImageIds: referenceIds,
        ...Object.fromEntries(activeDetailFields.map((key) => [key, read(data, key)])),
        ownerId: data.get("ownerId") || null,
        locationId: data.get("locationId") || null,
        storyId: data.get("storyId") || null,
        relatedRecordId: data.get("relatedRecordId") || null,
        condition: read(data, "condition"),
        history: values(data, "history", ["storyId", "ownerId", "locationId", "condition"]),
      };
    }

    return (
      <EditForm
        key={place ? `${place.versionId}-${place.revision}` : `${version!.id}-${version!.revision}`}
        path={apiPath}
        method={isLocation ? "PATCH" : "POST"}
        body={payload}
        footerRef={footerRef}
        onBusyChange={setSaving}
        secondaryAction={(
          <button type="button" className={prodCss.btn} onClick={() => onEditingChange(false)}>
            {pt("cancel")}
          </button>
        )}
        done={(row) => {
          onEditingChange(false);
          onSaved(row.id ?? row.versionId ?? place?.id ?? entry?.id ?? "");
        }}
      >
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name={isLocation ? "mapPin" : "book"} size={14} />
              {t("worldBasicSection")}
            </span>
          </div>
          {!isLocation && (
            <CardField name="name" title={c("name")} value={version?.title} max={120} required />
          )}
          <CardField
            name="description"
            title={c("description")}
            value={place?.description ?? version?.description}
            max={2000}
            multiline
            rows={3}
            required={isLocation}
          />
          {(isLocation || kind === "prop") && (
            <div className={cardCss.traitGrid}>
              {isLocation && (
                <CardField
                  name="space"
                  title={t("space")}
                  value={place?.details.space}
                  options={(["interior", "exterior", "both"] as const).map((value) => ({ value, label: t(value) }))}
                />
              )}
              {kind === "prop" && (
                <CardField name="condition" title={t("condition")} value={d?.condition} max={300} />
              )}
            </div>
          )}
        </section>

        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="sliders" size={14} />
              {isLocation ? t("worldLocationDetails") : t("worldTechnicalDetails")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {isLocation
              ? locationFields.map((key) => (
                  <CardField key={key} name={key} title={t(key)} value={place?.details[key]} multiline />
                ))
              : activeDetailFields.map((key) => (
                  <CardField key={key} name={key} title={w(key)} value={d?.[key]} max={300} multiline />
                ))}
          </div>
        </section>

        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="link" size={14} />
              {t("links")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {isLocation ? (
              <>
                <CardField name="regionId" title={t("linkedRegion")} value={place?.details.regionId} options={regions} />
                <CardField name="parentLocationId" title={t("parentLocation")} value={place?.details.parentLocationId} options={places} />
              </>
            ) : (
              <>
                <CardField name="relatedRecordId" title={t("related")} value={d?.relatedRecordId} options={other} />
                <CardField name="locationId" title={t("location")} value={d?.locationId} options={places} />
                <CardField
                  name="ownerId"
                  title={kind === "prop" ? t("owner") : t("character")}
                  value={d?.ownerId}
                  options={people}
                />
                <CardField name="storyId" title={t("story")} value={d?.storyId} options={stories} />
              </>
            )}
          </div>
        </section>

        {kind === "prop" && (
          <section className={cardCss.card}>
            <div className={cardCss.cardTitle}>
              <span className={cardCss.cardTitleLabel}>
                <Icon name="history" size={14} />
                {t("propHistory")}
              </span>
            </div>
            {stories.length ? (
              <Rows name="history" items={d?.history ?? []} add={t("addEvent")} max={100}>
                {(item, k) => (
                  <>
                    <Field title={t("story")} name={`${k}storyId`} options={stories} value={item?.storyId} required />
                    <Field title={t("owner")} name={`${k}ownerId`} options={people} value={item?.ownerId} />
                    <Field title={t("location")} name={`${k}locationId`} options={places} value={item?.locationId} />
                    <Field title={t("condition")} name={`${k}condition`} value={item?.condition} max={300} />
                  </>
                )}
              </Rows>
            ) : (
              <p className={prodCss.muted}>{t("noStory")}</p>
            )}
          </section>
        )}

        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="image" size={14} />
              {c("image")}
            </span>
          </div>
          <ReferenceGalleryPicker
            label={c("image")}
            images={galleryImages}
            selectedIds={referenceIds}
            onChange={setReferenceIds}
            max={6}
            disabled={saving}
          />
        </section>

        <ScrollToSaveFab footerRef={footerRef} busy={saving} />
      </EditForm>
    );
  }

  // View Mode
  const filledLocationFields = place ? locationFields.filter((key) => Boolean(place.details[key])) : [];
  const filledRecordFields = !isLocation ? activeDetailFields.filter((key) => Boolean(d?.[key])) : [];
  const description = place?.description ?? version?.description ?? "";
  const linkedInternal = [
    place?.details.regionId,
    place?.details.parentLocationId,
    d?.locationId,
    d?.relatedRecordId,
  ].filter((val): val is string => Boolean(val));
  const hasLinks = Boolean(d?.ownerId || d?.storyId || linkedInternal.length > 0);
  const hasDetails = isLocation
    ? Boolean(place?.details.space || filledLocationFields.length > 0)
    : Boolean(d?.condition || filledRecordFields.length > 0);

  if (!description && !hasDetails && !hasLinks && !(d?.history && d.history.length > 0) && savedRefIds.length === 0) {
    return (
      <StudioEmptyState
        icon={isLocation ? "mapPin" : "book"}
        title={t("worldDetailsEmptyTitle")}
        body={t("worldDetailsEmptyBody")}
        actions={editable ? (
          <button type="button" className={prodCss.primary} onClick={() => onEditingChange(true)}>
            <Icon name="edit" size={14} />
            {t("worldEditDetails")}
          </button>
        ) : undefined}
      />
    );
  }

  return (
    <div className={cardCss.panelStack}>
      {(description || place?.details.space || d?.condition) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name={isLocation ? "mapPin" : "book"} size={14} />
              {t("worldBasicSection")}
            </span>
          </div>
          {description && (
            <div className={cardCss.proseSurface}>
              <small>{c("description")}</small>
              <p className={cardCss.prose}>{description}</p>
            </div>
          )}
          {(place?.details.space || d?.condition) && (
            <div className={cardCss.traitGrid}>
              {place?.details.space && (
                <div className={cardCss.traitBox}>
                  <small>{t("space")}</small>
                  <p>{t(place.details.space)}</p>
                </div>
              )}
              {d?.condition && (
                <div className={cardCss.traitBox}>
                  <small>{t("condition")}</small>
                  <p>{d.condition}</p>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {(filledLocationFields.length > 0 || filledRecordFields.length > 0) && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="sliders" size={14} />
              {isLocation ? t("worldLocationDetails") : t("worldTechnicalDetails")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {filledLocationFields.map((field) => (
              <div key={field} className={cardCss.traitBox}>
                <small>{t(field)}</small>
                <p>{place?.details[field]}</p>
              </div>
            ))}
            {filledRecordFields.map((field) => (
              <div key={field} className={cardCss.traitBox}>
                <small>{w(field)}</small>
                <p>{d?.[field]}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {hasLinks && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="link" size={14} />
              {t("links")}
            </span>
          </div>
          <div className={prodCss.row}>
            {d?.ownerId && labelOf(people, d.ownerId) && (
              <Link className={prodCss.btn} href={`${path}/characters?character=${d.ownerId}`}>
                <Icon name="user" size={13} />
                {labelOf(people, d.ownerId)}
              </Link>
            )}
            {d?.storyId && labelOf(stories, d.storyId) && (
              <Link className={prodCss.btn} href={`${path}/stories/${d.storyId}`}>
                <Icon name="film" size={13} />
                {labelOf(stories, d.storyId)}
              </Link>
            )}
            {linkedInternal.map((key) => {
              const target = allItems.find((row) => row.id === key);
              return target ? (
                <button key={key} type="button" className={prodCss.btn} onClick={() => onSelectItem(key)}>
                  <Icon name="globe" size={13} />
                  {target.name}
                </button>
              ) : null;
            })}
          </div>
        </section>
      )}

      {d?.history && d.history.length > 0 && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="history" size={14} />
              {t("propHistory")}
            </span>
          </div>
          <div className={cardCss.traitGrid}>
            {d.history.map((item, idx) => (
              <div key={`${item.storyId}-${idx}`} className={cardCss.traitBox}>
                <small>{labelOf(stories, item.storyId) ?? item.storyId}</small>
                <p>{[labelOf(people, item.ownerId), labelOf(places, item.locationId), item.condition].filter(Boolean).join(" · ")}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {savedRefIds.length > 0 && (
        <section className={cardCss.card}>
          <div className={cardCss.cardTitle}>
            <span className={cardCss.cardTitleLabel}>
              <Icon name="image" size={14} />
              {c("image")}
            </span>
          </div>
          <ReferenceImageStrip ids={savedRefIds} images={galleryImages} />
        </section>
      )}
    </div>
  );
}
