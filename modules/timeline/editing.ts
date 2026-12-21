import { FPS, MAX_DURATION_MS, sliceClip, type Clip, type Composition, type Source, type TrackId } from "./composition";

export const frameAt = (ms: number) => Math.round(ms * FPS / 1000);
export const frameTime = (index: number) => Math.round(index * 1000 / FPS);
export const endMs = (clip: Clip) => clip.startMs + clip.durationMs;
export const clamp = (number: number, min: number, max: number) => Math.min(max, Math.max(min, number));

export function timecode(ms: number, frames = true) {
  const index = frameAt(ms);
  const seconds = Math.floor(index / FPS);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  if (frames) parts.push(index % FPS);
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

export function locked(data: Composition, trackId: TrackId) {
  return data.tracks.some((track) => track.id === trackId && track.locked);
}

export function onTrack(data: Composition, trackId: TrackId) {
  return data.clips.filter((clip) => clip.trackId === trackId).sort((a, b) => a.startMs - b.startMs);
}

export function appendAt(data: Composition, trackId: TrackId) {
  const last = onTrack(data, trackId).at(-1);
  return last ? endMs(last) : 0;
}

export function fits(data: Composition, next: Clip, source?: Source) {
  return !locked(data, next.trackId)
    && next.startMs >= 0 && next.durationMs > 0 && next.sourceMs >= 0 && endMs(next) <= MAX_DURATION_MS
    && next.sourceMs + next.durationMs <= (source?.durationMs ?? MAX_DURATION_MS)
    && !data.clips.some((clip) => clip.id !== next.id && next.trackId === clip.trackId
      && next.startMs < endMs(clip) && endMs(next) > clip.startMs);
}

export function replaceClip(data: Composition, clip: Clip): Composition {
  return { ...data, clips: data.clips.map((item) => item.id === clip.id ? clip : item) };
}

export function split(data: Composition, clip: Clip, at: number) {
  if (locked(data, clip.trackId) || at <= clip.startMs || at >= endMs(clip)) return data;
  const offset = at - clip.startMs;
  const right = { ...sliceClip(clip, offset, clip.durationMs), id: crypto.randomUUID() };
  const left = sliceClip(clip, 0, offset);
  return { ...data, clips: [...replaceClip(data, left).clips, right] };
}

export function remove(data: Composition, clip: Clip, ripple = false): Composition {
  if (locked(data, clip.trackId)) return data;
  const clips = data.clips.filter((item) => item.id !== clip.id).map((item) =>
    ripple && item.trackId === clip.trackId && item.startMs > clip.startMs
      ? { ...item, startMs: item.startMs - clip.durationMs } : item);
  return { ...data, clips };
}

// Insert at the indicated position, opening room only where a collision occurs.
export function insert(data: Composition, clip: Clip): Composition {
  if (locked(data, clip.trackId)) return data;
  const clips = data.clips.filter((item) => item.trackId !== clip.trackId);
  let start = clip.startMs;
  let end = start + clip.durationMs;
  for (const item of onTrack(data, clip.trackId)) {
    if (item.startMs < start) {
      clips.push(item);
      start = Math.max(endMs(item), start);
      end = start + clip.durationMs;
    } else {
      const placed = { ...item, startMs: Math.max(end, item.startMs) };
      clips.push(placed);
      end = endMs(placed);
    }
  }
  return { ...data, clips: [...clips, { ...clip, startMs: start }] };
}

export function reorder(data: Composition, clip: Clip, direction: -1 | 1): Composition {
  if (locked(data, clip.trackId)) return data;
  const track = onTrack(data, clip.trackId);
  const other = track[track.findIndex((item) => item.id === clip.id) + direction];
  if (!other) return data;
  const [left, right] = direction === -1 ? [other, clip] : [clip, other];
  const swapped = replaceClip(data, { ...right, startMs: left.startMs });
  return replaceClip(swapped, { ...left, startMs: endMs(right) - left.durationMs });
}

export function snapTime(data: Composition, at: number, threshold: number, cursor: number, ignore?: string, length = 0) {
  const points = [cursor, 0];
  for (const clip of data.clips) {
    if (clip.id !== ignore) points.push(clip.startMs, endMs(clip));
  }
  let delta = threshold + 1;
  for (const point of points) {
    if (Math.abs(point - at) < Math.abs(delta)) delta = point - at;
    if (Math.abs(point - at - length) < Math.abs(delta)) delta = point - at - length;
  }
  return Math.max(0, Math.abs(delta) <= threshold ? at + delta : at);
}

export function trim(clip: Clip, side: "left" | "right", at: number, source?: Source): Clip {
  const minLength = Math.min(clip.durationMs, frameTime(1));
  if (side === "left") {
    const min = source?.durationMs ? Math.max(0, clip.startMs - clip.sourceMs) : 0;
    const startMs = clamp(at, min, endMs(clip) - minLength);
    const delta = startMs - clip.startMs;
    if (delta > 0) return sliceClip(clip, delta, clip.durationMs);
    return { ...clip, startMs, sourceMs: Math.max(0, clip.sourceMs + delta), durationMs: clip.durationMs - delta };
  }
  const max = (source?.durationMs ?? MAX_DURATION_MS) - clip.sourceMs;
  const durationMs = clamp(at - clip.startMs, minLength, max);
  return durationMs < clip.durationMs ? sliceClip(clip, 0, durationMs) : { ...clip, durationMs };
}
