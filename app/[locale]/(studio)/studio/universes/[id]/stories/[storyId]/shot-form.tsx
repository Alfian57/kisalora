"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import dialogStyles from "@/app/dialog.module.css";
import { FieldCaption } from "@/app/form-fields";
import {
  CAMERA_ANGLE_CATALOG,
  cameraAngleModes,
  cameraLensPresets,
  cameraMovementPresets,
  type CameraAngleMode,
} from "@/modules/story/camera-angles";
import type { readStoryboard } from "@/modules/story/service";
import { screenDirections, shotStatuses } from "@/modules/story/production";
import { ReferenceGalleryPicker, toGalleryOptions } from "../../ai/reference-gallery-picker";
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

export function AddScene({ storyId, locations, href, onCancel }: { storyId: string; locations: Option[]; href: string; onCancel?: () => void }) {
  const router = useRouter();
  const locale = useLocale();
  const isId = locale === "id";
  const c = useTranslations("creative");
  const d = useTranslations("dialogs");
  const t = useTranslations("production");
  const [angleMode, setAngleMode] = useState<CameraAngleMode>("auto");

  return <EditForm path={`/api/v1/stories/${storyId}/scenes`} body={(data) => ({
    title: data.get("title"),
    summary: data.get("summary"),
    locationVersionId: data.get("location") || null,
    cameraAngleMode: angleMode,
    cameraAngle: angleMode === "manual" ? (data.get("cameraAngle") || "medium_shot") : null,
  })} label={c("createScene")} done={({ id }) => { onCancel?.(); router.replace(href+"?scene="+id); }}
    secondaryAction={onCancel ? <button type="button" className={css.btn} onClick={onCancel}>{d("cancel")}</button> : undefined}>
    <div className={dialogStyles.cols2} style={{ marginTop: 8 }}>
      <Field title={c("sceneTitle")} name="title" required max={120} />
      <Field title={c("location")} name="location" options={locations} />
    </div>
    <div className={dialogStyles.cols2}>
      <label>
        <FieldCaption>{t("cameraAngleMode")}</FieldCaption>
        <select value={angleMode} onChange={(e) => setAngleMode(e.target.value as CameraAngleMode)}>
          {cameraAngleModes.map((mode) => (
            <option key={mode} value={mode}>{t(`cameraModes.${mode}`)}</option>
          ))}
        </select>
      </label>
      {angleMode === "manual" && (
        <label>
          <FieldCaption>{t("cameraAnglePreset")}</FieldCaption>
          <select name="cameraAngle" defaultValue="establishing">
            {CAMERA_ANGLE_CATALOG.map((item) => (
              <option key={item.code} value={item.code}>{isId ? item.labelId : item.labelEn}</option>
            ))}
          </select>
        </label>
      )}
    </div>
    <Field title={c("description")} name="summary" multiline max={1000} />
  </EditForm>;
}

const directions = ["framing", "movement", "lens", "lighting", "sound"] as const;

