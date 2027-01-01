import type { Clip, Composition, TimelineMarker } from "./composition";
import { durationMs as totalDurationMs, sourceSpanMs } from "./composition";

export type BeatGridOptions = {
  bpm: number;
  beatsPerBar?: 2 | 4 | 8;
  offsetMs?: number;
  snapV1Cuts?: boolean;
};

const BEAT_MARKER_PATTERN = /^Bar \d+ \(\d+ BPM\)$/;

function clampFades(clip: Clip, durationMs: number): Pick<Clip, "fadeInMs" | "fadeOutMs"> {
  const total = clip.fadeInMs + clip.fadeOutMs;
  if (total <= durationMs) return { fadeInMs: clip.fadeInMs, fadeOutMs: clip.fadeOutMs };
  if (total <= 0) return { fadeInMs: 0, fadeOutMs: 0 };
  const ratio = durationMs / total;
  const fadeInMs = Math.max(0, Math.floor(clip.fadeInMs * ratio));
  const fadeOutMs = Math.max(0, Math.min(clip.fadeOutMs, durationMs - fadeInMs));
  return { fadeInMs, fadeOutMs };
}

/**
 * Generates structural musical bar markers (every N beats) across the timeline so editors
 * cut on musical downbeats/bars rather than erratic onset-only noise. Pure 0-credit math.
 */
export function generateBarBeatMarkers(
  timelineDurationMs: number,
  bpm: number,
  beatsPerBar: 2 | 4 | 8 = 4,
  offsetMs = 0,
  maxMarkers = 160,
): TimelineMarker[] {
  const clampedBpm = Math.max(40, Math.min(240, Math.round(bpm)));
  const clampedOffset = Math.max(0, Math.round(offsetMs));
  if (timelineDurationMs <= clampedOffset || maxMarkers <= 0) return [];

  const barMs = (60_000 / clampedBpm) * beatsPerBar;
  if (barMs < 250) return [];

  const markers: TimelineMarker[] = [];
  let barNumber = 1;
  for (let t = clampedOffset; t < timelineDurationMs && markers.length < maxMarkers; t += barMs) {
    markers.push({
      id: crypto.randomUUID(),
      timeMs: Math.round(t),
      label: `Bar ${barNumber} (${clampedBpm} BPM)`,
      color: "#c8a45c",
    });
    barNumber += 1;
  }
  return markers;
}

/**
 * Applies structural musical bar markers to a composition and optionally snaps V1 cut boundaries
 * to the nearest bar downbeat while preserving asset source-duration limits and ripple continuity.
 */
export function applyBeatGridToComposition(
  composition: Composition,
  options: BeatGridOptions,
  assetDurationById?: ReadonlyMap<string, number>,
): { composition: Composition; markersAdded: number; v1CutsSnapped: number } {
  const totalMs = totalDurationMs(composition);
  if (totalMs <= 0) {
    return { composition, markersAdded: 0, v1CutsSnapped: 0 };
  }

  const clampedBpm = Math.max(40, Math.min(240, Math.round(options.bpm)));
  const beatsPerBar = options.beatsPerBar ?? 4;
  const offsetMs = Math.max(0, Math.round(options.offsetMs ?? 0));
  const barMs = (60_000 / clampedBpm) * beatsPerBar;

  let clips = composition.clips.map((c) => ({ ...c }));
  let v1CutsSnapped = 0;

  if (options.snapV1Cuts && barMs >= 250) {
    const v1 = clips
      .filter((c) => c.trackId === "V1" && !c.disabled)
      .sort((a, b) => a.startMs - b.startMs);

    const updatedV1 = new Map<string, Clip>();
    let cursor = v1[0]?.startMs ?? 0;

    for (let i = 0; i < v1.length; i += 1) {
      const clip = v1[i]!;
      const startMs = i === 0 ? clip.startMs : cursor;
      const rawEnd = startMs + clip.durationMs;
      let nextDuration = clip.durationMs;

      // Snap outgoing cut to nearest musical bar boundary when within 45% of one bar
      if (rawEnd > offsetMs) {
        const barIndex = Math.max(1, Math.round((rawEnd - offsetMs) / barMs));
        const targetEnd = Math.round(offsetMs + barIndex * barMs);
        const delta = Math.abs(targetEnd - rawEnd);
        const candidateDuration = targetEnd - startMs;

        if (delta >= 40 && delta <= barMs * 0.45 && candidateDuration >= 600) {
          const assetDur = clip.assetId ? assetDurationById?.get(clip.assetId) : undefined;
          const neededSourceSpan = sourceSpanMs({ ...clip, durationMs: candidateDuration });
          if (assetDur === undefined || clip.sourceMs + neededSourceSpan <= assetDur) {
            nextDuration = candidateDuration;
            v1CutsSnapped += 1;
          }
        }
      }

      updatedV1.set(clip.id, {
        ...clip,
        startMs,
        durationMs: nextDuration,
        ...clampFades(clip, nextDuration),
      });
      cursor = startMs + nextDuration;
    }

    clips = clips.map((c) => updatedV1.get(c.id) ?? c);
  }

  const nextTotalMs = totalDurationMs({ ...composition, clips });
  const preservedMarkers = composition.markers.filter((m) => !BEAT_MARKER_PATTERN.test(m.label));
  const capacity = Math.max(0, 200 - preservedMarkers.length);
  const beatMarkers = generateBarBeatMarkers(nextTotalMs, clampedBpm, beatsPerBar, offsetMs, capacity);

  return {
    composition: {
      ...composition,
      clips,
      markers: [...preservedMarkers, ...beatMarkers].sort((a, b) => a.timeMs - b.timeMs),
    },
    markersAdded: beatMarkers.length,
    v1CutsSnapped,
  };
}
