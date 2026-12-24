"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import { detailFields } from "@/modules/world/contracts";
import type { listWorldRecords } from "@/modules/world/service";
import {
  ReferenceGalleryPicker,
  resolveReferenceImageIds,
  toGalleryOptions,
} from "../ai/reference-gallery-picker";
import type { Place } from "../reference-data";
import { EditForm, Field, read, Rows, values, type Option } from "../creative-ui";
import css from "../production.module.css";

export type Entry = Awaited<ReturnType<typeof listWorldRecords>>[number];
type Version = Entry["versions"][number];
export type Kind = "location" | Entry["kind"];
export const locationFields = ["region", "landmarks", "time", "weather", "lighting", "sound", "constraints"] as const;
type Props = {
  id: string; kind: Kind; place?: Place; entry?: Entry; version?: Version; images: Option[]; people: Option[];
  places: Option[]; regions: Option[]; other: Option[]; stories: Option[]; done: (key: string) => void;
  kindField?: ReactNode; onCancel?: () => void;
};

export function WorldForm({ id, kind, place, entry, version, images, people, places, regions, other, stories, done, kindField, onCancel }: Props) {
  const c = useTranslations("creative");
  const w = useTranslations("world");
  const t = useTranslations("production");
  const dCopy = useTranslations("dialogs");
  const d = version?.details;
  const location = kind === "location";
  const entityKey = `${place?.versionId ?? version?.id ?? ""}:${place?.revision ?? version?.revision ?? 0}`;
  const initialRefIds = resolveReferenceImageIds(
    place?.imageId ?? version?.referenceId,
    location ? place?.details.referenceImageIds : d?.referenceImageIds,
  );
  const [prevEntityKey, setPrevEntityKey] = useState(entityKey);
  const [referenceIds, setReferenceIds] = useState<string[]>(initialRefIds);
  if (entityKey !== prevEntityKey) {
    setPrevEntityKey(entityKey);
    setReferenceIds(initialRefIds);
  }
  const fields = detailFields.filter((field) => kind === "style" || field === "constraints" || field === "chronology");
  const path = place ? `/api/v1/location-versions/${place.versionId}`
    : entry ? `/api/v1/world-records/${entry.id}`
      : `/api/v1/universes/${id}/${location ? "locations" : "world-records"}`;
  function payload(data: FormData) {
    const description = data.get("description");
    if (location) return {
      ...(place ? { revision: place.revision } : { name: data.get("name") }),
      description, imageId: referenceIds[0] ?? null,
      details: {
        ...Object.fromEntries(locationFields.map((key) => [key, read(data, key)])),
        regionId: data.get("regionId") || null, parentLocationId: data.get("parentLocationId") || null, space: data.get("space") || undefined,
        referenceImageIds: referenceIds,
      },
    };
    return {
      ...(version ? { action: "edit", versionId: version.id, revision: version.revision } : { kind }),
      title: data.get("name"), description, referenceId: referenceIds[0] ?? null,
      referenceImageIds: referenceIds,
      ...Object.fromEntries(fields.map((key) => [key, read(data, key)])),
      ownerId: data.get("ownerId") || null, locationId: data.get("locationId") || null,
      storyId: data.get("storyId") || null, relatedRecordId: data.get("relatedRecordId") || null,
      condition: read(data, "condition"), history: values(data, "history", ["storyId", "ownerId", "locationId", "condition"]),
    };
  }
  return <EditForm path={path} method={place ? "PATCH" : "POST"} body={payload} done={(row) => done(row.versionId ?? row.id ?? "")}
    label={place || entry ? undefined : location ? c("createLocation") : w("create")}
    secondaryAction={onCancel ? (
      <button type="button" className={css.btn} onClick={onCancel}>{dCopy("cancel")}</button>
    ) : undefined}>
    {(kindField || !place) && (
      <div className={kindField && !place ? dialogStyles.cols2 : undefined} style={{ marginTop: 8 }}>
        {kindField}
        {!place && <Field title={c("name")} name="name" max={120} value={version?.title} required />}
      </div>
    )}
    <Field title={c("description")} name="description" value={place?.description ?? version?.description} max={2000} multiline required={location} />
    {location ? <>
      <div className={dialogStyles.cols3}>
        <Field title={t("space")} name="space" value={place?.details.space}
          options={(["interior", "exterior", "both"] as const).map((value) => ({ value, label: t(value) }))} />
        <Field title={t("linkedRegion")} name="regionId" value={place?.details.regionId} options={regions} />
        <Field title={t("parentLocation")} name="parentLocationId" value={place?.details.parentLocationId} options={places} />
      </div>
      <div className={dialogStyles.cols3}>{locationFields.map((key) =>
        <Field title={t(key)} name={key} key={key} value={place?.details[key]} />)}</div>
    </> : <>
      {fields.length > 0 && (
        <div className={fields.length >= 3 ? dialogStyles.cols3 : dialogStyles.cols2}>
          {fields.map((key) => <Field title={w(key)} name={key} key={key} max={300} value={d?.[key]} />)}
        </div>
      )}
      <h3 style={{ margin: "2px 0 0" }}>{t("links")}</h3>
      <div className={dialogStyles.cols3}>
        <Field title={t("related")} name="relatedRecordId" options={other} value={d?.relatedRecordId} />
        <Field title={t("location")} name="locationId" options={places} value={d?.locationId} />
        <Field title={kind === "prop" ? t("owner") : t("character")} name="ownerId" options={people} value={d?.ownerId} />
        <Field title={t("story")} name="storyId" options={stories} value={d?.storyId} />
        {kind === "prop" && <Field title={t("condition")} name="condition" value={d?.condition} max={300} />}
      </div>
      {kind === "prop" && <>
        <h3 style={{ margin: "2px 0 0" }}>{t("propHistory")}</h3>
        {stories.length ? <Rows name="history" items={d?.history ?? []} add={t("addEvent")} max={100}>{(item, k) => (
          <div className={dialogStyles.cols2}>
            <Field title={t("story")} name={k+"storyId"} options={stories} value={item?.storyId} required />
            <Field title={t("owner")} name={k+"ownerId"} options={people} value={item?.ownerId} />
            <Field title={t("location")} name={k+"locationId"} options={places} value={item?.locationId} />
            <Field title={t("condition")} name={k+"condition"} value={item?.condition} max={300} />
          </div>
        )}</Rows> : <p className={css.muted}>{t("noStory")}</p>}
      </>}
    </>}
    <ReferenceGalleryPicker
      label={c("image")}
      images={toGalleryOptions(images)}
      selectedIds={referenceIds}
      onChange={setReferenceIds}
      max={6}
    />
  </EditForm>;
}
