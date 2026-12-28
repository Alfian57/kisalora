import type { SceneContinuitySnapshot } from "@/db/schema";
import { createClip, emptyComposition, type Clip, type Composition, type Source, type TimeRange, type TrackId } from "./composition";
import { isNarrator, MAX_AUTO_FREEZE_MS } from "@/modules/story/video-guardrails";
import type { TransitionKind } from "./motion";

export type Media = Source & { name: string; mock: boolean; width?: number | null; height?: number | null; embeddedAudioIds?: string[]; parentAssetId?: string | null };
export type EditorScene = {
  id: string;
  title: string;
  transition?: string;
  continuitySnapshot?: SceneContinuitySnapshot;
  shots: {
    id: string;
    title: string;
    durationMs: number;
    approved: boolean;
    videoId?: string | null;
    pictureId?: string | null;
    tailFrameAssetId?: string | null;
    contactShotLead?: boolean;
    adaptiveFps?: "normal" | "on_twos";
    dialogue: { text: string; speaker?: string; audioId: string | null; startMs: number; endMs: number }[];
  }[];
};

function resolveSceneTransitionIn(scene: EditorScene): { kind: TransitionKind; durationMs: number; audioPreLapMs: number } {
  const grammar = scene.continuitySnapshot?.cutGrammar;
  const text = (scene.transition ?? "").toLowerCase();
  const configuredPreLap = scene.continuitySnapshot?.audioPreLapMs ?? 0;

  if (grammar === "j-cut" || /\bj[- ]?cut\b/.test(text)) {
    return { kind: "dissolve", durationMs: 400, audioPreLapMs: configuredPreLap > 0 ? configuredPreLap : 800 };
  }
  if (grammar === "l-cut" || /\bl[- ]?cut\b/.test(text)) {
    return { kind: "dissolve", durationMs: 400, audioPreLapMs: 0 };
  }
  if (grammar === "fade-black" || grammar === "time-skip" || /\b(fade|time[- ]?skip|later|next day)\b/.test(text)) {
    return { kind: "fadeBlack", durationMs: 700, audioPreLapMs: 0 };
  }
  if (grammar === "match-cut" || /\bmatch[- ]?cut\b/.test(text)) {
    return { kind: "dissolve", durationMs: 320, audioPreLapMs: 0 };
  }
  if (grammar === "dissolve" || /\b(dissolve|crossfade|blend|smooth)\b/.test(text)) {
    return { kind: "dissolve", durationMs: 600, audioPreLapMs: 0 };
  }
  return { kind: "none", durationMs: 0, audioPreLapMs: 0 };
}

export function sceneRange(scene: EditorScene, composition: Composition): TimeRange | null {
  const ids = new Set(scene.shots.map((shot) => shot.id));
  const clips = composition.clips.filter((clip) => clip.shotId && ids.has(clip.shotId));
  if (!clips.length) return null;
  return {
    startMs: Math.min(...clips.map((clip) => clip.startMs)),
    endMs: Math.max(...clips.map((clip) => clip.startMs + clip.durationMs)),
  };
}

export function shotMedia(shot: EditorScene["shots"][number], media: Map<string, Media>) {
  if (!shot.approved) return undefined;
  return media.get(shot.videoId ?? "") ?? media.get(shot.pictureId ?? "");
}

function captions(shot: EditorScene["shots"][number], offset: number) {
  const validLines = shot.dialogue.filter((line) => line.startMs >= 0 && line.endMs > line.startMs && line.endMs <= shot.durationMs);
  const boundaries = [...new Set(validLines.flatMap((line) => [line.startMs, line.endMs]))].sort((a, b) => a - b);
  const clips: Clip[] = [];
  for (let i = 0; i < boundaries.length - 1; ++i) {
    const time = boundaries[i];
    const text = validLines
      .filter(({ startMs, endMs }) => time >= startMs && time < endMs)
      .map((line) => line.text.trim())
      .join("\n")
      .trim();
    if (text) {
      const caption = createClip("C1", offset + time, boundaries[i + 1] - time, null, text);
      clips.push({ ...caption, shotId: shot.id });
    }
  }
  return clips;
}

