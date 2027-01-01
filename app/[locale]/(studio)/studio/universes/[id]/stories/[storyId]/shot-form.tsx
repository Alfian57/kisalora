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
  type CameraAnglePreset,
} from "@/modules/story/camera-angles";
import type { readStoryboard } from "@/modules/story/service";
import { screenDirections, shotStatuses, type MultiAngleSegment } from "@/modules/story/production";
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
  const [multiAngleSegments, setMultiAngleSegments] = useState<MultiAngleSegment[]>(p?.multiAnglePlan ?? []);
  if (shotKey !== prevShotKey) {
    setPrevShotKey(shotKey);
    setPictureIds(p?.pictureId ? [p.pictureId] : []);
    setAngleMode(p?.cameraAngleMode ?? "auto");
    setMultiAngleSegments(p?.multiAnglePlan ?? []);
  }
  function addMultiAngleSegment() {
    if (multiAngleSegments.length >= 6) return;
    const prevEnd = multiAngleSegments.at(-1)?.endSec ?? 0;
    const nextEnd = Math.min(60, Number((prevEnd + 3).toFixed(1)));
    setMultiAngleSegments([
      ...multiAngleSegments,
      {
        index: multiAngleSegments.length,
        startSec: prevEnd,
        endSec: nextEnd > prevEnd ? nextEnd : prevEnd + 1,
        cameraAngle: "medium_shot",
        action: "",
        startAnchorAssetId: null,
        endAnchorAssetId: null,
      },
    ]);
  }
  function updateMultiAngleSegment(idx: number, patch: Partial<MultiAngleSegment>) {
    setMultiAngleSegments((rows) => rows.map((row, i) => (i === idx ? { ...row, ...patch, index: i } : { ...row, index: i })));
  }
  function removeMultiAngleSegment(idx: number) {
    setMultiAngleSegments((rows) => rows.filter((_, i) => i !== idx).map((row, i) => ({ ...row, index: i })));
  }
  function fields(data: FormData) {
    const manualAngle = angleMode === "manual" ? (read(data, "cameraAngle") || "medium_shot") : undefined;
    const movementPreset = read(data, "cameraMovement") || "auto";
    const lensPreset = read(data, "cameraLens") || "auto";
    const blocking = read(data, "blocking");
    const characterPosture = read(data, "characterPosture") || undefined;
    const scaleAnchorNote = read(data, "scaleAnchorNote") || undefined;
    const audioMode = read(data, "audioMode") || undefined;
    const motionTempo = read(data, "motionTempo") || undefined;
    const matchKind = read(data, "matchAnchorKind") || "";
    const matchDesc = read(data, "matchAnchorDesc") || "";
    const matchAnchor = matchKind && matchDesc
      ? { kind: matchKind as "action_overlap" | "graphic_shape" | "push_through", description: matchDesc }
      : undefined;
    const beatContact = read(data, "beatContact");
    const beatDraw = read(data, "beatDraw");
    const beatRelease = read(data, "beatRelease");
    const hasMicroBeats = Boolean(beatContact || beatDraw || beatRelease);
    const flashbackCue = (read(data, "flashbackCue") || "none") as "none" | "background_strip" | "charcoal_shift" | "monochrome_memory";
    const contactShotLead = data.get("contactShotLead") === "on";
    const allowCameraLook = data.get("allowCameraLook") === "on";
    const adaptiveFps = (read(data, "adaptiveFps") || "normal") as "normal" | "on_twos";
    const videoRef = read(data, "videoReferenceId");
    const validMultiAngle = multiAngleSegments
      .filter((seg) => seg.action.trim().length > 0 && seg.endSec > seg.startSec)
      .map((seg, i) => ({
        index: i,
        startSec: seg.startSec,
        endSec: seg.endSec,
        cameraAngle: seg.cameraAngle ?? null,
        action: seg.action.trim(),
        startAnchorAssetId: seg.startAnchorAssetId || null,
        endAnchorAssetId: seg.endAnchorAssetId || null,
      }));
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
        ...(blocking ? { blocking } : {}),
        ...(characterPosture ? { characterPosture } : {}),
        ...(scaleAnchorNote ? { scaleAnchorNote } : {}),
        ...(audioMode ? { audioMode } : {}),
        ...(motionTempo ? { motionTempo } : {}),
        ...(matchAnchor ? { matchAnchor } : {}),
        ...(allowCameraLook ? { allowCameraLook: true } : {}),
        ...(p?.spatialBlocking ? { spatialBlocking: p.spatialBlocking } : {}),
        ...(p?.keyframeQaSummary ? { keyframeQaSummary: p.keyframeQaSummary } : {}),
        ...(validMultiAngle.length > 0 ? { multiAnglePlan: validMultiAngle } : {}),
        ...(hasMicroBeats ? { microBeats: { contact: beatContact, draw: beatDraw, release: beatRelease } } : {}),
        flashbackCue,
        contactShotLead,
        adaptiveFps,
        ...(videoRef ? { videoReferenceIds: [videoRef] } : {}),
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
    <details>
      <summary>{isId ? "Kontrol Sutradara: Blocking, Micro-Beats, 2s Contact Shot & FPS" : "Director Controls: Blocking, Micro-Beats, 2s Contact Shot & FPS"}</summary>
      <div className={dialogStyles.cols3} style={{ marginTop: 8 }}>
        <div className={dialogStyles.spanAll}>
          <Field
            title={isId ? "Blocking Spasial (Posisi relatif ke Spatial Anchor)" : "Spatial Blocking (Relative to Spatial Anchor)"}
            name="blocking"
            value={p?.blocking}
            max={400}
          />
        </div>
        <Field
          title={isId ? "Postur Karakter (Kunci Skala)" : "Character Posture (Scale Lock)"}
          name="characterPosture"
          value={p?.characterPosture ?? ""}
          options={[
            { value: "", label: isId ? "Otomatis" : "Auto" },
            { value: "standing", label: isId ? "Berdiri (Standing)" : "Standing" },
            { value: "kneeling", label: isId ? "Berlutut (Kneeling)" : "Kneeling" },
            { value: "sitting", label: isId ? "Duduk (Sitting)" : "Sitting" },
            { value: "crouching", label: isId ? "Jongkok (Crouching)" : "Crouching" },
            { value: "prone", label: isId ? "Berbaring (Prone)" : "Prone" },
            { value: "walking", label: isId ? "Berjalan (Walking)" : "Walking" },
            { value: "running", label: isId ? "Berlari (Running)" : "Running" },
          ]}
        />
        <Field
          title={isId ? "Jangkar Skala Tubuh" : "Scale Anchor Note"}
          name="scaleAnchorNote"
          value={p?.scaleAnchorNote}
          max={240}
        />
        <Field
          title={isId ? "Mode Audio Bawaan" : "Default Video Audio Mode"}
          name="audioMode"
          value={p?.audioMode ?? ""}
          options={[
            { value: "", label: isId ? "Bawaan (Foley Bersih)" : "Default (Clean Diegetic)" },
            { value: "silent", label: isId ? "Senyap (Silent)" : "Silent" },
            { value: "diegetic_only", label: isId ? "Diegetic Foley Only (Tanpa Musik AI)" : "Diegetic Foley Only (No AI Music)" },
            { value: "diegetic_and_dialogue", label: isId ? "Foley + Dialog (Tanpa Musik AI)" : "Foley + Dialogue (No AI Music)" },
            { value: "full_score", label: isId ? "Full Score (Izinkan Musik)" : "Full Score (Allow Music)" },
          ]}
        />
        <Field
          title={isId ? "Tempo Gerak Video (Anti Slow-Mo)" : "Video Motion Tempo (Anti Slow-Mo)"}
          name="motionTempo"
          value={p?.motionTempo ?? ""}
          options={[
            { value: "", label: isId ? "Otomatis" : "Auto" },
            { value: "realtime_snappy", label: isId ? "Real-Time Snappy 24fps (Anti Melayang)" : "Real-Time Snappy 24fps (Anti-Floaty)" },
            { value: "natural", label: isId ? "Natural Real-Time" : "Natural Real-Time" },
            { value: "dramatic_slow", label: isId ? "Dramatic Slow-Motion (Sengaja)" : "Intentional Dramatic Slow-Mo" },
          ]}
        />
        <Field
          title={isId ? "Jangkar Match-Cut / Overlap" : "Match-on-Action / Match-Cut Anchor"}
          name="matchAnchorKind"
          value={p?.matchAnchor?.kind ?? ""}
          options={[
            { value: "", label: isId ? "Tidak ada" : "None" },
            { value: "action_overlap", label: isId ? "Match-on-Action Overlap" : "Match-on-Action Overlap" },
            { value: "graphic_shape", label: isId ? "Hard Graphic Match Cut" : "Hard Graphic Match Cut" },
            { value: "push_through", label: isId ? "Push-Through Camera Reveal" : "Push-Through Camera Reveal" },
          ]}
        />
        <Field
          title={isId ? "Deskripsi Jangkar Match" : "Match Anchor Description"}
          name="matchAnchorDesc"
          value={p?.matchAnchor?.description}
          max={240}
        />
        <Field title={isId ? "Micro-Beat 1: Contact (Awal)" : "Micro-Beat 1: Contact"} name="beatContact" value={p?.microBeats?.contact} max={200} />
        <Field title={isId ? "Micro-Beat 2: Draw (Antisipasi)" : "Micro-Beat 2: Draw"} name="beatDraw" value={p?.microBeats?.draw} max={200} />
        <Field title={isId ? "Micro-Beat 3: Release (Dampak)" : "Micro-Beat 3: Release"} name="beatRelease" value={p?.microBeats?.release} max={200} />
        <Field
          title={isId ? "Cue Flashback" : "Flashback Visual Cue"}
          name="flashbackCue"
          value={p?.flashbackCue ?? "none"}
          options={[
            { value: "none", label: isId ? "Normal (Masa Kini)" : "None (Present)" },
            { value: "background_strip", label: isId ? "Latar Minimalis (Background Strip)" : "Background Stripping" },
            { value: "charcoal_shift", label: isId ? "Transisi Goresan Charcoal" : "Charcoal Style Shift" },
            { value: "monochrome_memory", label: isId ? "Monokrom Kontras" : "High-Contrast Monochrome" },
          ]}
        />
        <Field
          title={isId ? "Adaptive FPS (Sequencer)" : "Adaptive FPS (Sequencer)"}
          name="adaptiveFps"
          value={p?.adaptiveFps ?? "normal"}
          options={[
            { value: "normal", label: isId ? "On Ones (Aksi Cepat / Normal)" : "On Ones (Action / Normal)" },
            { value: "on_twos", label: isId ? "On Twos (12fps · Dialog / Anime)" : "On Twos (12fps · Quiet / Anime)" },
          ]}
        />
        <Field
          title={isId ? "Video Ref (Previs 3D / Video ID)" : "Video Ref (3D Previs / Video ID)"}
          name="videoReferenceId"
          value={p?.videoReferenceIds?.[0] ?? ""}
          options={clips}
        />
        <label className={dialogStyles.spanAll} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
          <input type="checkbox" name="contactShotLead" defaultChecked={Boolean(p?.contactShotLead)} />
          <span>
            {isId
              ? "2-Second Contact Shot Opener (Kunci ruang 2d di awal lalu otomatis di-trim di Sequencer)"
              : "2-Second Contact Shot Opener (Locks 3D room layout for 2s, auto-trimmed in Sequencer)"}
          </span>
        </label>
        <label className={dialogStyles.spanAll} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
          <input type="checkbox" name="allowCameraLook" defaultChecked={Boolean(p?.allowCameraLook)} />
          <span>
            {isId
              ? "Izinkan karakter menatap langsung ke lensa kamera (POV / Fourth Wall)"
              : "Allow character to look directly into camera lens (POV / Fourth Wall)"}
          </span>
        </label>
      </div>
    </details>
    <details>
      <summary>
        {isId
          ? `Perencana Multi-Sudut dalam 1 Klip (${multiAngleSegments.length}/6)`
          : `Multi-Angle Sequence Planner (${multiAngleSegments.length}/6)`}
      </summary>
      <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
        {multiAngleSegments.map((seg, idx) => (
          <div
            key={idx}
            style={{
              display: "grid",
              gap: 6,
              padding: 8,
              borderRadius: 6,
              border: "1px solid var(--studio-border)",
            }}
          >
            <div className={dialogStyles.cols3}>
              <label>
                <FieldCaption>{isId ? "Mulai (detik)" : "Start (sec)"}</FieldCaption>
                <input
                  type="number"
                  min={0}
                  max={59.5}
                  step={0.5}
                  value={seg.startSec}
                  onChange={(e) => updateMultiAngleSegment(idx, { startSec: Number(e.target.value) })}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "Selesai (detik)" : "End (sec)"}</FieldCaption>
                <input
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.5}
                  value={seg.endSec}
                  onChange={(e) => updateMultiAngleSegment(idx, { endSec: Number(e.target.value) })}
                />
              </label>
              <label>
                <FieldCaption>{isId ? "Sudut Kamera" : "Camera Angle"}</FieldCaption>
                <select
                  value={seg.cameraAngle ?? ""}
                  onChange={(e) =>
                    updateMultiAngleSegment(idx, {
                      cameraAngle: (e.target.value || null) as CameraAnglePreset | null,
                    })
                  }
                >
                  <option value="">{isId ? "Otomatis" : "Auto"}</option>
                  {CAMERA_ANGLE_CATALOG.map((item) => (
                    <option key={item.code} value={item.code}>{isId ? item.labelId : item.labelEn}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              <FieldCaption required>{isId ? "Aksi Segmen" : "Segment Action"}</FieldCaption>
              <input
                type="text"
                maxLength={600}
                value={seg.action}
                placeholder={isId ? "Contoh: kamera potong ke close-up tangan menyentuh kompas" : "e.g. cut to close-up of hand touching compass"}
                onChange={(e) => updateMultiAngleSegment(idx, { action: e.target.value })}
              />
            </label>
            <div className={dialogStyles.cols3}>
              <label>
                <FieldCaption>{isId ? "Jangkar Frame Awal" : "Start Anchor Frame"}</FieldCaption>
                <select
                  value={seg.startAnchorAssetId ?? ""}
                  onChange={(e) => updateMultiAngleSegment(idx, { startAnchorAssetId: e.target.value || null })}
                >
                  <option value="">{isId ? "Tidak ada" : "None"}</option>
                  {images.map((img) => (
                    <option key={img.value} value={img.value}>{img.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <FieldCaption>{isId ? "Jangkar Frame Akhir" : "End Anchor Frame"}</FieldCaption>
                <select
                  value={seg.endAnchorAssetId ?? ""}
                  onChange={(e) => updateMultiAngleSegment(idx, { endAnchorAssetId: e.target.value || null })}
                >
                  <option value="">{isId ? "Tidak ada" : "None"}</option>
                  {images.map((img) => (
                    <option key={img.value} value={img.value}>{img.label}</option>
                  ))}
                </select>
              </label>
              <div style={{ display: "flex", alignItems: "end" }}>
                <button type="button" className={css.btn} onClick={() => removeMultiAngleSegment(idx)}>
                  {isId ? "Hapus Segmen" : "Remove Segment"}
                </button>
              </div>
            </div>
          </div>
        ))}
        {multiAngleSegments.length < 6 && (
          <button type="button" className={css.btn} onClick={addMultiAngleSegment}>
            {isId ? "+ Tambah Segmen Multi-Sudut" : "+ Add Multi-Angle Segment"}
          </button>
        )}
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
