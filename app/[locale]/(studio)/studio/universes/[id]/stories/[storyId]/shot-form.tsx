"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FieldCaption } from "@/app/form-fields";
import type { readStoryboard } from "@/modules/story/service";
import { shotStatuses } from "@/modules/story/production";
import { EditForm, Field, Rows, read, values, type Option } from "../../creative-ui";
import { Numbering, storyFields } from "../story-fields";
import css from "../../production.module.css";

export type Board = Awaited<ReturnType<typeof readStoryboard>>;
export type Scene = Board["scenes"][number];
export type Shot = Scene["shots"][number];
export type ShotOptions = {
  people: Option[]; cast: Option[]; props: Option[]; images: Option[]; clips: Option[];
};

export function StoryForm({ story }: { story: Omit<Board, "scenes"> }) {
  const editor = useTranslations("storyEditor");
  return <EditForm path={`/api/v1/stories/${story.id}`} method="PATCH" body={(data) => ({
    ...storyFields(data), revision: story.revision, narrative: story.narrative, language: data.get("language"), style: data.get("style"),
  })}>
    <Field title={editor("title")} name="title" max={120} required value={story.title} />
    <Numbering season={story.season ?? 1} episode={story.episode ?? 1} isSeries={!!story.season} />
    <Field title={editor("synopsis")} name="synopsis" max={2000} multiline value={story.synopsis} />
    <Field title={editor("style")} name="style" max={160} value={story.style} />
    <Field title={editor("language")} name="language" max={35} required value={story.language} />
  </EditForm>;
}

export function AddScene({ storyId, locations, href }: { storyId: string; locations: Option[]; href: string }) {
  const router = useRouter();
  const c = useTranslations("creative");
  return <EditForm path={`/api/v1/stories/${storyId}/scenes`} body={(data) => ({
    title: data.get("title"), summary: data.get("summary"), locationVersionId: data.get("location") || null,
  })} label={c("createScene")} done={({ id }) => router.replace(href+"?scene="+id)}>
    <Field title={c("sceneTitle")} name="title" required max={120} />
    <Field title={c("description")} name="summary" multiline max={1000} />
    <Field title={c("location")} name="location" options={locations} />
  </EditForm>;
}

const directions = ["framing", "movement", "lens", "lighting", "sound"] as const;

export function ShotForm({ sceneId, shot, options, href }: { sceneId: string; shot?: Shot; options: ShotOptions; href: string }) {
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const router = useRouter();
  const p = shot?.production;
  const { people, cast, props, images, clips } = options;
  function fields(data: FormData) {
    return {
      ...(shot ? { revision: shot.revision } : {}), title: data.get("title"), action: data.get("action"), camera: data.get("camera"),
      characterVersionId: data.get("lead") || null, durationMs: Math.round(Number(data.get("duration")) * 1000),
      production: {
        status: data.get("status"), pictureId: data.get("picture") || null, videoId: data.get("clip") || null,
        ...Object.fromEntries(directions.map((key) => [key, read(data, key)])), notes: data.get("notes"),
        castVersionIds: data.getAll("castId"), props: values(data, "prop", ["versionId", "ownerId", "condition"]),
        takeIds: data.getAll("takeId"),
      },
    };
  }
  return <EditForm path={shot ? `/api/v1/shots/${shot.id}` : `/api/v1/scenes/${sceneId}/shots`}
    body={fields} method={shot ? "PATCH" : "POST"} label={shot ? undefined : c("createShot")}
    done={({ id }) => { if (!shot) router.replace(href+"?scene="+sceneId+"&shot="+id); }}>
    <Field title={c("shotTitle")} name="title" value={shot?.title} max={120} required />
    <Field title={c("action")} name="action" value={shot?.action} max={2000} multiline required />
    <div className={css.pair}>
      <label><FieldCaption required>{c("duration")}</FieldCaption>
        <input type="number" name="duration" step={0.001} min={0.1} max={60} required defaultValue={(shot?.durationMs ?? 5000)/1000} placeholder="5" />
      </label>
      <Field title={t("status")} name="status" value={p?.status ?? "draft"} required
        options={shotStatuses.map((value) => ({ value, label: t(value) }))} />
    </div>
    <Field title={c("camera")} name="camera" value={shot?.camera} max={160} />
    <details><summary>{t("production")}</summary>
      <div className={css.tight}>{directions.map((key) => <Field title={t(key)} key={key} name={key} value={p?.[key]} />)}
        <Field title={t("promptNotes")} name="notes" value={p?.notes} max={1000} multiline /></div>
    </details>
    <div className={css.tight}>
      <Field title={t("lead")} name="lead" value={shot?.characterVersionId} options={cast} />
      {cast.length > 0 && <Rows name="cast" items={p?.castVersionIds ?? []} add={t("addCast")} max={16}>{(item) =>
        <Field title={t("support")} name="castId" options={cast} value={item} required />}</Rows>}
      {props.length > 0 && <Rows name="prop" items={p?.props ?? []} add={t("addProp")} max={16}>{(item, k) => <>
        <Field title={t("prop")} name={k+"versionId"} options={props} value={item?.versionId} required />
        <Field title={t("owner")} name={k+"ownerId"} options={people} value={item?.ownerId} />
        <Field title={t("condition")} name={k+"condition"} value={item?.condition} />
      </>}</Rows>}
    </div>
    <h3 className={css.separate}>{t("takes")}</h3>
    <Field title={t("picture")} name="picture" options={images} value={p?.pictureId} />
    <Field title={t("clip")} name="clip" options={clips} value={p?.videoId} />
    {(images.length > 0 || clips.length > 0) && <Rows name="take" items={p?.takeIds ?? []} add={t("addTake")} max={16}>{(item) =>
      <Field title={t("alternate")} name="takeId" options={[...images, ...clips]} value={item} required />}</Rows>}
  </EditForm>;
}
