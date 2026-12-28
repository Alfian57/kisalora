"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Icon } from "@/app/studio-icon";
import { Tooltip } from "@/app/studio-tooltip";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import {
  CAMERA_ANGLE_CATALOG,
  CAMERA_ANGLE_MAP,
  cameraAngleModes,
  type CameraAngleMode,
  type CameraAnglePreset,
} from "@/modules/story/camera-angles";
import { screenDirections, shotStatuses } from "@/modules/story/production";
import { sceneStateFields } from "@/modules/story/schemas";
import type messages from "@/messages/en.json";
import { ReferenceGalleryPicker, toGalleryOptions } from "../../ai/reference-gallery-picker";
import { EditForm, Field, Rows, read, values, type Option } from "../../creative-ui";
import { CardField, ScrollToSaveFab } from "../../studio-cards";
import { Numbering, storyFields } from "../story-fields";
import type { Board, Scene, Shot, ShotOptions } from "./shot-form";
import { RemoveItem } from "./story-actions";
import prodCss from "../../production.module.css";
import cardCss from "../../studio-cards.module.css";

type EditorCopy = typeof messages.storyEditor;
const directions = ["framing", "movement", "lens", "lighting", "sound"] as const;

export function InlineStoryCard({
  story,
  editable,
  copy,
  deleteDest,
  onChanged,
}: {
  story: Omit<Board, "scenes">;
  editable: boolean;
  copy: EditorCopy;
  deleteDest: string;
  onChanged: () => void;
}) {
  const t = useTranslations("production");
  const editor = useTranslations("storyEditor");
  const [editing, setEditing] = useState(false);

  return (
    <section className={cardCss.card}>
      <div className={cardCss.cardHead}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="book" size={14} />
            {editor("storyDetails")}
          </span>
        </div>
        {editable && (
          <Tooltip content={editing ? t("close") : t("edit")} side="top">
            <button
              type="button"
              className={cardCss.iconEditBtn}
              data-active={editing || undefined}
              aria-label={editing ? t("close") : t("edit")}
              onClick={() => setEditing((v) => !v)}
            >
              <Icon name={editing ? "close" : "edit"} size={14} />
            </button>
          </Tooltip>
        )}
      </div>

      {editing && editable ? (
        <div className={cardCss.panelStack}>
          <EditForm
            key={`story-${story.revision}`}
            path={`/api/v1/stories/${story.id}`}
            method="PATCH"
            body={(data) => ({
              ...storyFields(data),
              revision: story.revision,
              narrative: story.narrative,
              language: read(data, "language"),
              style: read(data, "style"),
            })}
            secondaryAction={(
              <button type="button" className={prodCss.btn} onClick={() => setEditing(false)}>
                {copy.cancel}
              </button>
            )}
            done={() => {
              setEditing(false);
              onChanged();
            }}
          >
            <CardField name="title" title={editor("title")} max={120} required value={story.title} />
            <div className={cardCss.traitBox}>
              <Numbering season={story.season ?? 1} episode={story.episode ?? 1} isSeries={Boolean(story.season)} />
            </div>
            <CardField name="synopsis" title={editor("synopsis")} max={2000} multiline rows={3} value={story.synopsis} />
            <div className={cardCss.traitGrid}>
              <CardField name="style" title={editor("style")} max={160} value={story.style} />
              <CardField name="language" title={editor("language")} max={35} required value={story.language} />
            </div>
          </EditForm>
          <div style={{ display: "flex", justifyContent: "flex-start" }}>
            <RemoveItem
              name={story.title}
              path={`/api/v1/stories/${story.id}`}
              revision={story.revision}
              copy={copy}
              destination={deleteDest}
            />
          </div>
        </div>
      ) : (
        <div className={cardCss.panelStack}>
          <div className={cardCss.metaGrid}>
            <div className={cardCss.traitBox}>
              <small>{editor("title")}</small>
              <p>{story.title}</p>
            </div>
            {story.season && story.episode && (
              <div className={cardCss.traitBox}>
                <small>{t("episode")}</small>
                <p>S{story.season} · E{story.episode}</p>
              </div>
            )}
            {story.style && (
              <div className={cardCss.traitBox}>
                <small>{editor("style")}</small>
                <p>{story.style}</p>
              </div>
            )}
            <div className={cardCss.traitBox}>
              <small>{editor("language")}</small>
              <p>{story.language}</p>
            </div>
          </div>
          {story.synopsis && (
            <div className={cardCss.proseSurface}>
              <small>{editor("synopsis")}</small>
              <p className={cardCss.prose}>{story.synopsis}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function InlineSceneCard({
  scene,
  locations,
  editable,
  copy,
  onChanged,
}: {
  scene: Scene;
  locations: Option[];
  editable: boolean;
  copy: EditorCopy;
  onChanged: () => void;
}) {
  const router = useRouter();
  const locale = useLocale();
  const isId = locale === "id";
  const t = useTranslations("production");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [angleMode, setAngleMode] = useState<CameraAngleMode>(scene.cameraAngleMode ?? "auto");

  const locationLabel = locations.find((item) => item.value === scene.locationVersionId)?.label;
  const filledBefore = sceneStateFields.filter((f) => Boolean(scene.before?.[f]));
  const filledAfter = sceneStateFields.filter((f) => Boolean(scene.after?.[f]));
  const angleMeta = scene.cameraAngle ? CAMERA_ANGLE_MAP.get(scene.cameraAngle as CameraAnglePreset) : undefined;

  async function saveScene(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const readPhase = (phase: "before" | "after") =>
      Object.fromEntries(sceneStateFields.map((field) => [field, String(data.get(`${phase}-${field}`) ?? "")]));
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/scenes/${scene.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: scene.revision,
          title: read(data, "title"),
          summary: read(data, "summary"),
          locationVersionId: data.get("location") || null,
          cameraAngleMode: angleMode,
          cameraAngle: angleMode === "manual" ? (data.get("cameraAngle") || "medium_shot") : null,
          before: readPhase("before"),
          after: readPhase("after"),
          transition: read(data, "transition"),
        }),
      });
      if (!response.ok) {
        notifyError(response.status === 409 ? copy.conflict : copy.failed);
        return;
      }
      notifySuccess(copy.saved);
      setEditing(false);
      onChanged();
      router.refresh();
    } catch {
      notifyError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="scene-editor" className={cardCss.card}>
      <div className={cardCss.cardHead}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="layers" size={14} />
            {copy.sceneDetails}
          </span>
        </div>
        {editable && (
          <Tooltip content={editing ? t("close") : t("edit")} side="top">
            <button
              type="button"
              data-inline-edit-toggle="true"
              className={cardCss.iconEditBtn}
              data-active={editing || undefined}
              aria-label={editing ? t("close") : t("edit")}
              onClick={() => setEditing((v) => !v)}
            >
              <Icon name={editing ? "close" : "edit"} size={14} />
            </button>
          </Tooltip>
        )}
      </div>

      {editing && editable ? (
        <form key={`scene-${scene.id}-${scene.revision}`} className={cardCss.panelStack} onSubmit={saveScene}>
          <div className={cardCss.traitGrid}>
            <CardField name="title" title={copy.title} value={scene.title} max={120} required disabled={busy} />
            <CardField name="location" title={copy.location} value={scene.locationVersionId} options={locations} disabled={busy} />
            <CardField
              name="cameraAngleMode"
              title={t("cameraAngleMode")}
              value={angleMode}
              controlled
              onChange={(val) => setAngleMode((val as CameraAngleMode) || "auto")}
              options={cameraAngleModes.map((mode) => ({ value: mode, label: t(`cameraModes.${mode}`) }))}
              disabled={busy}
            />
            {angleMode === "manual" && (
              <CardField
                name="cameraAngle"
                title={t("cameraAnglePreset")}
                value={scene.cameraAngle ?? "establishing"}
                options={CAMERA_ANGLE_CATALOG.map((item) => ({
                  value: item.code,
                  label: isId ? item.labelId : item.labelEn,
                }))}
                disabled={busy}
              />
            )}
          </div>
          <CardField name="summary" title={copy.synopsis} value={scene.summary} max={1000} multiline rows={2} disabled={busy} />
          <CardField name="transition" title={copy.transition} value={scene.transition} max={500} disabled={busy} />
          <div className={cardCss.traitGrid}>
            {(["before", "after"] as const).map((phase) => (
              <div key={phase} className={cardCss.traitBox} style={{ gap: 8 }}>
                <small>{copy[phase]}</small>
                {sceneStateFields.map((field) => (
                  <CardField
                    key={field}
                    name={`${phase}-${field}`}
                    title={copy[field]}
                    value={scene[phase]?.[field]}
                    max={240}
                    disabled={busy}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className={cardCss.cardHead}>
            <RemoveItem name={scene.title} path={`/api/v1/scenes/${scene.id}`} revision={scene.revision} copy={copy} />
            <div className={cardCss.footerActions} style={{ paddingTop: 0 }}>
              <button type="button" className={prodCss.btn} onClick={() => setEditing(false)} disabled={busy}>
                {copy.cancel}
              </button>
              <button type="submit" className={prodCss.primary} disabled={busy}>
                <Icon name="save" size={14} />
                {copy.save}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className={cardCss.panelStack}>
          <div>
            <h2 className={prodCss.title} style={{ margin: 0 }}>{scene.title}</h2>
            {scene.summary && <p className={prodCss.muted} style={{ marginTop: 4 }}>{scene.summary}</p>}
          </div>
          {(locationLabel || scene.transition || filledBefore.length > 0 || filledAfter.length > 0) && (
            <div className={cardCss.traitGrid}>
              <div className={cardCss.traitBox}>
                <small>{t("cameraAngleMode")}</small>
                <p>
                  {t(`cameraModes.${scene.cameraAngleMode ?? "auto"}`)}
                  {angleMeta ? ` · ${isId ? angleMeta.labelId : angleMeta.labelEn}` : ""}
                </p>
              </div>
              {locationLabel && (
                <div className={cardCss.traitBox}>
                  <small>{copy.location}</small>
                  <p>{locationLabel}</p>
                </div>
              )}
              {scene.transition && (
                <div className={cardCss.traitBox}>
                  <small>{copy.transition}</small>
                  <p>{scene.transition}</p>
                </div>
              )}
              {filledBefore.length > 0 && (
                <div className={cardCss.traitBox}>
                  <small>{copy.before}</small>
                  <p>{filledBefore.map((f) => `${copy[f]}: ${scene.before[f]}`).join(" · ")}</p>
                </div>
              )}
              {filledAfter.length > 0 && (
                <div className={cardCss.traitBox}>
                  <small>{copy.after}</small>
                  <p>{filledAfter.map((f) => `${copy[f]}: ${scene.after[f]}`).join(" · ")}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function InlineShotCard({
  shot,
  options,
  castNames,
  path,
  editable,
  copy,
  onChanged,
}: {
  sceneId?: string;
  shot: Shot;
  options: ShotOptions;
  castNames: Array<{ id: string; versionId: string; name: string }>;
  path: string;
  editable: boolean;
  copy: EditorCopy;
  onChanged: () => void;
}) {
  const t = useTranslations("production");
  const c = useTranslations("creative");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const p = shot.production ?? {};
  const filledDirections = directions.filter((key) => Boolean(p[key]));
  const shotSyncKey = `${shot.id}:${shot.revision}:${editing ? "1" : "0"}:${p.pictureId ?? ""}`;
  const [prevShotSyncKey, setPrevShotSyncKey] = useState(shotSyncKey);
  const [pictureIds, setPictureIds] = useState<string[]>(p.pictureId ? [p.pictureId] : []);
  if (shotSyncKey !== prevShotSyncKey) {
    setPrevShotSyncKey(shotSyncKey);
    setPictureIds(p.pictureId ? [p.pictureId] : []);
  }

  function buildBody(data: FormData) {
    return {
      revision: shot.revision,
      title: read(data, "title"),
      action: read(data, "action"),
      camera: read(data, "camera"),
      characterVersionId: data.get("lead") || null,
      durationMs: Math.round(Number(data.get("duration")) * 1000),
      production: {
        status: data.get("status"), screenDirection: data.get("screenDirection") || "neutral",
        pictureId: pictureIds[0] ?? null,
        videoId: data.get("clip") || null,
        ...Object.fromEntries(directions.map((key) => [key, read(data, key)])),
        notes: read(data, "notes"),
        castVersionIds: data.getAll("castId"),
        props: values(data, "prop", ["versionId", "ownerId", "condition"]),
        takeIds: data.getAll("takeId"),
      },
    };
  }

  return (
    <section id="shot-inspector" className={cardCss.card}>
      <div className={cardCss.cardHead}>
        <div className={cardCss.cardTitle}>
          <span className={cardCss.cardTitleLabel}>
            <Icon name="film" size={14} />
            {copy.shotDetails}
          </span>
        </div>
        {editable && (
          <Tooltip content={editing ? t("close") : t("edit")} side="top">
            <button
              type="button"
              data-inline-edit-toggle="true"
              className={cardCss.iconEditBtn}
              data-active={editing || undefined}
              aria-label={editing ? t("close") : t("edit")}
              onClick={() => setEditing((v) => !v)}
            >
              <Icon name={editing ? "close" : "edit"} size={14} />
            </button>
          </Tooltip>
        )}
      </div>

      {editing && editable ? (
        <div className={cardCss.panelStack}>
          <EditForm
            key={`shot-${shot.id}-${shot.revision}`}
            path={`/api/v1/shots/${shot.id}`}
            method="PATCH"
            body={buildBody}
            footerRef={footerRef}
            onBusyChange={setSaving}
            secondaryAction={(
              <button type="button" className={prodCss.btn} onClick={() => setEditing(false)}>
                {copy.cancel}
              </button>
            )}
            done={() => {
              setEditing(false);
              onChanged();
            }}
          >
            <div className={cardCss.metaGrid}>
              <CardField name="title" title={c("shotTitle")} value={shot.title} max={120} required />
              <CardField name="duration" title={c("duration")} value={shot.durationMs / 1000} number={0.1} max={60} step={0.1} required />
              <CardField
                name="status"
                title={t("status")}
                value={p.status ?? "draft"}
                required
                options={shotStatuses.map((value) => ({ value, label: t(value) }))}
              />
              <CardField name="camera" title={c("camera")} value={shot.camera} max={160} />
              <CardField name="screenDirection" title={t("screenDirection")} value={p.screenDirection ?? shot.continuityMeta.screenDirection ?? "neutral"} options={screenDirections.map((value) => ({ value, label: t(`screenDirections.${value}`) }))} />
            </div>

            <CardField name="action" title={c("action")} value={shot.action} max={2000} multiline rows={3} required />

            <div className={cardCss.traitGrid}>
              {directions.map((key) => (
                <CardField key={key} name={key} title={t(key)} value={p[key]} multiline />
              ))}
              <CardField name="notes" title={t("promptNotes")} value={p.notes} max={1000} multiline />
            </div>

            <div className={cardCss.traitGrid}>
              <CardField name="lead" title={t("lead")} value={shot.characterVersionId} options={options.cast} />
              <CardField name="clip" title={t("clip")} value={p.videoId} options={options.clips} />
            </div>

            {options.cast.length > 0 && (
              <Rows name="cast" items={p.castVersionIds ?? []} add={t("addCast")} max={16}>
                {(item) => <Field title={t("support")} name="castId" options={options.cast} value={item} required />}
              </Rows>
            )}
            {options.props.length > 0 && (
              <Rows name="prop" items={p.props ?? []} add={t("addProp")} max={16}>
                {(item, k) => (
                  <>
                    <Field title={t("prop")} name={`${k}versionId`} options={options.props} value={item?.versionId} required />
                    <Field title={t("owner")} name={`${k}ownerId`} options={options.people} value={item?.ownerId} />
                    <Field title={t("condition")} name={`${k}condition`} value={item?.condition} />
                  </>
                )}
              </Rows>
            )}
            {(options.images.length > 0 || options.clips.length > 0) && (
              <Rows name="take" items={p.takeIds ?? []} add={t("addTake")} max={16}>
                {(item) => <Field title={t("alternate")} name="takeId" options={[...options.images, ...options.clips]} value={item} required />}
              </Rows>
            )}

            <ReferenceGalleryPicker
              name="picture"
              label={t("picture")}
              images={toGalleryOptions(options.images)}
              selectedIds={pictureIds}
              onChange={setPictureIds}
              max={1}
              disabled={saving}
            />

            <ScrollToSaveFab footerRef={footerRef} busy={saving} />
          </EditForm>

          <div style={{ display: "flex", justifyContent: "flex-start" }}>
            <RemoveItem name={shot.title} path={`/api/v1/shots/${shot.id}`} revision={shot.revision} copy={copy} />
          </div>
        </div>
      ) : (
        <div className={cardCss.panelStack}>
          <div className={prodCss.row}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{shot.title}</h3>
            <span className={prodCss.mono}>{shot.durationMs / 1000} s</span>
            <span className={`${prodCss.end} ${prodCss.good}`}>{t(p.status ?? "draft")}</span>
          </div>

          <div className={cardCss.proseSurface}>
            <small>{c("action")}</small>
            <p className={cardCss.prose}>{shot.action}</p>
          </div>

          {(shot.camera || filledDirections.length > 0 || p.notes) && (
            <div className={cardCss.traitGrid}>
              {shot.camera && (
                <div className={cardCss.traitBox}>
                  <small>{c("camera")}</small>
                  <p>{shot.camera}</p>
                </div>
              )}
              {filledDirections.map((key) => (
                <div key={key} className={cardCss.traitBox}>
                  <small>{t(key)}</small>
                  <p>{p[key]}</p>
                </div>
              ))}
              {p.notes && (
                <div className={cardCss.traitBox}>
                  <small>{t("promptNotes")}</small>
                  <p>{p.notes}</p>
                </div>
              )}
            </div>
          )}

          {castNames.length > 0 && (
            <div className={prodCss.row}>
              {castNames.map((person) => (
                <Link key={person.versionId} className={prodCss.btn} href={`${path}/characters?character=${person.id}`}>
                  <Icon name="user" size={14} />
                  {person.name}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