export function assembleStoryboard(scenes: EditorScene[], media: Map<string, Media>, missingLabel = (title: string) => `Missing footage: ${title}`) {
  const result = emptyComposition();
  let cursor = 0;
  let skippedShots = 0;
  let skippedAudio = 0;
  let lipSyncMismatches = 0;
  let missingMs = 0;
  const audioEnds = [0, 0, 0, 0];

  for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
    const scene = scenes[sceneIndex]!;
    const sceneTrans = sceneIndex > 0 ? resolveSceneTransitionIn(scene) : { kind: "none" as TransitionKind, durationMs: 0, audioPreLapMs: 0 };
    let placedFirstShotInScene = false;

    if (scene.shots.length > 0 && result.markers.length < 200) {
      result.markers.push({
        id: crypto.randomUUID(),
        timeMs: cursor,
        label: scene.title.slice(0, 60),
        color: sceneIndex % 2 === 0 ? "#8ec4a0" : "#dfbe78",
      });
    }

    for (const shot of scene.shots) {
      if (shot.durationMs <= 0) {
        skippedShots += 1;
        continue;
      }
      const picture = shotMedia(shot, media);
      if (!picture) {
        skippedShots += 1;
        continue;
      }
      const contactTrimMs = shot.contactShotLead && picture.type === "video" && (picture.durationMs ?? 0) > 2500 ? 2000 : 0;
      const availableDuration = picture.durationMs ? Math.max(0, picture.durationMs - contactTrimMs) : shot.durationMs;
      const length = Math.min(shot.durationMs, availableDuration);
      if (length <= 0) {
        skippedShots += 1;
        continue;
      }

      const visual = createClip("V1", cursor, length, picture.id);
      if (contactTrimMs > 0) visual.sourceMs = contactTrimMs;
      if (shot.adaptiveFps === "on_twos") visual.fpsEffect = "on_twos";
      const applyTransition = !placedFirstShotInScene && sceneTrans.kind !== "none" && sceneTrans.durationMs > 0;
      const clampedTransMs = applyTransition ? Math.min(sceneTrans.durationMs, Math.floor(length / 2)) : 0;

      const embedded = new Set(picture.embeddedAudioIds ?? []);
      const hasSeparateDialogue = shot.dialogue.some((line) => line.audioId && !embedded.has(line.audioId));
      const mismatchedLipSync = embedded.size > 0 && shot.dialogue.length > 0
        && ([...embedded].some((id) => !shot.dialogue.some((line) => line.audioId === id && line.startMs <= 100))
          || hasSeparateDialogue);
      if (mismatchedLipSync) lipSyncMismatches += 1;
      const fade = Math.min(80, Math.floor(length / 3));
      const audioKeyframes = picture.type === "video" && fade > 0 ? [
        { id: crypto.randomUUID(), timeMs: 0, gain: 0, easing: "linear" as const },
        { id: crypto.randomUUID(), timeMs: fade, gain: 1, easing: "linear" as const },
        { id: crypto.randomUUID(), timeMs: length - fade, gain: 1, easing: "linear" as const },
        { id: crypto.randomUUID(), timeMs: length, gain: 0, easing: "linear" as const },
      ] : visual.keyframes;
      result.clips.push({
        ...visual,
        muted: picture.type === "video" && (mismatchedLipSync || (hasSeparateDialogue && embedded.size === 0)),
        keyframes: audioKeyframes,
        shotId: shot.id,
        transitionIn: applyTransition && clampedTransMs > 0
          ? { kind: sceneTrans.kind, durationMs: clampedTransMs }
          : visual.transitionIn,
      });

      const remaining = shot.durationMs - length;
      const holdStill = media.get(shot.tailFrameAssetId ?? "");
      const holdMs = Math.min(remaining, MAX_AUTO_FREEZE_MS);
      if (holdMs > 0 && holdStill?.type === "image" && holdStill.parentAssetId === picture.id) {
        result.clips.push({ ...createClip("V1", cursor + length, holdMs, holdStill.id), shotId: shot.id });
      } else if (holdMs > 0 && picture.type === "video" && picture.durationMs) {
        result.clips.push({ ...createClip("V1", cursor + length, holdMs, picture.id),
          shotId: shot.id, freezeAtSourceMs: Math.max(0, picture.durationMs - 50), muted: true });
      }
      if (remaining > holdMs) {
        missingMs += remaining - holdMs;
        if (result.markers.length < 200) result.markers.push({
          id: crypto.randomUUID(), timeMs: cursor + length + holdMs,
          label: missingLabel(shot.title).slice(0, 80), color: "#d86c52",
        });
      }

      // Dialogue audio with J-Cut pre-lap support, smooth 80ms fades, and no abrupt mid-word clipping
      const preLapMs = !placedFirstShotInScene ? sceneTrans.audioPreLapMs : 0;
      const orderedDialogue = [...shot.dialogue].sort((a, b) => a.startMs - b.startMs);
      for (let lineIdx = 0; lineIdx < orderedDialogue.length; lineIdx += 1) {
        const line = orderedDialogue[lineIdx]!;
        if (!line.audioId) continue;
        if (mismatchedLipSync) { skippedAudio += 1; continue; }
        if (embedded.has(line.audioId)) continue;
        const source = media.get(line.audioId);
        const shift = lineIdx === 0 && preLapMs > 0 && isNarrator(line.speaker ?? "") ? Math.min(preLapMs, cursor) : 0;
        const start = Math.max(0, cursor + line.startMs - shift);
        const index = audioEnds.findIndex((end) => end <= start);
        if (index < 0 || !source?.durationMs || source.durationMs <= 0) {
          skippedAudio += 1;
          continue;
        }
        const scheduledSlot = line.endMs - line.startMs;
        const duration = source.durationMs;
        const nextNonOverlapping = orderedDialogue.slice(lineIdx + 1).find((next) => next.startMs >= line.endMs);
        if (source.type !== "audio" || scheduledSlot <= 0 || duration > scheduledSlot + 100
          || start + duration > cursor + shot.durationMs || line.startMs < 0
          || (nextNonOverlapping && start + duration > cursor + nextNonOverlapping.startMs)) {
          skippedAudio += 1;
          continue;
        }
        const voice = createClip(`A${index + 1}` as TrackId, start, duration, source.id);
        const fadeMs = Math.min(80, Math.floor(duration / 4));
        result.clips.push({
          ...voice,
          shotId: shot.id,
          fadeInMs: fadeMs,
          fadeOutMs: fadeMs,
        });
        audioEnds[index] = start + duration;
      }

      result.clips.push(...captions(shot, cursor));
      placedFirstShotInScene = true;
      cursor += shot.durationMs;
    }
  }
  if (missingMs > 0 && result.clips.every((clip) => clip.startMs + clip.durationMs < cursor)) result.plannedEndMs = cursor;
  return { result, skippedShots, skippedAudio, missingMs, lipSyncMismatches };
}

