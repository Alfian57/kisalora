import { extendSpeedCurve, hasActiveSpeedCurve, speedAtNormalized } from "./speed";
import {
  clipSourceTime, createClip, FPS, MAX_DURATION_MS, sliceClip, sourceSpanMs,
  type Clip, type Composition, type Source, type TrackId,
} from "./composition";

export const frameAt = (ms: number, fps: number = FPS) => Math.round(ms * fps / 1000);
export const frameTime = (index: number, fps: number = FPS) => Math.round(index * 1000 / fps);
export const endMs = (clip: Clip) => clip.startMs + clip.durationMs;
export const clamp = (number: number, min: number, max: number) =>
  Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;

export function timecode(ms: number, frames = true, fps: number = FPS) {
  const index = frameAt(ms, fps);
  const seconds = Math.floor(index / fps);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  if (frames) parts.push(index % fps);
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
    && next.sourceMs + sourceSpanMs(next) <= (source?.durationMs ?? MAX_DURATION_MS)
    && !data.clips.some((clip) => clip.id !== next.id && next.trackId === clip.trackId
      && next.startMs < endMs(clip) && endMs(next) > clip.startMs);
}

export function replaceClip(data: Composition, clip: Clip): Composition {
  return { ...data, clips: data.clips.map((item) => item.id === clip.id ? clip : item) };
}

