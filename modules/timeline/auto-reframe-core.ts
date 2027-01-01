import type { Composition, TimelineAspectRatio } from "./composition";

export type FocalPointHint = {
  /** Normalized focal X in [0..1] (0 = left edge, 0.5 = center, 1 = right edge) */
  focalX: number;
  /** Normalized focal Y in [0..1] (0 = top edge, 0.5 = center, 1 = bottom edge) */
  focalY: number;
};

/**
 * Pure 0-credit Smart Auto-Reframe Engine (16:9 <-> 9:16 / 1:1 / 4:5):
 * Refits timeline aspect ratio and shifts V1 clip `x`/`scale` dynamically so detected faces
 * (`keyframeQaSummary.faceBox2d`) or spatial actors stay centered inside the vertical/social safe zone.
 */
export function applyAutoReframeComposition(
  composition: Composition,
  targetAspect: TimelineAspectRatio,
  focalByShotId: ReadonlyMap<string, FocalPointHint>,
): { composition: Composition; reframedCount: number } {
  const [tw, th] = targetAspect.split(":").map(Number);
  const targetRatio = tw! / th!;
  const [sw, sh] = composition.aspectRatio.split(":").map(Number);
  const sourceRatio = sw! / sh!;

  let reframedCount = 0;
  const clips = composition.clips.map((clip) => {
    if (clip.trackId !== "V1" || !clip.assetId || clip.isAdjustmentLayer) return clip;
    const focal = clip.shotId ? focalByShotId.get(clip.shotId) : undefined;
    // Scale to fill target vertical/horizontal canvas cleanly without black letterbox bars
    const fillScale = sourceRatio > targetRatio
      ? Math.min(2.4, Math.max(1, Number((sourceRatio / targetRatio).toFixed(3))))
      : 1;
    // Shift horizontal center toward focal face/subject while clamping inside bounds
    const maxPanX = Math.max(0, (fillScale - 1) / (2 * fillScale));
    const desiredShiftX = focal ? (0.5 - focal.focalX) * fillScale : 0;
    const clampedX = Number(Math.max(-maxPanX, Math.min(maxPanX, desiredShiftX)).toFixed(3));
    reframedCount += 1;
    return {
      ...clip,
      scale: fillScale,
      x: clampedX,
      y: focal && targetRatio < 1 ? Number(Math.max(-0.12, Math.min(0.12, (0.42 - focal.focalY) * 0.4)).toFixed(3)) : clip.y,
    };
  });

  return {
    composition: {
      ...composition,
      aspectRatio: targetAspect,
      clips,
    },
    reframedCount,
  };
}
