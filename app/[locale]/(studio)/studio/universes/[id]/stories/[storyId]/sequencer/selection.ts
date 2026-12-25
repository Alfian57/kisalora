import type { Clip, Composition, TrackId } from "@/modules/timeline/composition";
import { endMs, locked, onTrack } from "@/modules/timeline/editing";

export type SelectionState = {
  ids: ReadonlySet<string>;
  primary: string | null;
};

export function singleSelection(id: string | null): SelectionState {
  return { ids: id ? new Set([id]) : new Set(), primary: id };
}

export function toggleSelection(current: SelectionState, clip: Clip): SelectionState {
  const next = new Set(current.ids);
  if (next.has(clip.id)) {
    next.delete(clip.id);
    const remaining = [...next];
    return { ids: next, primary: current.primary === clip.id ? (remaining.at(-1) ?? null) : current.primary };
  }
  next.add(clip.id);
  return { ids: next, primary: clip.id };
}

export function rangeSelection(data: Composition, current: SelectionState, target: Clip): SelectionState {
  const anchor = data.clips.find((clip) => clip.id === current.primary);
  if (!anchor || anchor.trackId !== target.trackId) {
    const next = new Set(current.ids);
    next.add(target.id);
    return { ids: next, primary: target.id };
  }
  const lane = onTrack(data, target.trackId);
  const from = lane.findIndex((clip) => clip.id === anchor.id);
  const to = lane.findIndex((clip) => clip.id === target.id);
  if (from < 0 || to < 0) return singleSelection(target.id);
  const [start, end] = from < to ? [from, to] : [to, from];
  const next = new Set(current.ids);
  for (let i = start; i <= end; ++i) next.add(lane[i].id);
  return { ids: next, primary: target.id };
}

export function allUnlockedSelection(data: Composition): SelectionState {
  const unlocked = data.clips.filter((clip) => !locked(data, clip.trackId));
  return {
    ids: new Set(unlocked.map((clip) => clip.id)),
    primary: unlocked[0]?.id ?? null,
  };
}

export function pruneSelection(data: Composition, current: SelectionState): SelectionState {
  const existing = new Set(data.clips.map((clip) => clip.id));
  const ids = new Set([...current.ids].filter((id) => existing.has(id)));
  const primary = current.primary && ids.has(current.primary) ? current.primary : ([...ids][0] ?? null);
  return { ids, primary };
}

export function marqueeSelection(
  data: Composition,
  tracks: readonly TrackId[],
  startMs: number,
  endTimeMs: number,
): SelectionState {
  const trackSet = new Set(tracks);
  const lo = Math.min(startMs, endTimeMs);
  const hi = Math.max(startMs, endTimeMs);
  const matched = data.clips.filter((clip) =>
    trackSet.has(clip.trackId) && !locked(data, clip.trackId) && clip.startMs < hi && endMs(clip) > lo);
  return {
    ids: new Set(matched.map((clip) => clip.id)),
    primary: matched[0]?.id ?? null,
  };
}