export function split(data: Composition, clip: Clip, at: number) {
  if (locked(data, clip.trackId) || at <= clip.startMs || at >= endMs(clip)) return data;
  const offset = at - clip.startMs;
  const left = sliceClip(clip, 0, offset);
  const right = { ...sliceClip(clip, offset, clip.durationMs), id: crypto.randomUUID() };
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
  if (locked(data, clip.trackId) || !Number.isFinite(clip.startMs) || !Number.isFinite(clip.durationMs)) return data;
  const clips = data.clips.filter((item) => item.trackId !== clip.trackId);
  let start = Math.max(0, clip.startMs);
  let end = start + clip.durationMs;
  const placedOnTrack: Clip[] = [];
  for (const item of onTrack(data, clip.trackId)) {
    if (item.startMs < start) {
      placedOnTrack.push(item);
      start = Math.max(endMs(item), start);
      end = start + clip.durationMs;
    } else {
      const placed = { ...item, startMs: Math.max(end, item.startMs) };
      if (endMs(placed) > MAX_DURATION_MS) return data;
      placedOnTrack.push(placed);
      end = endMs(placed);
    }
  }
  if (!Number.isFinite(start) || start + clip.durationMs > MAX_DURATION_MS) return data;
  return { ...data, clips: [...clips, ...placedOnTrack, { ...clip, startMs: start }] };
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
  for (const marker of data.markers ?? []) {
    points.push(marker.timeMs);
  }
  if (data.loopRange) {
    points.push(data.loopRange.startMs, data.loopRange.endMs);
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
  const curved = hasActiveSpeedCurve(clip.speedCurve);
  const sourceEnd = clip.sourceMs + sourceSpanMs(clip);
  const sourceLimit = source?.durationMs ?? MAX_DURATION_MS;
  if (side === "left") {
    const startSpeed = curved ? speedAtNormalized(clip.speedCurve, 0) : clip.speed;
    const extra = Math.floor((clip.reversed ? sourceLimit - sourceEnd : clip.sourceMs) / startSpeed);
    const startMs = clamp(at, Math.max(0, clip.startMs - extra), endMs(clip) - minLength);
    const delta = startMs - clip.startMs;
    if (delta > 0) return sliceClip(clip, delta, clip.durationMs);
    const sourceMs = clip.reversed ? clip.sourceMs : Math.max(0, Math.round(clip.sourceMs + delta * startSpeed));
    return { ...clip, startMs, sourceMs, durationMs: clip.durationMs - delta, speedCurve: extendSpeedCurve(clip.speedCurve, clip.durationMs, -delta, 0) };
  }
  const endSpeed = curved ? speedAtNormalized(clip.speedCurve, 1) : clip.speed;
  const extra = Math.floor((clip.reversed ? clip.sourceMs : sourceLimit - sourceEnd) / endSpeed);
  const durationMs = clamp(at - clip.startMs, minLength, Math.max(minLength, clip.durationMs + extra));
  if (durationMs < clip.durationMs) return sliceClip(clip, 0, durationMs);
  const sourceMs = clip.reversed ? Math.max(0, Math.round(clip.sourceMs - (durationMs - clip.durationMs) * endSpeed)) : clip.sourceMs;
  return { ...clip, durationMs, sourceMs, speedCurve: extendSpeedCurve(clip.speedCurve, clip.durationMs, 0, durationMs - clip.durationMs) };
}

export function packTrack(data: Composition, trackId: TrackId): Composition {
  if (locked(data, trackId)) return data;
  let cursor = 0;
  const packed = new Map<string, number>();
  for (const clip of onTrack(data, trackId)) {
    packed.set(clip.id, cursor);
    cursor += clip.durationMs;
  }
  return {
    ...data,
    clips: data.clips.map((clip) => {
      const nextStart = packed.get(clip.id);
      return nextStart !== undefined && nextStart !== clip.startMs ? { ...clip, startMs: nextStart } : clip;
    }),
  };
}

export function trimToPlayhead(
  data: Composition,
  clip: Clip,
  side: "left" | "right",
  atMs: number,
  source?: Source,
  ripple = false,
): Composition {
  if (locked(data, clip.trackId) || atMs <= clip.startMs || atMs >= endMs(clip)) return data;
  const trimmed = trim(clip, side, atMs, source);
  if (trimmed.startMs === clip.startMs && trimmed.durationMs === clip.durationMs) return data;
  const delta = side === "left" ? trimmed.startMs - clip.startMs : clip.durationMs - trimmed.durationMs;
  const clips = data.clips.map((item) => {
    if (item.id === clip.id) {
      return ripple && side === "left" ? { ...trimmed, startMs: Math.max(0, trimmed.startMs - delta) } : trimmed;
    }
    if (ripple && item.trackId === clip.trackId && item.startMs > clip.startMs) {
      return { ...item, startMs: Math.max(0, item.startMs - delta) };
    }
    return item;
  });
  return { ...data, clips };
}

export function removeMany(data: Composition, ids: ReadonlySet<string>, ripple = false): Composition {
  const removed = data.clips.filter((clip) => ids.has(clip.id) && !locked(data, clip.trackId));
  if (!removed.length) return data;
  const removedIds = new Set(removed.map((clip) => clip.id));
  const byTrack = new Map<TrackId, Clip[]>();
  for (const clip of removed) {
    const list = byTrack.get(clip.trackId) ?? [];
    list.push(clip);
    byTrack.set(clip.trackId, list);
  }
  const clips = data.clips.filter((clip) => !removedIds.has(clip.id)).map((clip) => {
    if (!ripple) return clip;
    const removedOnTrack = byTrack.get(clip.trackId);
    if (!removedOnTrack?.length) return clip;
    const shift = removedOnTrack.reduce((sum, item) => sum + (item.startMs < clip.startMs ? item.durationMs : 0), 0);
    return shift ? { ...clip, startMs: Math.max(0, clip.startMs - shift) } : clip;
  });
  return { ...data, clips };
}

function cloneClipForDuplication(clip: Clip, startMs: number, groupIdMap: Map<string, string>): Clip {
  const cloned = structuredClone(clip);
  let nextGroupId: string | null = null;
  if (cloned.groupId) {
    let mapped = groupIdMap.get(cloned.groupId);
    if (!mapped) {
      mapped = crypto.randomUUID();
      groupIdMap.set(cloned.groupId, mapped);
    }
    nextGroupId = mapped;
  }
  return {
    ...cloned,
    id: crypto.randomUUID(),
    startMs,
    groupId: nextGroupId,
    keyframes: cloned.keyframes.map((kf) => ({ ...kf, id: crypto.randomUUID() })),
    effects: cloned.effects.map((fx) => ({ ...fx, id: crypto.randomUUID() })),
  };
}

export function duplicateMany(data: Composition, ids: ReadonlySet<string>): { data: Composition; created: Clip[] } {
  const selected = data.clips
    .filter((clip) => ids.has(clip.id) && !locked(data, clip.trackId))
    .sort((a, b) => a.startMs - b.startMs);
  if (!selected.length) return { data, created: [] };
  const minStart = Math.min(...selected.map((clip) => clip.startMs));
  const maxEnd = Math.max(...selected.map((clip) => endMs(clip)));
  const offset = maxEnd - minStart;
  const groupIdMap = new Map<string, string>();
  let next = data;
  const created: Clip[] = [];
  for (const clip of selected) {
    const startMs = clip.startMs + offset;
    if (startMs + clip.durationMs > MAX_DURATION_MS) continue;
    const copy = cloneClipForDuplication(clip, startMs, groupIdMap);
    next = insert(next, copy);
    const placed = next.clips.find((item) => item.id === copy.id);
    if (placed) created.push(placed);
  }
  return { data: next, created };
}

export function pasteClips(data: Composition, clipboard: readonly Clip[], atMs: number): { data: Composition; created: Clip[] } {
  if (!Number.isFinite(atMs)) return { data, created: [] };
  const unlocked = clipboard.filter((clip) => !locked(data, clip.trackId)).sort((a, b) => a.startMs - b.startMs);
  if (!unlocked.length) return { data, created: [] };
  const baseStart = Math.min(...unlocked.map((clip) => clip.startMs));
  const origin = Math.max(0, Math.round(atMs));
  const groupIdMap = new Map<string, string>();
  let next = data;
  const created: Clip[] = [];
  for (const clip of unlocked) {
    const startMs = origin + (clip.startMs - baseStart);
    if (startMs + clip.durationMs > MAX_DURATION_MS) continue;
    const copy = cloneClipForDuplication(clip, startMs, groupIdMap);
    next = insert(next, copy);
    const placed = next.clips.find((item) => item.id === copy.id);
    if (placed) created.push(placed);
  }
  return { data: next, created };
}

export function moveClips(
  data: Composition,
  clips: readonly Clip[],
  rawDeltaMs: number,
  targetTracks: ReadonlyMap<string, TrackId>,
  sources: ReadonlyMap<string, Source>,
): { clips: Clip[]; valid: boolean } {
  if (!clips.length) return { clips: [], valid: false };
  const minStart = Math.min(...clips.map((clip) => clip.startMs));
  const maxEnd = Math.max(...clips.map((clip) => endMs(clip)));
  const deltaMs = clamp(Math.round(rawDeltaMs), -minStart, MAX_DURATION_MS - maxEnd);
  const movedIds = new Set(clips.map((clip) => clip.id));
  const moved = clips.map((clip) => {
    const target = targetTracks.get(clip.id) ?? clip.trackId;
    const trackId = target[0] === clip.trackId[0] ? target : clip.trackId;
    return { ...clip, startMs: clip.startMs + deltaMs, trackId };
  });
  const staticClips = data.clips.filter((clip) => !movedIds.has(clip.id));
  const combined: Clip[] = [...staticClips];
  for (const clip of moved) {
    const source = clip.assetId ? sources.get(clip.assetId) : undefined;
    if (locked(data, clip.trackId) || clip.startMs < 0 || endMs(clip) > MAX_DURATION_MS) {
      return { clips: moved, valid: false };
    }
    if (source?.durationMs && clip.sourceMs + sourceSpanMs(clip) > source.durationMs) {
      return { clips: moved, valid: false };
    }
    if (combined.some((other) => other.trackId === clip.trackId && clip.startMs < endMs(other) && endMs(clip) > other.startMs)) {
      return { clips: moved, valid: false };
    }
    combined.push(clip);
  }
  return { clips: moved, valid: true };
}

export function applyClips(data: Composition, updated: readonly Clip[]): Composition {
  const byId = new Map(updated.map((clip) => [clip.id, clip]));
  return { ...data, clips: data.clips.map((clip) => byId.get(clip.id) ?? clip) };
}

export function clipAtPlayhead(data: Composition, timeMs: number, preferredTrack: TrackId = "V1"): Clip | undefined {
  const onPreferred = data.clips.find((clip) =>
    clip.trackId === preferredTrack && !locked(data, clip.trackId) && clip.startMs <= timeMs && endMs(clip) > timeMs);
  if (onPreferred) return onPreferred;
  return data.clips.find((clip) =>
    clip.trackId.startsWith("V") && !locked(data, clip.trackId) && clip.startMs <= timeMs && endMs(clip) > timeMs);
}

export function setClipSpeed(
  data: Composition,
  clip: Clip,
  rawSpeed: number,
  source?: Source,
  magnet = false,
): Composition | null {
  if (locked(data, clip.trackId) || !source || source.type === "image") return null;
  const speed = Number(clamp(rawSpeed, 0.25, 4).toFixed(2));
  const sourceLimit = (source.durationMs ?? MAX_DURATION_MS) - clip.sourceMs;
  const maxBySource = Math.max(1, Math.floor(sourceLimit / speed));
  const maxByTimeline = Math.max(1, MAX_DURATION_MS - clip.startMs);
  const desired = Math.max(Math.min(frameTime(1), maxBySource), Math.round(clip.durationMs * clip.speed / speed));
  let durationMs = clamp(desired, 1, Math.min(maxBySource, maxByTimeline));
  while (durationMs > 1 && clip.sourceMs + sourceSpanMs({ durationMs, speed }) > (source.durationMs ?? MAX_DURATION_MS)) {
    durationMs -= 1;
  }
  const fadeInMs = Math.min(clip.fadeInMs, durationMs);
  const fadeOutMs = Math.min(clip.fadeOutMs, Math.max(0, durationMs - fadeInMs));
  const updated: Clip = { ...clip, speed, durationMs, fadeInMs, fadeOutMs };
  if (fits(data, updated, source)) {
    const next = replaceClip(data, updated);
    return magnet && clip.trackId === "V1" ? packTrack(next, "V1") : next;
  }
  const without = remove(data, clip, false);
  const inserted = insert(without, updated);
  if (inserted.clips.some((item) => endMs(item) > MAX_DURATION_MS)) return null;
  return magnet && clip.trackId === "V1" ? packTrack(inserted, "V1") : inserted;
}

const audioTracks: readonly TrackId[] = ["A1", "A2", "A3", "A4"];

export function extractAudioClip(
  data: Composition,
  clip: Clip,
  source?: Source,
): { data: Composition; created: Clip } | null {
  if (!clip.trackId.startsWith("V") || !clip.assetId || source?.type !== "video" || locked(data, clip.trackId)) {
    return null;
  }
  for (const trackId of audioTracks) {
    if (locked(data, trackId)) continue;
    const candidate: Clip = {
      ...createClip(trackId, clip.startMs, clip.durationMs, clip.assetId),
      sourceMs: clip.sourceMs,
      speed: clip.speed,
      extractedAudio: true,
      gain: clip.gain,
      muted: false,
      fadeInMs: clip.fadeInMs,
      fadeOutMs: clip.fadeOutMs,
      startLevel: clip.startLevel,
      peakLevel: clip.peakLevel,
      endLevel: clip.endLevel,
      shotId: clip.shotId,
    };
    if (fits(data, candidate, source)) {
      const mutedVideo = replaceClip(data, { ...clip, muted: true });
      return { data: { ...mutedVideo, clips: [...mutedVideo.clips, candidate] }, created: candidate };
    }
  }
  return null;
}

/**
 * CapCut Freeze Frame: splits a video clip at playhead `atMs` and inserts a still-frame hold
 * (`freezeAtSourceMs`) of `holdDurationMs` (default 2000ms) right at the playhead.
 */
export function freezeFrameAtPlayhead(
  data: Composition,
  clip: Clip,
  atMs: number,
  holdDurationMs = 2000,
): { data: Composition; created: Clip } | null {
  if (!clip.trackId.startsWith("V") || !clip.assetId || clip.isAdjustmentLayer || locked(data, clip.trackId)) {
    return null;
  }
  if (atMs < clip.startMs || atMs > endMs(clip)) return null;
  const elapsed = Math.max(0, atMs - clip.startMs);
  const frozenSourceMs = Math.round(clipSourceTime(clip, elapsed));

  const safeHold = Math.max(300, Math.min(30_000, Math.round(holdDurationMs)));
  const freezeClip: Clip = {
    ...clip,
    id: crypto.randomUUID(),
    startMs: Math.round(atMs),
    durationMs: safeHold,
    sourceMs: frozenSourceMs,
    freezeAtSourceMs: frozenSourceMs,
    speed: 1,
    reversed: false,
    muted: true,
    fadeInMs: 0,
    fadeOutMs: 0,
    keyframes: [],
    transitionIn: { kind: "none", durationMs: 500 },
  };

  let working = data;
  if (atMs > clip.startMs && atMs < endMs(clip)) {
    working = split(working, clip, atMs);
  }
  const inserted = insert(working, freezeClip);
  const placed = inserted.clips.find((item) => item.id === freezeClip.id);
  if (!placed) return null;
  return { data: inserted, created: placed };
}

export function groupClips(data: Composition, ids: ReadonlySet<string>): Composition {
  if (ids.size < 2) return data;
  const groupId = crypto.randomUUID();
  return {
    ...data,
    clips: data.clips.map((clip) => (ids.has(clip.id) && !locked(data, clip.trackId) ? { ...clip, groupId } : clip)),
  };
}

export function ungroupClips(data: Composition, ids: ReadonlySet<string>): Composition {
  const targetGroups = new Set(
    data.clips.filter((clip) => ids.has(clip.id) && clip.groupId).map((clip) => clip.groupId as string),
  );
  if (!targetGroups.size) return data;
  return {
    ...data,
    clips: data.clips.map((clip) =>
      clip.groupId && targetGroups.has(clip.groupId) ? { ...clip, groupId: null } : clip),
  };
}

export function expandGroupedSelection(data: Composition, ids: ReadonlySet<string>): Set<string> {
  const groups = new Set(
    data.clips.filter((clip) => ids.has(clip.id) && clip.groupId).map((clip) => clip.groupId as string),
  );
  const next = new Set(ids);
  if (!groups.size) return next;
  for (const clip of data.clips) {
    if (clip.groupId && groups.has(clip.groupId)) next.add(clip.id);
  }
  return next;
}

export function toggleClipDisabled(data: Composition, ids: ReadonlySet<string>): Composition {
  const unlocked = data.clips.filter((clip) => ids.has(clip.id) && !locked(data, clip.trackId));
  if (!unlocked.length) return data;
  const nextDisabled = !unlocked.every((clip) => clip.disabled);
  return {
    ...data,
    clips: data.clips.map((clip) =>
      ids.has(clip.id) && !locked(data, clip.trackId) ? { ...clip, disabled: nextDisabled } : clip),
  };
}

export function applyCaptionStyleToAll(data: Composition, style: Clip["textStyle"]): Composition {
  if (locked(data, "C1")) return data;
  return {
    ...data,
    clips: data.clips.map((clip) => (clip.trackId === "C1" ? { ...clip, textStyle: { ...style } } : clip)),
  };
}

export function addMarker(
  data: Composition,
  timeMs: number,
  label = "",
  color = "#d6b56e",
): Composition {
  const existing = data.markers ?? [];
  if (existing.length >= 200) return data;
  const clampedTime = clamp(Math.round(timeMs), 0, MAX_DURATION_MS);
  if (existing.some((m) => Math.abs(m.timeMs - clampedTime) < 40)) return data;
  return {
    ...data,
    markers: [...existing, { id: crypto.randomUUID(), timeMs: clampedTime, label: label.trim().slice(0, 80), color }]
      .sort((a, b) => a.timeMs - b.timeMs),
  };
}

export function removeMarker(data: Composition, markerId: string): Composition {
  return {
    ...data,
    markers: (data.markers ?? []).filter((m) => m.id !== markerId),
  };
}

export function setLoopRange(
  data: Composition,
  range: { startMs: number; endMs: number } | null,
): Composition {
  if (!range) return { ...data, loopRange: null };
  const startMs = clamp(Math.round(range.startMs), 0, MAX_DURATION_MS - 34);
  const endMs = clamp(Math.round(range.endMs), startMs + 34, MAX_DURATION_MS);
  return { ...data, loopRange: { startMs, endMs } };
}

export function replaceCaptionsInRange(
  data: Composition,
  newCaptions: readonly Clip[],
  range?: { startMs: number; endMs: number } | null,
  replaceExisting = true,
): Composition {
  if (locked(data, "C1")) return data;
  const kept = data.clips.filter((clip) => {
    if (clip.trackId !== "C1") return true;
    if (!replaceExisting) return true;
    if (!range) return false;
    return endMs(clip) <= range.startMs || clip.startMs >= range.endMs;
  });
  let next: Composition = { ...data, clips: kept };
  for (const caption of newCaptions) {
    next = insert(next, caption);
  }
  return next;
}
