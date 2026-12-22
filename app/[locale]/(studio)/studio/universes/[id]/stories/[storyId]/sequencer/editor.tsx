"use client";

import { Suspense } from "react";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { notifyError } from "@/lib/ui/toast";
import { assembleStoryboard, shotMedia, type Media } from "@/modules/timeline/assembly";
import { createClip, type Clip, type TrackId } from "@/modules/timeline/composition";
import { appendAt, endMs, fits, insert, locked, remove, reorder, replaceClip, split } from "@/modules/timeline/editing";
import { Checkpoints } from "./checkpoints";
import { Modal } from "./controls";
import { ExportDialog, useJobs } from "./export";
import { Inspector } from "./inspector";
import { useLayout, Workspace } from "./layout-controls";
import { MediaBin } from "./media-bin";
import { MediaBinSkeleton } from "./media-bin-skeleton";
import { Player } from "./player";
import { Preview } from "./preview";
import { Timeline } from "./timeline";
import { Toolbar } from "./toolbar";
import { useMedia } from "./use-media";
import { useTimeline } from "./use-timeline";
import { Shortcuts, useResume, useWorkspaceEvents } from "./workspace-events";
import type { Command, DialogKind, EditorData, EditorProps } from "./editor-types";
import styles from "./editor.module.css";

export function Editor(project: EditorProps) {
  const t = useTranslations("editor");
  const timeline = useTimeline(project);
  const { data, change } = timeline;
  const layout = useLayout(project.mode === "audio" ? "inspector" : null);
  const jobs = useJobs(project);
  const [player] = useState(() => new Player(data, project.resume.playheadMs));
  const [selected, setSelected] = useState<string | null>(project.resume.selectedClipId);
  const { media, receive } = useMedia(project.storyId, project.items, data);
  const [mode, setMode] = useState(project.mode);
  const [dialog, setDialog] = useState<DialogKind>(mode === "export" ? "export" : null);
  const [mixer, setMixer] = useState(mode === "audio");
  const [assembly, setAssembly] = useState<ReturnType<typeof assembleStoryboard>>();
  const active = data.clips.find(({ id }) => id === selected);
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

  function open(kind: DialogKind) {
    if (kind) {
      player.pause();
      layout.setDrawer(null);
    }
    setDialog(kind);
  }
  const close = () => open(null);

  function select(clip: Clip) {
    setSelected(clip.id);
    setMixer(false);
    if (!layout.compact) layout.open("inspector");
    player.seek(clip.startMs);
  }

  function place(clip: Clip, update: typeof data) {
    if (!change(update)) return;
    player.configure(update, media);
    select(clip);
    layout.setDrawer(null);
  }

  function add(item: Media, trackId: TrackId, at?: number) {
    if (trackId[0] !== (item.type === "audio" ? "A" : "V") || locked(data, trackId)) {
      notifyError(t("overlap"));
      return;
    }
    const start = at ?? appendAt(data, trackId);
    const clip = createClip(trackId, start, item.durationMs ?? 5000, item.id);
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

  function command(action: Command) {
    if (!active || !project.canEdit || locked(data, active.trackId)) return;
    const { time } = player.snapshot();
    player.pause();
    if (action === "delete" || action === "ripple") open(action);
    else if (action === "duplicate") {
      const copy = { ...active, id: crypto.randomUUID(), startMs: endMs(active) };
      place(copy, insert(data, copy));
    } else if (action === "split") {
      const next = split(data, active, time);
      if (next === data) return notifyError(t("splitHint"));
      place(next.clips.at(-1)!, next);
    } else {
      const next = reorder(data, active, action === "moveBefore" ? -1 : 1);
      if (next !== data) place(next.clips.find(({ id }) => id === active.id)!, next);
    }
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
      if (change(replaceClip(data, next), group) && values.startMs !== undefined) player.seek(values.startMs);
    },
    patchTrack(track, values, group) {
      change({ ...data, tracks: data.tracks.map((item) => item.id === track.id ? { ...item, ...values } : item) }, group);
    },
  };
  const title = active && (media.get(active.assetId ?? "")?.name || active.text || t("noSource"));

  return (
    <div className={styles.editor}>
      <Toolbar layout={layout} timeline={timeline} open={open} canEdit={project.canEdit} jobs={jobs} />
      <Workspace layout={layout}
        library={<Suspense fallback={<MediaBinSkeleton />}><MediaBin project={project} media={media} add={add} boardReady={boardReady} build={build}
          receive={receive} /></Suspense>}
        preview={<Preview {...shared} emptyHelp={project.limits.sequencer ? t("emptyReadOnly") : t("upgrade")} player={player} openMedia={() => layout.open("media")} boardReady={boardReady} build={build} />}
        inspector={<Inspector {...shared} clip={active} command={command} mixer={mixer} setMixer={setMixer} />}
        timeline={<Timeline storyTitle={project.storyTitle} {...shared} active={active} player={player} command={command} select={select} add={add} caption={caption} />} />
      {dialog === "history" && <Checkpoints timeline={timeline} close={close} max={project.limits.versions} />}
      {dialog === "export" && <ExportDialog media={media} project={project} timeline={timeline} history={jobs} close={close} />}
      {dialog === "shortcuts" && <Shortcuts close={close} />}
      {dialog === "build" && assembly && <Modal title={t("build")} close={close}>
        {!!data.clips.length && <p>{t("buildWarning")}</p>}
        <p>{t("buildInfo", { shots: assembly.skippedShots, audio: assembly.skippedAudio, seconds: assembly.missingMs / 1000 })}</p>
        <div className={styles.row}>
          <button onClick={close}>{t("cancel")}</button>
          <button className={styles.primary} onClick={() => {
            place(assembly.result.clips[0], assembly.result);
            close();
          }}>{t(data.clips.length ? "replace" : "build")}</button>
        </div>
      </Modal>}
      {(dialog === "delete" || dialog === "ripple") && active && <Modal title={t(dialog)} close={close}>
        <p>{t(dialog === "delete" ? "deleteInfo" : "rippleInfo", { name: title ?? "" })}</p>
        <div className={styles.row}>
          <button onClick={close}>{t("cancel")}</button>
          <button className={styles.primary} onClick={() => {
            change(remove(data, active, dialog === "ripple"));
            setSelected(null);
            close();
          }}>{t(dialog)}</button>
        </div>
      </Modal>}
    </div>
  );
}
