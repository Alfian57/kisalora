"use client";

import { Suspense, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import { assembleStoryboard, shotMedia, type Media } from "@/modules/timeline/assembly";
import { AiPromptWorkbench } from "../../../ai/ai-prompt-drawer";
import { createClip, isTitleTrack, type Clip, type Composition, type TrackId } from "@/modules/timeline/composition";
import {
  appendAt, applyClips, clipAtPlayhead, duplicateMany, extractAudioClip, fits, insert, locked,
  packTrack, pasteClips, removeMany, reorder, replaceClip, setClipSpeed, split, trimToPlayhead,
} from "@/modules/timeline/editing";
import { TEXT_PRESETS, type TextPresetSpec } from "@/modules/timeline/text";
import { Checkpoints } from "./checkpoints";
import { Modal, Tool } from "./controls";
import { ExportDialog, useJobs } from "./export";
import { Inspector, type InspectorTab } from "./inspector";
import { useLayout, Workspace } from "./layout-controls";
import { MediaBin } from "./media-bin";
import { MediaBinSkeleton } from "./media-bin-skeleton";
import { Player } from "./player";
import { Preview } from "./preview";
import {
  allUnlockedSelection, pruneSelection, rangeSelection, singleSelection, toggleSelection,
  type SelectionState,
} from "./selection";
import { TextPanel } from "./text-panel";
import { Timeline, type ZoomApi } from "./timeline";
import { Toolbar } from "./toolbar";
import { useMedia } from "./use-media";
import { useTimeline } from "./use-timeline";
import { Shortcuts, useResume, useWorkspaceEvents } from "./workspace-events";
import type { Command, DialogKind, EditorData, EditorProps } from "./editor-types";
import styles from "./editor.module.css";

export function Editor(project: EditorProps) {
  const t = useTranslations("editor");
  const ai = useTranslations("aiStudio");
  const timeline = useTimeline(project);
  const { data, change } = timeline;
  const layout = useLayout(project.mode === "audio" ? "inspector" : null);
  const jobs = useJobs(project);
  const [player] = useState(() => new Player(data, project.resume.playheadMs));
  const [rawSelection, setSelection] = useState<SelectionState>(() => singleSelection(project.resume.selectedClipId));
  const [clipboard, setClipboard] = useState<Clip[]>([]);
  const [magnet, setMagnet] = useState(false);
  const [leftTab, setLeftTab] = useState<"media" | "text" | "ai">("media");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("basic");
  const zoomRef = useRef<ZoomApi | null>(null);
  const { media, receive } = useMedia(project.storyId, project.items, data);
  const [mode, setMode] = useState(project.mode);
  const [dialog, setDialog] = useState<DialogKind>(mode === "export" ? "export" : null);
  const [mixer, setMixer] = useState(mode === "audio");
  const [assembly, setAssembly] = useState<ReturnType<typeof assembleStoryboard>>();

  const selection = useMemo(() => pruneSelection(data, rawSelection), [data, rawSelection]);
  const active = data.clips.find(({ id }) => id === selection.primary);
  const boardReady = project.scenes.some((scene) => scene.shots.some((shot) => !!shotMedia(shot, media)));

  // Switching studio modes is an in-place navigation and must preserve undo,
  // queued saves, the current frame and all pending local changes.
  if (mode !== project.mode) {
    setMode(project.mode);
    setDialog(project.mode === "export" ? "export" : null);
    setMixer(project.mode === "audio");
    if (project.mode === "audio") layout.open("inspector");
    else layout.setDrawer(null);
  }

  useResume(project, player, dialog === "export" ? "export" : mixer ? "audio" : "edit", active?.id ?? null);
  useWorkspaceEvents(timeline, player, command);

  function maybePack(update: Composition): Composition {
    return magnet ? packTrack(update, "V1") : update;
  }

  function open(kind: DialogKind) {
    if (kind) {
      player.pause();
      layout.setDrawer(null);
    }
    setDialog(kind);
  }
  const close = () => open(null);

  function selectClip(clip: Clip, kind: "single" | "toggle" | "range" = "single") {
    const next = kind === "toggle" ? toggleSelection(selection, clip)
      : kind === "range" ? rangeSelection(data, selection, clip)
      : singleSelection(clip.id);
    setSelection(next);
    setMixer(false);
    if (!layout.compact && next.primary) layout.open("inspector");
    if (kind === "single") player.seek(clip.startMs);
  }

  function place(clips: Clip | Clip[], update: Composition, seek = true) {
    const packed = maybePack(update);
    if (!change(packed)) return;
    player.configure(packed, media);
    const list = Array.isArray(clips) ? clips : [clips];
    const ids = new Set(list.map((clip) => clip.id));
    const placed = packed.clips.filter((clip) => ids.has(clip.id));
    const first = placed[0];
    if (first) {
      setSelection({ ids: new Set(placed.map((clip) => clip.id)), primary: first.id });
      setMixer(false);
      if (!layout.compact) layout.open("inspector");
      if (seek) player.seek(first.startMs);
    }
    layout.setDrawer(null);
  }

  function add(item: Media, trackId: TrackId, at?: number) {
    if (trackId[0] !== (item.type === "audio" ? "A" : "V") || locked(data, trackId)) {
      notifyError(t("overlap"));
      return;
    }
    const start = at ?? appendAt(data, trackId);
    const clip = createClip(trackId, start, item.durationMs ?? 5000, item.id);
    if (magnet && trackId === "V1") {
      place(clip, insert(data, clip));
      return;
    }
    if (!fits(data, clip, item)) {
      notifyError(t("overlap"));
      return;
    }
    place(clip, { ...data, clips: [...data.clips, clip] });
  }

  function caption() {
    if (locked(data, "C1")) return notifyError(t("locked"));
    const next = createClip("C1", player.snapshot().time, 3000, null, t("caption"));
    const update = insert(data, next);
    place(update.clips.at(-1)!, update);
    layout.open("inspector");
  }

  function addTitle(preset?: TextPresetSpec) {
    const spec = preset ?? TEXT_PRESETS[0];
    const targetTrack: TrackId = spec.track === "C1" ? "C1" : (!locked(data, "T1") ? "T1" : "T2");
    if (locked(data, targetTrack)) return notifyError(t("locked"));
    const base = createClip(
      targetTrack, player.snapshot().time, 3000, null,
      spec.track === "C1" ? t("caption") : t("titleDefault"),
    );
    const next: Clip = { ...base, textStyle: { ...spec.style }, x: spec.x, y: spec.y };
    const update = insert(data, next);
    place(update.clips.at(-1)!, update);
    layout.open("inspector");
  }

  function toggleMagnet() {
    const next = !magnet;
    setMagnet(next);
    if (next && project.canEdit && !locked(data, "V1")) {
      const packed = packTrack(data, "V1");
      if (packed !== data) change(packed);
    }
  }

  function openTransition(clip: Clip) {
    setSelection(singleSelection(clip.id));
    setMixer(false);
    setInspectorTab("motion");
    layout.open("inspector");
    player.seek(clip.startMs);
  }

  function commitMove(moved: Clip[]) {
    const updated = maybePack(applyClips(data, moved));
    if (!change(updated)) return;
    player.configure(updated, media);
    const first = updated.clips.find((clip) => clip.id === (moved[0]?.id ?? ""));
    if (first && moved.length === 1) player.seek(first.startMs);
  }

  function command(action: Command) {
    if (action === "zoomIn") { zoomRef.current?.zoomIn(); return; }
    if (action === "zoomOut") { zoomRef.current?.zoomOut(); return; }
    if (action === "fit") { zoomRef.current?.fit(); return; }
    if (action === "selectAll") { setSelection(allUnlockedSelection(data)); return; }
    if (action === "clearSelection") { setSelection(singleSelection(null)); return; }
    if (!project.canEdit) return;
    const { time } = player.snapshot();
    if (action === "paste") {
      if (!clipboard.length) return;
      player.pause();
      const pasted = pasteClips(data, clipboard, time);
      if (pasted.created.length) place(pasted.created, pasted.data);
      return;
    }
    if (action === "copy" || action === "cut") {
      const chosen = data.clips.filter((clip) => selection.ids.has(clip.id));
      if (!chosen.length) return;
      setClipboard(chosen.map((clip) => ({ ...clip, crop: { ...clip.crop } })));
      if (action === "cut") {
        player.pause();
        const next = maybePack(removeMany(data, selection.ids, magnet));
        if (next !== data && change(next)) setSelection(singleSelection(null));
      }
      return;
    }
    if (action === "delete" || action === "ripple") {
      if (!selection.ids.size) return;
      const unlockedIds = new Set([...selection.ids].filter((id) => {
        const clip = data.clips.find((item) => item.id === id);
        return !!clip && !locked(data, clip.trackId);
      }));
      if (!unlockedIds.size) return;
      player.pause();
      open(action);
      return;
    }
    if (action === "duplicate") {
      if (!selection.ids.size) return;
      player.pause();
      const dup = duplicateMany(data, selection.ids);
      if (dup.created.length) place(dup.created, dup.data);
      return;
    }
    const target = active && !locked(data, active.trackId) ? active : clipAtPlayhead(data, time);
    if (!target || locked(data, target.trackId)) return;
    player.pause();
    if (action === "split") {
      const next = split(data, target, time);
      if (next === data) return notifyError(t("splitHint"));
      place(next.clips.at(-1)!, next);
    } else if (action === "trimLeft" || action === "trimRight") {
      const side = action === "trimLeft" ? "left" : "right";
      const next = trimToPlayhead(data, target, side, time, media.get(target.assetId ?? ""), magnet && target.trackId === "V1");
      if (next === data) return notifyError(t("trimHint"));
      const trimmed = next.clips.find((clip) => clip.id === target.id)!;
      place(trimmed, next, false);
    } else if (action === "resetTransform") {
      if (!target.trackId.startsWith("V") && !isTitleTrack(target.trackId)) return;
      shared.patch(target, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
    } else if (action === "extractAudio") {
      const extracted = extractAudioClip(data, target, media.get(target.assetId ?? ""));
      if (!extracted) return notifyError(t("extractAudioFull"));
      place(extracted.created, extracted.data, false);
    } else {
      const next = reorder(data, target, action === "moveBefore" ? -1 : 1);
      if (next !== data) place(next.clips.find(({ id }) => id === target.id)!, next);
    }
  }

  function changeSpeed(clip: Clip, nextSpeed: number) {
    const updated = setClipSpeed(data, clip, nextSpeed, media.get(clip.assetId ?? ""), magnet);
    if (!updated) return notifyError(t("overlap"));
    change(updated, `${clip.id}:speed`);
  }

  function build() {
    const draft = assembleStoryboard(project.scenes, media);
    if (!draft.result.clips.length) return notifyError(t("noShots"));
    draft.result.aspectRatio = data.aspectRatio;
    if (data.clips.length || draft.missingMs || draft.skippedShots || draft.skippedAudio) {
      setAssembly(draft);
      open("build");
    } else place(draft.result.clips[0], draft.result);
  }

  const shared: EditorData = {
    data, change, media, canEdit: project.canEdit,
    patch(clip, values, group) {
      const next = { ...clip, ...values };
      if (locked(data, clip.trackId) || !fits(data, next, media.get(clip.assetId ?? ""))) {
        return notifyError(t("overlap"));
      }
      const updated = magnet && clip.trackId === "V1" && (values.startMs !== undefined || values.durationMs !== undefined)
        ? packTrack(replaceClip(data, next), "V1")
        : replaceClip(data, next);
      if (change(updated, group) && values.startMs !== undefined) player.seek(values.startMs);
    },
    patchTrack(track, values, group) {
      change({ ...data, tracks: data.tracks.map((item) => item.id === track.id ? { ...item, ...values } : item) }, group);
    },
  };
  const title = active && (media.get(active.assetId ?? "")?.name || active.text || t("noSource"));
  const selectedCount = selection.ids.size;

  const approvedImages = useMemo(
    () => Array.from(media.values())
      .filter((item) => item.type === "image")
      .map((item) => ({ id: item.id, title: item.name })),
    [media],
  );

  async function addGeneratedToTimeline(assetId: string) {
    try {
      const res = await fetch(`/api/v1/stories/${project.storyId}/timeline/media?limit=40`);
      if (res.ok) {
        const json = (await res.json()) as { data?: Media[] };
        if (Array.isArray(json.data)) {
          receive(json.data);
          const found = json.data.find((item) => item.id === assetId);
          if (found) {
            add(found, found.type === "audio" ? "A1" : "V1");
            notifySuccess(ai("editorTab.addedToTimeline"));
            return;
          }
        }
      }
      notifySuccess(ai("approvedBadge"));
    } catch {
      notifySuccess(ai("approvedBadge"));
    }
  }

  return (
    <div className={styles.editor}>
      <Toolbar project={project} layout={layout} timeline={timeline} open={open} canEdit={project.canEdit} jobs={jobs} />
      <Workspace layout={layout}
        library={
          <div className={styles.library}>
            <div className={styles.leftTabs}>
              <Tool name="folder" text label={t("media")} active={leftTab === "media"} onClick={() => setLeftTab("media")} />
              <Tool name="text" text label={t("textTab")} active={leftTab === "text"} onClick={() => setLeftTab("text")} />
              <Tool name="sparkles" text label={ai("editorTab.title")} active={leftTab === "ai"} onClick={() => setLeftTab("ai")} />
            </div>
            {leftTab === "media"
              ? <Suspense fallback={<MediaBinSkeleton />}><MediaBin project={project} media={media} add={add} boardReady={boardReady} build={build} receive={receive} /></Suspense>
              : leftTab === "text"
                ? <TextPanel canEdit={project.canEdit} addTitle={addTitle} addCaption={caption} />
                : <AiPromptWorkbench
                    compact
                    universeId={project.projectId}
                    path={project.path}
                    planCode={project.planCode}
                    limits={project.aiLimits}
                    provider={project.aiProvider}
                    editable={project.canEdit && project.owner}
                    images={approvedImages}
                    feature="editor"
                    applyLabel={ai("insertToTimeline")}
                    onAssetApproved={addGeneratedToTimeline}
                  />}
          </div>
        }
        preview={<Preview {...shared} active={active} select={(clip) => selectClip(clip, "single")}
          emptyHelp={project.limits.sequencer ? t("emptyReadOnly") : t("upgrade")} player={player}
          openMedia={() => layout.open("media")} boardReady={boardReady} build={build} />}
        inspector={<Inspector {...shared} clip={active} player={player} command={command} changeSpeed={changeSpeed}
          mixer={mixer} setMixer={setMixer} tab={inspectorTab} setTab={setInspectorTab} />}
        timeline={<Timeline storyTitle={project.storyTitle} {...shared} active={active} selection={selection}
          selectClip={selectClip} setSelection={setSelection} openTransition={openTransition} commitMove={commitMove} player={player}
          command={command} add={add} addTitle={() => addTitle()} caption={caption} magnet={magnet} toggleMagnet={toggleMagnet}
          hasClipboard={clipboard.length > 0} zoomRef={zoomRef} />} />
      {dialog === "history" && <Checkpoints timeline={timeline} close={close} max={project.limits.versions} />}
      {dialog === "export" && <ExportDialog media={media} project={project} timeline={timeline} history={jobs} close={close} />}
      {dialog === "shortcuts" && <Shortcuts close={close} />}
      {dialog === "build" && assembly && <Modal title={t("build")} close={close}>
        {!!data.clips.length && <p>{t("buildWarning")}</p>}
        <p>{t("buildInfo", { shots: assembly.skippedShots, audio: assembly.skippedAudio, seconds: assembly.missingMs / 1000 })}</p>
        <div className={styles.modalActions}>
          <button onClick={close}>{t("cancel")}</button>
          <button className={styles.primary} onClick={() => {
            place(assembly.result.clips[0], assembly.result);
            close();
          }}>{t(data.clips.length ? "replace" : "build")}</button>
        </div>
      </Modal>}
      {(dialog === "delete" || dialog === "ripple") && selectedCount > 0 && <Modal title={t(dialog)} close={close}>
        <p>{selectedCount > 1
          ? t(dialog === "delete" ? "deleteManyInfo" : "rippleManyInfo", { count: selectedCount })
          : t(dialog === "delete" ? "deleteInfo" : "rippleInfo", { name: title ?? "" })}</p>
        <div className={styles.modalActions}>
          <button onClick={close}>{t("cancel")}</button>
          <button className={styles.primary} onClick={() => {
            change(maybePack(removeMany(data, selection.ids, dialog === "ripple")));
            setSelection(singleSelection(null));
            close();
          }}>{t(dialog)}</button>
        </div>
      </Modal>}
    </div>
  );
}
