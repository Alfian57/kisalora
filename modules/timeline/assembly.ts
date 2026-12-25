import { createClip, emptyComposition, type Clip, type Composition, type Source, type TimeRange, type TrackId } from "./composition";

export type Media = Source & { name: string; mock: boolean; width?: number | null; height?: number | null };
export type EditorScene = {
  id: string; title: string;
  shots: {
    id: string; title: string; durationMs: number; approved: boolean; videoId?: string | null; pictureId?: string | null;
    dialogue: { text: string; audioId: string | null; startMs: number; endMs: number }[];
  }[];
};

export function sceneRange(scene: EditorScene, composition: Composition): TimeRange | null {
  const ids = new Set(scene.shots.map((shot) => shot.id));
  const clips = composition.clips.filter((clip) => clip.shotId && ids.has(clip.shotId));
  if (!clips.length) return null;
  return { startMs: Math.min(...clips.map((clip) => clip.startMs)), endMs: Math.max(...clips.map((clip) => clip.startMs + clip.durationMs)) };
}

export function shotMedia(shot: EditorScene["shots"][number], media: Map<string, Media>) {
  if (!shot.approved) return undefined;
  return media.get(shot.videoId ?? "") ?? media.get(shot.pictureId ?? "");
}

// Split overlapping dialogue at cue boundaries so every line remains visible
// for its own interval on the single subtitle track.
function captions(shot: EditorScene["shots"][number], offset: number) {
  const boundaries = [...new Set(shot.dialogue.flatMap((line) => [line.startMs, line.endMs]))].sort((a, b) => a - b);
  const clips: Clip[] = [];
  for (let i = 0; i < boundaries.length - 1; ++i) {
    const time = boundaries[i];
    const text = shot.dialogue.filter(({ startMs, endMs }) => time >= startMs && time < endMs)
      .map((line) => line.text.trim()).join("\n").trim();
    if (text) {
      const caption = createClip("C1", offset + time, boundaries[i + 1] - time, null, text);
      clips.push({ ...caption, shotId: shot.id });
    }
  }
  return clips;
}

export function assembleStoryboard(scenes: EditorScene[], media: Map<string, Media>) {
  const result = emptyComposition();
  let cursor = 0;
  let skippedShots = 0;
  let skippedAudio = 0;
  let missingMs = 0;
  const audioEnds = [0, 0, 0, 0];
  for (const shot of scenes.flatMap((scene) => scene.shots)) {
    if (shot.durationMs <= 0) {
      skippedShots++;
      continue;
    }
    const picture = shotMedia(shot, media);
    if (!picture) {
      skippedShots++;
      continue;
    }
    const length = Math.min(shot.durationMs, picture.durationMs ?? shot.durationMs);
    if (length <= 0) {
      skippedShots++;
      continue;
    }
    const visual = createClip("V1", cursor, length, picture.id);
    result.clips.push({ ...visual, shotId: shot.id });
    const remaining = shot.durationMs - length;
    const still = media.get(shot.pictureId ?? "");
    if (remaining > 0 && still) {
      result.clips.push({ ...createClip("V1", cursor + length, remaining, still.id), shotId: shot.id });
    } else missingMs += Math.max(0, remaining);
    for (const line of shot.dialogue) {
      if (!line.audioId) continue;
      const source = media.get(line.audioId);
      const start = cursor + line.startMs;
      const index = audioEnds.findIndex((end) => end <= start);
      if (index < 0 || !source?.durationMs || source.durationMs <= 0) {
        skippedAudio++;
        continue;
      }
      const duration = Math.min(line.endMs - line.startMs, source.durationMs);
      if (duration <= 0) {
        skippedAudio++;
        continue;
      }
      const voice = createClip(`A${index + 1}` as TrackId, start, duration, source.id);
      result.clips.push({ ...voice, shotId: shot.id });
      audioEnds[index] = start + duration;
    }
    result.clips.push(...captions(shot, cursor));
    cursor += shot.durationMs;
  }
  return { result, skippedShots, skippedAudio, missingMs };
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

  // Locate each shot's earliest visual clip start on the timeline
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

  // Ensure strict non-overlap on C1 while preserving existing style if C1 had one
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
