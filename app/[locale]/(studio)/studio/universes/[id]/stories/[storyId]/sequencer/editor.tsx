"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { notifyError, notifySuccess } from "@/lib/ui/toast";
import type { EntityHistoryEntry, TimelineHistorySnapshot } from "@/modules/history/entity-history";
import { assembleStoryboard, shotMedia, type Media } from "@/modules/timeline/assembly";
import { AiPromptWorkbench } from "../../../ai/ai-prompt-drawer";
import { EntityHistoryPanel } from "../../../entity-history-panel";
import { HistoryPreviewBanner } from "../../../studio-cards";
import {
  createClip, durationMs, isTitleTrack, type Clip, type Composition, type TrackId,
} from "@/modules/timeline/composition";
import {
  addMarker, appendAt, applyCaptionStyleToAll, applyClips, clipAtPlayhead, duplicateMany,
  expandGroupedSelection, extractAudioClip, fits, freezeFrameAtPlayhead, groupClips, insert,
  locked, packTrack, pasteClips, removeMany, reorder, replaceClip, setClipSpeed, setLoopRange,
  split, toggleClipDisabled, trimToPlayhead, ungroupClips,
} from "@/modules/timeline/editing";
import { VIDEO_EFFECT_CATALOG, type VideoEffectKind } from "@/modules/timeline/effects";
import { defaultShapeStyle, type ShapeKind } from "@/modules/timeline/shapes";
import { TEXT_PRESETS, type TextPresetSpec, type TextStyle } from "@/modules/timeline/text";
import { Checkpoints } from "./checkpoints";
import { Modal, Tool } from "./controls";
import { EffectsPanel } from "./effects-panel";
import { ExportDialog, useJobs } from "./export";
import { Inspector, type InspectorPanelMode, type InspectorTab } from "./inspector";
import { useLayout, Workspace } from "./layout-controls";
import { SequencerFilmmakingTools } from "./sequencer-filmmaking-tools";
import { SequencerLipSyncPanel } from "./lip-sync-panel";
import { MediaBin } from "./media-bin";
import { MediaBinSkeleton } from "./media-bin-skeleton";
import { Player } from "./player";
import { Preview } from "./preview";
import {
  allUnlockedSelection, pruneSelection, rangeSelection, singleSelection, toggleSelection,
  type SelectionState,
} from "./selection";
import { ShapesPanel } from "./shapes-panel";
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
  const pt = useTranslations("production");
  const ai = useTranslations("aiStudio");
  const timeline = useTimeline(project);
  const { data, change } = timeline;
  const layout = useLayout(project.mode === "audio" ? "inspector" : null);
  const jobs = useJobs(project);
  const [player] = useState(() => new Player(data, project.resume.playheadMs));
  const [rawSelection, setSelection] = useState<SelectionState>(() => singleSelection(project.resume.selectedClipId));
  const [clipboard, setClipboard] = useState<Clip[]>([]);
  const [magnet, setMagnet] = useState(false);
  const [toolMode, setToolMode] = useState<"select" | "razor">("select");
  const [leftTab, setLeftTab] = useState<"media" | "text" | "effects" | "shapes" | "ai">("media");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("basic");
  const zoomRef = useRef<ZoomApi | null>(null);
  const { media, receive } = useMedia(project.storyId, project.items, data);
  const [mode, setMode] = useState(project.mode);
  const [dialog, setDialog] = useState<DialogKind>(mode === "export" ? "export" : null);
  const [panelMode, setPanelMode] = useState<InspectorPanelMode>(mode === "audio" ? "mixer" : "selected");
  const [assembly, setAssembly] = useState<ReturnType<typeof assembleStoryboard>>();
  const [historyEntries, setHistoryEntries] = useState<EntityHistoryEntry<TimelineHistorySnapshot>[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [previewEntry, setPreviewEntry] = useState<EntityHistoryEntry<TimelineHistorySnapshot> | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch(`/api/v1/stories/${encodeURIComponent(project.storyId)}/timeline/history`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as { data?: EntityHistoryEntry<TimelineHistorySnapshot>[] };
        setHistoryEntries(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setHistoryLoading(false);
    }
  }, [project.storyId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadHistory(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory, timeline.revision]);

  const effectiveData = previewEntry ? previewEntry.snapshot.composition : data;
  const effectiveCanEdit = project.canEdit && !previewEntry;

  useEffect(() => {
    player.configure(effectiveData, media);
  }, [effectiveData, media, player]);

  const selection = useMemo(() => pruneSelection(effectiveData, rawSelection), [effectiveData, rawSelection]);
  const active = effectiveData.clips.find(({ id }) => id === selection.primary);
  const boardReady = project.scenes.some((scene) => scene.shots.some((shot) => !!shotMedia(shot, media)));

  if (mode !== project.mode) {
    setMode(project.mode);
    setDialog(project.mode === "export" ? "export" : null);
    setPanelMode(project.mode === "audio" ? "mixer" : "selected");
    if (project.mode === "audio") layout.open("inspector");
    else layout.setDrawer(null);
  }

  useResume(project, player, dialog === "export" ? "export" : panelMode === "mixer" ? "audio" : "edit", active?.id ?? null);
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
    const base = kind === "toggle" ? toggleSelection(selection, clip)
      : kind === "range" ? rangeSelection(data, selection, clip)
      : singleSelection(clip.id);
    const expandedIds = kind === "single" && clip.groupId ? expandGroupedSelection(data, base.ids) : base.ids;
    const next: SelectionState = { ids: expandedIds, primary: base.primary };
    setSelection(next);
    setPanelMode("selected");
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
      setPanelMode("selected");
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

  function addShape(kind: ShapeKind) {
    const targetTrack: TrackId = !locked(data, "T1") ? "T1" : "T2";
    if (locked(data, targetTrack)) return notifyError(t("locked"));
    const base = createClip(targetTrack, player.snapshot().time, 3000, null, "");
    const next: Clip = { ...base, text: "", shape: defaultShapeStyle(kind) };
    const update = insert(data, next);
    place(update.clips.at(-1)!, update);
    setInspectorTab("basic");
    layout.open("inspector");
  }

  function addAdjustmentLayer(initialEffect?: VideoEffectKind) {
    const targetTrack: TrackId | undefined = (["V4", "V3", "V2", "V1"] as const).find((id) => !locked(data, id));
    if (!targetTrack) return notifyError(t("locked"));
    const base = createClip(targetTrack, player.snapshot().time, 4000, null, "");
    const spec = initialEffect ? VIDEO_EFFECT_CATALOG.find((item) => item.kind === initialEffect) : undefined;
    const next: Clip = {
      ...base,
      assetId: null,
      text: "",
      isAdjustmentLayer: true,
      effects: spec ? [{
        id: crypto.randomUUID().slice(0, 12),
        kind: spec.kind,
        intensity: spec.defaultIntensity,
        ...(spec.defaultColor ? { color: spec.defaultColor } : {}),
        enabled: true,
      }] : [],
    };
    const update = insert(data, next);
    place(update.clips.at(-1)!, update);
    setInspectorTab(initialEffect ? "fx" : "color");
    layout.open("inspector");
  }

  function applyEffectFromLibrary(kind: VideoEffectKind) {
    if (active && active.trackId.startsWith("V") && !locked(data, active.trackId)) {
      const spec = VIDEO_EFFECT_CATALOG.find((item) => item.kind === kind);
      const nextFx = {
        id: crypto.randomUUID().slice(0, 12),
        kind,
        intensity: spec?.defaultIntensity ?? 0.5,
        ...(spec?.defaultColor ? { color: spec.defaultColor } : {}),
        enabled: true,
      };
      shared.patch(active, { effects: [...active.effects, nextFx] });
      setInspectorTab("fx");
      layout.open("inspector");
      return;
    }
    addAdjustmentLayer(kind);
  }

  function sliceClipAt(clip: Clip, atMs: number) {
    if (!effectiveCanEdit || locked(data, clip.trackId)) return;
    player.pause();
    const next = split(data, clip, atMs);
    if (next === data) return notifyError(t("splitHint"));
    place(next.clips.at(-1)!, next, false);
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
    setPanelMode("selected");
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
    if (action === "selectMode") { setToolMode("select"); return; }
    if (action === "razorMode") { setToolMode((prev) => (prev === "razor" ? "select" : "razor")); return; }
    if (action === "shuttleBack") { player.shuttle(-1); return; }
    if (action === "shuttleStop") { player.shuttle(0); return; }
    if (action === "shuttleForward") { player.shuttle(1); return; }
    if (action === "prevMarker" || action === "nextMarker") {
      const markers = data.markers ?? [];
      if (!markers.length) return;
      const now = player.snapshot().time;
      const target = action === "prevMarker"
        ? [...markers].reverse().find((m) => m.timeMs < now - 40)
        : markers.find((m) => m.timeMs > now + 40);
      if (target) player.seek(target.timeMs);
      return;
    }
    if (!effectiveCanEdit) return;
    const { time } = player.snapshot();
    if (action === "addMarker") {
      const next = addMarker(data, time, `${t("marker")} ${(data.markers?.length ?? 0) + 1}`);
      if (next !== data) change(next);
      return;
    }
    if (action === "setLoopIn") {
      const end = data.loopRange && data.loopRange.endMs > time + 100 ? data.loopRange.endMs : Math.max(time + 1000, durationMs(data));
      change(setLoopRange(data, { startMs: time, endMs: end }));
      return;
    }
    if (action === "setLoopOut") {
      const start = data.loopRange && data.loopRange.startMs < time - 100 ? data.loopRange.startMs : 0;
      if (time > start + 100) change(setLoopRange(data, { startMs: start, endMs: time }));
      return;
    }
    if (action === "clearLoop") {
      change(setLoopRange(data, null));
      return;
    }
    if (action === "group") {
      if (selection.ids.size < 2) return;
      change(groupClips(data, selection.ids));
      return;
    }
    if (action === "ungroup") {
      if (!selection.ids.size) return;
      change(ungroupClips(data, selection.ids));
      return;
    }
    if (action === "toggleDisable") {
      if (!selection.ids.size) return;
      change(toggleClipDisabled(data, selection.ids));
      return;
    }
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
    } else if (action === "freezeFrame") {
      const frozen = freezeFrameAtPlayhead(data, target, time);
      if (!frozen) return notifyError(t("freezeHint"));
      place(frozen.created, frozen.data);
    } else if (action === "reverse") {
      shared.patch(target, { reversed: !target.reversed });
    } else if (action === "trimLeft" || action === "trimRight") {
      const side = action === "trimLeft" ? "left" : "right";
      const next = trimToPlayhead(data, target, side, time, media.get(target.assetId ?? ""), magnet && target.trackId === "V1");
      if (next === data) return notifyError(t("trimHint"));
      const trimmed = next.clips.find((clip) => clip.id === target.id)!;
      place(trimmed, next, false);
    } else if (action === "resetTransform") {
      if (!target.trackId.startsWith("V") && !isTitleTrack(target.trackId)) return;
      shared.patch(target, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false });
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

  function handleApplyCaptionStyleToAll(style: TextStyle) {
    const updated = applyCaptionStyleToAll(data, style);
    if (updated !== data) {
      change(updated);
      notifySuccess(t("appliedStyleToAllCaptions"));
    }
  }

  function build() {
    const draft = assembleStoryboard(project.scenes, media, (title) => t("missingFootage", { title }));
    if (!draft.result.clips.length) return notifyError(t("noShots"));
    draft.result.aspectRatio = data.aspectRatio;
    if (data.clips.length || draft.missingMs || draft.skippedShots || draft.skippedAudio || draft.lipSyncMismatches) {
      setAssembly(draft);
      open("build");
    } else place(draft.result.clips[0], draft.result);
  }

  const shared: EditorData = {
    data: effectiveData, change, media, canEdit: effectiveCanEdit,
    patch(clip, values, group) {
      if (!effectiveCanEdit) return;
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
      if (!effectiveCanEdit) return;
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
  const videoMedia = useMemo(
    () => Array.from(media.values())
      .filter((item) => item.type === "video")
      .map((item) => ({ id: item.id, name: item.name })),
    [media],
  );
  const audioMedia = useMemo(
    () => Array.from(media.values())
      .filter((item) => item.type === "audio")
      .map((item) => ({ id: item.id, name: item.name })),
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

  function toggleHistoryPanel() {
    player.pause();
    layout.open("history", true);
  }

  return (
    <div className={styles.editor}>
      <Toolbar
        project={project}
        layout={layout}
        timeline={timeline}
        open={open}
        onOpenHistory={toggleHistoryPanel}
        historyActive={layout.history}
        canEdit={effectiveCanEdit}
        jobs={jobs}
      />
      <Workspace layout={layout}
        library={
          <div className={styles.library}>
            <div className={styles.leftTabs}>
              <Tool name="folder" label={t("media")} active={leftTab === "media"} onClick={() => setLeftTab("media")} />
              <Tool name="text" label={t("textTab")} active={leftTab === "text"} onClick={() => setLeftTab("text")} />
              <Tool name="fx" label={t("effectsTab")} active={leftTab === "effects"} onClick={() => setLeftTab("effects")} />
              <Tool name="sticker" label={t("shapesTab")} active={leftTab === "shapes"} onClick={() => setLeftTab("shapes")} />
              <Tool name="sparkles" label={ai("editorTab.title")} active={leftTab === "ai"} onClick={() => setLeftTab("ai")} />
            </div>
            {leftTab === "media"
              ? <Suspense fallback={<MediaBinSkeleton />}><MediaBin project={project} media={media} add={add} boardReady={boardReady} build={build} receive={receive} /></Suspense>
              : leftTab === "text"
                ? <TextPanel
                    storyId={project.storyId}
                    storyTitle={project.storyTitle}
                    data={effectiveData}
                    media={media}
                    scenes={project.scenes}
                    canEdit={effectiveCanEdit}
                    aiAutoCaption={project.limits.aiAutoCaption}
                    owner={project.owner}
                    change={change}
                    flush={timeline.flush}
                    restore={timeline.restore}
                    addTitle={addTitle}
                    addCaption={caption}
                  />
                : leftTab === "effects"
                  ? <EffectsPanel
                      canEdit={effectiveCanEdit}
                      activeClip={active}
                      onApplyEffect={applyEffectFromLibrary}
                      onAddAdjustment={() => addAdjustmentLayer()}
                    />
                  : leftTab === "shapes"
                    ? <ShapesPanel canEdit={effectiveCanEdit} onAddShape={addShape} />
                    : <div style={{ display: "grid", gap: "0.5rem" }}>
                        <AiPromptWorkbench
                          compact
                          universeId={project.projectId}
                          storyId={project.storyId}
                          defaultLanguage={project.storyLanguage}
                          path={project.path}
                          planCode={project.planCode}
                          limits={project.aiLimits}
                          provider={project.aiProvider}
                          editable={effectiveCanEdit && project.owner}
                          images={approvedImages}
                          feature="editor"
                          promptExpandAvailable={project.promptExpandAvailable ?? true}
                          applyLabel={ai("insertToTimeline")}
                          onAssetApproved={addGeneratedToTimeline}
                        />
                        {effectiveCanEdit && project.owner && (
                          <>
                            {project.restrictedMediaAllowed && <SequencerLipSyncPanel
                              universeId={project.projectId}
                              videos={videoMedia}
                              audios={audioMedia}
                              providerMode={project.aiProvider}
                            />}
                            <SequencerFilmmakingTools
                              universeId={project.projectId}
                              storyId={project.storyId}
                              revision={timeline.revision}
                              clips={effectiveData.clips}
                              activeClip={active}
                              providerMode={project.aiProvider}
                              audioIsolationAllowed={project.audioIsolationAllowed ?? true}
                              flush={timeline.flush}
                              onTimelineUpdated={(next) => {
                                timeline.restore(next);
                                player.configure(next.composition, media);
                              }}
                            />
                          </>
                        )}
                      </div>}
          </div>
        }
        preview={
          <div className={styles.previewWrap} data-tour="sequencer-preview" data-has-banner={previewEntry ? "true" : undefined}>
            {previewEntry && (
              <div style={{ padding: "8px 10px 0" }}>
                <HistoryPreviewBanner
                  versionNumber={previewEntry.versionNumber}
                  subtitle={pt("historyPreviewReadOnly")}
                  editable={project.canEdit}
                  onExit={() => setPreviewEntry(null)}
                />
              </div>
            )}
            {effectiveData.plannedEndMs && effectiveData.plannedEndMs > effectiveData.clips.reduce((end, clip) => Math.max(end, clip.startMs + clip.durationMs), 0) && (
              <div className={styles.warning}>
                {t("plannedEndGap")}
                {effectiveCanEdit && <button type="button" onClick={() => change({ ...data, plannedEndMs: undefined })}>{t("removePlannedEnd")}</button>}
              </div>
            )}
            <Preview {...shared} active={active} select={(clip) => selectClip(clip, "single")}
              emptyHelp={project.limits.sequencer ? t("emptyReadOnly") : t("upgrade")} player={player}
              openMedia={() => layout.open("media")} boardReady={boardReady} build={build} />
          </div>
        }
        inspector={
          <Inspector
            {...shared}
            storyPath={`${project.path}/stories/${project.storyId}`}
            clip={active}
            player={player}
            command={command}
            changeSpeed={changeSpeed}
            onApplyCaptionStyleToAll={handleApplyCaptionStyleToAll}
            panelMode={panelMode}
            setPanelMode={setPanelMode}
            tab={inspectorTab}
            setTab={setInspectorTab}
          />
        }
        history={
          <EntityHistoryPanel
            compact
            entries={historyEntries}
            loading={historyLoading}
            editable={project.canEdit}
            previewId={previewEntry?.id ?? null}
            restorePath={(historyId) => `/api/v1/stories/${encodeURIComponent(project.storyId)}/timeline/history/${encodeURIComponent(historyId)}/restore`}
            onSelectPreview={(entry) => {
              player.pause();
              setPreviewEntry(entry);
            }}
            onRestored={async (json) => {
              const payload = json as { data?: { revision: number; composition: Composition } } | null;
              if (payload?.data) {
                timeline.restore({ revision: payload.data.revision, composition: payload.data.composition });
                player.configure(payload.data.composition, media);
              }
              setPreviewEntry(null);
              await loadHistory();
            }}
          />
        }
        timeline={<Timeline storyTitle={project.storyTitle} {...shared} active={active} selection={selection}
          selectClip={selectClip} setSelection={setSelection} openTransition={openTransition} commitMove={commitMove} player={player}
          command={command} add={add} addTitle={() => addTitle()} caption={caption} magnet={magnet} toggleMagnet={toggleMagnet}
          hasClipboard={clipboard.length > 0} zoomRef={zoomRef} toolMode={toolMode} onSliceClipAt={sliceClipAt} />} />
      {dialog === "export" && <ExportDialog media={media} project={project} timeline={timeline} history={jobs} close={close} />}
      {dialog === "checkpoints" && <Checkpoints timeline={timeline} max={project.limits.versions} close={close} />}
      {dialog === "shortcuts" && <Shortcuts close={close} />}
      {dialog === "build" && assembly && <Modal title={t("build")} close={close}>
        {!!data.clips.length && <p>{t("buildWarning")}</p>}
        <p>{t("buildInfo", { shots: assembly.skippedShots, audio: assembly.skippedAudio, seconds: assembly.missingMs / 1000 })}</p>
        {assembly.lipSyncMismatches > 0 && <p role="status">{t("buildLipSyncMismatch", { shots: assembly.lipSyncMismatches })}</p>}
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