export function ShotForm({ sceneId, shot, options, href, onCancel }: { sceneId: string; shot?: Shot; options: ShotOptions; href: string; onCancel?: () => void }) {
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const d = useTranslations("dialogs");
  const router = useRouter();
  const p = shot?.production;
  const { people, cast, props, images, clips } = options;
  const shotKey = `${shot?.id ?? ""}:${shot?.revision ?? 0}:${p?.pictureId ?? ""}`;
  const [prevShotKey, setPrevShotKey] = useState(shotKey);
  const [pictureIds, setPictureIds] = useState<string[]>(p?.pictureId ? [p.pictureId] : []);
  const [angleMode, setAngleMode] = useState<CameraAngleMode>(p?.cameraAngleMode ?? "auto");
  if (shotKey !== prevShotKey) {
    setPrevShotKey(shotKey);
    setPictureIds(p?.pictureId ? [p.pictureId] : []);
    setAngleMode(p?.cameraAngleMode ?? "auto");
  }
  function fields(data: FormData) {
    const manualAngle = angleMode === "manual" ? (read(data, "cameraAngle") || "medium_shot") : undefined;
    const movementPreset = read(data, "cameraMovement") || "auto";
    const lensPreset = read(data, "cameraLens") || "auto";
    return {
      ...(shot ? { revision: shot.revision } : {}),
      title: data.get("title"),
      action: data.get("action"),
      visualPrompt: read(data, "visualPrompt"),
      camera: data.get("camera"),
      characterVersionId: data.get("lead") || null,
      durationMs: Math.round(Number(data.get("duration")) * 1000),
      production: {
        status: data.get("status"),
        screenDirection: data.get("screenDirection") || "neutral",
        cameraAngleMode: angleMode,
        ...(manualAngle ? { cameraAngle: manualAngle } : {}),
        cameraMovement: movementPreset,
        cameraLens: lensPreset,
        pictureId: pictureIds[0] ?? null,
        videoId: data.get("clip") || null,
        ...Object.fromEntries(directions.map((key) => [key, read(data, key)])),
        notes: data.get("notes"),
        castVersionIds: data.getAll("castId"),
        props: values(data, "prop", ["versionId", "ownerId", "condition"]),
        takeIds: data.getAll("takeId"),
      },
    };
  }
  return <EditForm path={shot ? `/api/v1/shots/${shot.id}` : `/api/v1/scenes/${sceneId}/shots`}
    body={fields} method={shot ? "PATCH" : "POST"} label={shot ? undefined : c("createShot")}
    done={({ id }) => { onCancel?.(); if (!shot) router.replace(href+"?scene="+sceneId+"&shot="+id); }}
    secondaryAction={onCancel ? <button type="button" className={css.btn} onClick={onCancel}>{d("cancel")}</button> : undefined}>
    <div className={dialogStyles.cols3} style={{ marginTop: 8 }}>
      <Field title={c("shotTitle")} name="title" value={shot?.title} max={120} required />
      <label><FieldCaption required>{c("duration")}</FieldCaption>
        <input type="number" name="duration" step={0.001} min={0.1} max={60} required defaultValue={(shot?.durationMs ?? 5000)/1000} placeholder="5" />
      </label>
      <Field title={t("status")} name="status" value={p?.status ?? "draft"} required
        options={shotStatuses.map((value) => ({ value, label: t(value) }))} />
    </div>
    <div className={dialogStyles.cols3}>
      <label>
        <FieldCaption>{t("cameraAngleMode")}</FieldCaption>
        <select value={angleMode} onChange={(e) => setAngleMode(e.target.value as CameraAngleMode)}>
          {cameraAngleModes.map((mode) => (
            <option key={mode} value={mode}>{t(`cameraModes.${mode}`)}</option>
          ))}
        </select>
      </label>
      {angleMode === "manual" ? (
        <label>
          <FieldCaption>{t("cameraAnglePreset")}</FieldCaption>
          <select name="cameraAngle" defaultValue={p?.cameraAngle ?? "medium_shot"}>
            {CAMERA_ANGLE_CATALOG.map((item) => (
              <option key={item.code} value={item.code}>{isId ? item.labelId : item.labelEn}</option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          <FieldCaption>{t("cameraMovementPreset")}</FieldCaption>
          <select name="cameraMovement" defaultValue={p?.cameraMovement ?? "auto"}>
            {cameraMovementPresets.map((m) => (
              <option key={m} value={m}>{m.replaceAll("_", " ")}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        <FieldCaption>{t("cameraLensPreset")}</FieldCaption>
        <select name="cameraLens" defaultValue={p?.cameraLens ?? "auto"}>
          {cameraLensPresets.map((l) => (
            <option key={l} value={l}>{l.replaceAll("_", " ")}</option>
          ))}
        </select>
      </label>
    </div>
    <div className={dialogStyles.cols3}>
      <div className={dialogStyles.span2}>
        <Field title={c("action")} name="action" value={shot?.action} max={2000} multiline required />
        <Field title={t("visualPrompt")} name="visualPrompt" value={shot?.visualPrompt} max={2000} multiline />
      </div>
      <div className={css.tight}>
        <Field title={c("camera")} name="camera" value={shot?.camera} max={160} />
        <Field title={t("screenDirection")} name="screenDirection" value={p?.screenDirection ?? shot?.continuityMeta.screenDirection ?? "neutral"} options={screenDirections.map((value) => ({ value, label: t(`screenDirections.${value}`) }))} />
        <Field title={t("lead")} name="lead" value={shot?.characterVersionId} options={cast} />
      </div>
    </div>
    <details><summary>{t("production")}</summary>
      <div className={dialogStyles.cols3} style={{ marginTop: 8 }}>
        {directions.map((key) => <Field title={t(key)} key={key} name={key} value={p?.[key]} />)}
        <div className={dialogStyles.spanAll}>
          <Field title={t("promptNotes")} name="notes" value={p?.notes} max={1000} multiline />
        </div>
      </div>
    </details>
    {(cast.length > 0 || props.length > 0) && (
      <div className={dialogStyles.cols2}>
        {cast.length > 0 && <Rows name="cast" items={p?.castVersionIds ?? []} add={t("addCast")} max={16}>{(item) =>
          <Field title={t("support")} name="castId" options={cast} value={item} required />}</Rows>}
        {props.length > 0 && <Rows name="prop" items={p?.props ?? []} add={t("addProp")} max={16}>{(item, k) => (
          <div className={dialogStyles.cols3}>
            <Field title={t("prop")} name={k+"versionId"} options={props} value={item?.versionId} required />
            <Field title={t("owner")} name={k+"ownerId"} options={people} value={item?.ownerId} />
            <Field title={t("condition")} name={k+"condition"} value={item?.condition} />
          </div>
        )}</Rows>}
      </div>
    )}
    <h3 className={css.separate}>{t("takes")}</h3>
    <Field title={t("clip")} name="clip" options={clips} value={p?.videoId} />
    {(images.length > 0 || clips.length > 0) && <Rows name="take" items={p?.takeIds ?? []} add={t("addTake")} max={16}>{(item) =>
      <Field title={t("alternate")} name="takeId" options={[...images, ...clips]} value={item} required />}</Rows>}
    <ReferenceGalleryPicker
      name="picture"
      label={t("picture")}
      images={toGalleryOptions(images)}
      selectedIds={pictureIds}
      onChange={setPictureIds}
      max={1}
    />
  </EditForm>;
}
