import { useTranslations } from "next-intl";
import { detailFields } from "@/modules/world/contracts";
import type { listWorldRecords } from "@/modules/world/service";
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
};

export function WorldForm({ id, kind, place, entry, version, images, people, places, regions, other, stories, done }: Props) {
  const c = useTranslations("creative");
  const w = useTranslations("world");
  const t = useTranslations("production");
  const d = version?.details;
  const location = kind === "location";
  const fields = detailFields.filter((field) => kind === "style" || field === "constraints" || field === "chronology");
  const path = place ? `/api/v1/location-versions/${place.versionId}`
    : entry ? `/api/v1/world-records/${entry.id}`
      : `/api/v1/universes/${id}/${location ? "locations" : "world-records"}`;
  function payload(data: FormData) {
    const description = data.get("description");
    if (location) return {
      ...(place ? { revision: place.revision } : { name: data.get("name") }),
      description, imageId: data.get("imageId") || null,
      details: {
        ...Object.fromEntries(locationFields.map((key) => [key, read(data, key)])),
        regionId: data.get("regionId") || null, parentLocationId: data.get("parentLocationId") || null, space: data.get("space") || undefined,
      },
    };
    return {
      ...(version ? { action: "edit", versionId: version.id, revision: version.revision } : { kind }),
      title: data.get("name"), description, referenceId: data.get("imageId") || null,
      ...Object.fromEntries(fields.map((key) => [key, read(data, key)])),
      ownerId: data.get("ownerId") || null, locationId: data.get("locationId") || null,
      storyId: data.get("storyId") || null, relatedRecordId: data.get("relatedRecordId") || null,
      condition: read(data, "condition"), history: values(data, "history", ["storyId", "ownerId", "locationId", "condition"]),
    };
  }
  return <EditForm path={path} method={place ? "PATCH" : "POST"} body={payload} done={(row) => done(row.versionId ?? row.id ?? "")}
    label={place || entry ? undefined : location ? c("createLocation") : w("create")}>
    {!place && <Field title={c("name")} name="name" max={120} value={version?.title} required />}
    <Field title={c("description")} name="description" value={place?.description ?? version?.description} max={2000} multiline required={location} />
    <Field title={c("image")} name="imageId" options={images} value={place?.imageId ?? version?.referenceId} />
    {location ? <>
      <Field title={t("space")} name="space" value={place?.details.space}
        options={(["interior", "exterior", "both"] as const).map((value) => ({ value, label: t(value) }))} />
      <Field title={t("linkedRegion")} name="regionId" value={place?.details.regionId} options={regions} />
      <Field title={t("parentLocation")} name="parentLocationId" value={place?.details.parentLocationId} options={places} />
      <div className={css.pair}>{locationFields.map((key) =>
        <Field title={t(key)} name={key} key={key} value={place?.details[key]} />)}</div>
    </> : <>
      {fields.map((key) => <Field title={w(key)} name={key} key={key} max={300} value={d?.[key]} />)}
      <h3>{t("links")}</h3>
      <Field title={t("related")} name="relatedRecordId" options={other} value={d?.relatedRecordId} />
      <Field title={t("location")} name="locationId" options={places} value={d?.locationId} />
      <Field title={kind === "prop" ? t("owner") : t("character")} name="ownerId" options={people} value={d?.ownerId} />
      <Field title={t("story")} name="storyId" options={stories} value={d?.storyId} />
      {kind === "prop" && <>
        <Field title={t("condition")} name="condition" value={d?.condition} max={300} />
        <h3>{t("propHistory")}</h3>
        {stories.length ? <Rows name="history" items={d?.history ?? []} add={t("addEvent")} max={100}>{(item, k) => <>
          <Field title={t("story")} name={k+"storyId"} options={stories} value={item?.storyId} required />
          <Field title={t("owner")} name={k+"ownerId"} options={people} value={item?.ownerId} />
          <Field title={t("location")} name={k+"locationId"} options={places} value={item?.locationId} />
          <Field title={t("condition")} name={k+"condition"} value={item?.condition} max={300} />
        </>}</Rows> : <p className={css.muted}>{t("noStory")}</p>}
      </>}
    </>}
  </EditForm>;
}