/**
 * Non-destructively syncs C1 captions from Storyboard dialogue aligned to existing shot clips
 * on the timeline without altering any V1-V4, A1-A4, or T1-T2 edits.
 */
export function syncCaptionsFromDialogue(
  composition: Composition,
  scenes: readonly EditorScene[],
): { composition: Composition; addedCount: number } {
  const c1Locked = composition.tracks.some((t) => t.id === "C1" && t.locked);
  if (c1Locked) return { composition, addedCount: 0 };

  const shotMap = new Map<string, EditorScene["shots"][number]>();
  for (const scene of scenes) {
    for (const shot of scene.shots) {
      shotMap.set(shot.id, shot);
    }
  }

  const shotStartMs = new Map<string, number>();
  for (const clip of composition.clips) {
    if (!clip.shotId || !clip.trackId.startsWith("V")) continue;
    const prev = shotStartMs.get(clip.shotId);
    if (prev === undefined || clip.startMs < prev) {
      shotStartMs.set(clip.shotId, clip.startMs);
    }
  }

  const generated: Clip[] = [];
  let fallbackCursor = 0;
  for (const scene of scenes) {
    for (const shot of scene.shots) {
      const offset = shotStartMs.get(shot.id) ?? fallbackCursor;
      generated.push(...captions(shot, offset));
      fallbackCursor += shot.durationMs;
    }
  }
  if (!generated.length) return { composition, addedCount: 0 };

  const sampleStyle = composition.clips.find((clip) => clip.trackId === "C1")?.textStyle;
  const nonCaption = composition.clips.filter((clip) => clip.trackId !== "C1");
  const sorted = generated.sort((a, b) => a.startMs - b.startMs);
  const placed: Clip[] = [];
  let cursor = 0;
  for (const clip of sorted) {
    const startMs = Math.max(cursor, clip.startMs);
    const nextClip: Clip = {
      ...clip,
      startMs,
      textStyle: sampleStyle ? { ...sampleStyle } : clip.textStyle,
    };
    placed.push(nextClip);
    cursor = startMs + nextClip.durationMs;
  }
  return {
    composition: { ...composition, clips: [...nonCaption, ...placed] },
    addedCount: placed.length,
  };
}
