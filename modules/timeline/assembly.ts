import { createClip, emptyComposition, type Clip, type Composition, type Source, type TimeRange, type TrackId } from "./composition";

export type Media = Source & { name: string; mock: boolean };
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
