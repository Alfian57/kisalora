import { z } from "zod";

export const stageLandmarkKinds = [
  "structure",
  "prop",
  "doorway",
  "nature",
  "furniture",
  "light",
] as const;
export type StageLandmarkKind = (typeof stageLandmarkKinds)[number];

export const actorPostures = [
  "standing",
  "kneeling",
  "sitting",
  "crouching",
  "prone",
  "walking",
  "running",
] as const;
export type ActorPosture = (typeof actorPostures)[number];

export const stageLandmarkSchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  kind: z.enum(stageLandmarkKinds).default("structure"),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  width: z.number().min(1).max(60).default(8),
  depth: z.number().min(1).max(60).default(8),
  height: z.number().min(0.5).max(50).default(3),
  blocksCamera: z.boolean().default(false),
  color: z.string().trim().max(16).optional(),
});
export type StageLandmark = z.infer<typeof stageLandmarkSchema>;

export const stagePathSchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  points: z.array(z.strictObject({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).min(2).max(20),
  width: z.number().min(1).max(30).default(4),
});
export type StagePath = z.infer<typeof stagePathSchema>;

export const spatialAxisLineSchema = z.strictObject({
  x1: z.number().min(0).max(100),
  y1: z.number().min(0).max(100),
  x2: z.number().min(0).max(100),
  y2: z.number().min(0).max(100),
});
export type SpatialAxisLine = z.infer<typeof spatialAxisLineSchema>;

export const spatialStageSchema = z.strictObject({
  widthMeters: z.number().min(2).max(500).default(30),
  depthMeters: z.number().min(2).max(500).default(30),
  landmarks: z.array(stageLandmarkSchema).max(32).default([]),
  paths: z.array(stagePathSchema).max(8).default([]),
  defaultAxisSide: z.enum(["left", "right"]).default("left"),
  axisLine: spatialAxisLineSchema.optional(),
  notes: z.string().trim().max(600).optional(),
});
export type SpatialStageLayout = z.infer<typeof spatialStageSchema>;

export const stageActorPlacementSchema = z.strictObject({
  characterVersionId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(80),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  facingDeg: z.number().min(0).max(360).default(0),
  posture: z.enum(actorPostures).optional(),
  satchelSide: z.enum(["left", "right", "none"]).optional(),
  destinationLandmarkId: z.string().trim().max(64).nullable().optional(),
  lookAtActorName: z.string().trim().max(80).nullable().optional(),
  frameRegion: z.enum(["frame-left", "frame-center", "frame-right"]).optional(),
});
export type StageActorPlacement = z.infer<typeof stageActorPlacementSchema>;

export const shotSpatialBlockingSchema = z.strictObject({
  cameraX: z.number().min(0).max(100),
  cameraY: z.number().min(0).max(100),
  targetX: z.number().min(0).max(100),
  targetY: z.number().min(0).max(100),
  fovDeg: z.number().min(15).max(120).default(50),
  axisSide: z.enum(["left", "right"]).optional(),
  allowCameraLook: z.boolean().optional(),
  cameraMove: z.strictObject({
    dx: z.number().min(-100).max(100),
    dy: z.number().min(-100).max(100),
  }).optional(),
  actors: z.array(stageActorPlacementSchema).max(8).default([]),
});
export type ShotSpatialBlocking = z.infer<typeof shotSpatialBlockingSchema>;

export type VisibleLandmarkResult = {
  id: string;
  name: string;
  framePosition: "frame-left" | "frame-center" | "frame-right";
  depthBand: "foreground" | "midground" | "background";
  distance: number;
};

export type OffScreenLandmarkResult = {
  id: string;
  name: string;
  reason: "behind_camera" | "outside_left" | "outside_right";
};

export type OcclusionFinding = {
  occluderId: string;
  occluderName: string;
  actorName: string;
};

export type AnatomicalScreenHint = {
  actorName: string;
  anatomicalSide: "left" | "right";
  screenSide: "frame-left" | "frame-right" | "centered";
  facingCamera: "toward" | "away" | "profile-left" | "profile-right";
  directive: string;
  promptContradiction?: string;
};

export type DestinationDirectionFinding = {
  actorName: string;
  destinationName: string;
  expectedScreenDirection: "frame-left" | "frame-right" | "into-background" | "toward-camera";
  facingAligned: boolean;
  reason: string;
};

export type EyelineFinding = {
  actorName: string;
  targetName: string;
  expectedGaze: "off-screen-left" | "off-screen-right" | "into-background" | "toward-camera";
  aligned: boolean;
  directive: string;
  promptContradiction?: string;
};

export type RegionalActorBinding = {
  actorName: string;
  region: "frame-left" | "frame-center" | "frame-right";
};

export type SpatialShotAnalysis = {
  visibleLandmarks: VisibleLandmarkResult[];
  offScreenLandmarks: OffScreenLandmarkResult[];
  promptMentionsOffScreen: string[];
  occlusionRisks: OcclusionFinding[];
  anatomicalHints: AnatomicalScreenHint[];
  anatomyMismatches: AnatomicalScreenHint[];
  destinationRisks: DestinationDirectionFinding[];
  eyelineHints: EyelineFinding[];
  eyelineMismatches: EyelineFinding[];
  regionalBindings: RegionalActorBinding[];
  computedAxisSide: "left" | "right" | null;
  promptDirectives: string;
};

function norm2(x: number, y: number): { x: number; y: number; len: number } {
  const len = Math.hypot(x, y);
  if (len < 1e-6) return { x: 0, y: -1, len: 0 };
  return { x: x / len, y: y / len, len };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function promptMentionsName(promptText: string, name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.length < 3 || !promptText.trim()) return false;
  const pattern = new RegExp(`\\b${escapeRegExp(clean)}\\b`, "i");
  if (!pattern.test(promptText)) return false;
  // Ignore explicit negative mentions ("not visible", "off-screen", "behind camera", "without <name>")
  const negPattern = new RegExp(
    `(?:no|not|without|off[- ]?screen|behind camera|must not appear|hidden|tidak terlihat|di belakang kamera)[^.\\n]{0,45}\\b${escapeRegExp(clean)}\\b|\\b${escapeRegExp(clean)}\\b[^.\\n]{0,35}(?:off[- ]?screen|behind camera|out of frame|not visible|tidak terlihat)`,
    "i",
  );
  return !negPattern.test(promptText);
}

/**
 * Resolves the 180-degree stage axis line from explicit `stage.axisLine`,
 * primary `stage.paths[0]`, or first two landmarks.
 */
export function resolveStageAxisLine(stage: SpatialStageLayout): SpatialAxisLine | null {
  if (stage.axisLine) return stage.axisLine;
  const primaryPath = stage.paths?.[0];
  if (primaryPath && primaryPath.points.length >= 2) {
    const first = primaryPath.points[0]!;
    const last = primaryPath.points[primaryPath.points.length - 1]!;
    if (Math.hypot(last.x - first.x, last.y - first.y) > 1) {
      return { x1: first.x, y1: first.y, x2: last.x, y2: last.y };
    }
  }
  const landmarks = stage.landmarks ?? [];
  if (landmarks.length >= 2) {
    const a = landmarks[0]!;
    const b = landmarks[1]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 1) {
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    }
  }
  return null;
}

/**
 * Computes which side ("left" | "right") of the stage's 180° axis line the camera sits on.
 */
export function computeCameraAxisSide(
  stage: SpatialStageLayout,
  blocking: ShotSpatialBlocking,
): "left" | "right" | null {
  if (blocking.axisSide) return blocking.axisSide;
  const line = resolveStageAxisLine(stage);
  if (!line) return null;
  const ax = line.x2 - line.x1;
  const ay = line.y2 - line.y1;
  const cx = blocking.cameraX - line.x1;
  const cy = blocking.cameraY - line.y1;
  const cross = ax * cy - ay * cx;
  if (Math.abs(cross) < 1e-3) return stage.defaultAxisSide;
  return cross > 0 ? "right" : "left";
}

/**
 * Returns true if consecutive shots in the same location cross the 180° camera axis line.
 */
export function checkAxisLineCrossed(
  stage: SpatialStageLayout | undefined | null,
  priorBlocking: ShotSpatialBlocking | undefined | null,
  currentBlocking: ShotSpatialBlocking | undefined | null,
): { crossed: boolean; beforeSide?: "left" | "right"; afterSide?: "left" | "right" } {
  if (!stage || !priorBlocking || !currentBlocking) return { crossed: false };
  const beforeSide = computeCameraAxisSide(stage, priorBlocking);
  const afterSide = computeCameraAxisSide(stage, currentBlocking);
  if (!beforeSide || !afterSide) return { crossed: false };
  return {
    crossed: beforeSide !== afterSide,
    beforeSide,
    afterSide,
  };
}

/**
 * Deterministic 2D/3D frustum, foreground occlusion, anatomical left/right,
 * and destination vector evaluator for a shot placed inside a location's SpatialStageLayout.
 */
export function analyzeSpatialShot(
  stage: SpatialStageLayout,
  blocking: ShotSpatialBlocking,
  promptText = "",
): SpatialShotAnalysis {
  const forward = norm2(blocking.targetX - blocking.cameraX, blocking.targetY - blocking.cameraY);
  const targetDist = Math.max(1, forward.len);
  // In 2D top-down canvas coordinates (+X right, +Y down), screen-right is (-Fy, Fx)
  const right = { x: -forward.y, y: forward.x };
  const halfFovRad = ((blocking.fovDeg ?? 50) / 2) * (Math.PI / 180);

  const visibleLandmarks: VisibleLandmarkResult[] = [];
  const offScreenLandmarks: OffScreenLandmarkResult[] = [];
  const promptMentionsOffScreen: string[] = [];

  for (const lm of stage.landmarks) {
    const vx = lm.x - blocking.cameraX;
    const vy = lm.y - blocking.cameraY;
    const dist = Math.hypot(vx, vy);
    const forwardDist = vx * forward.x + vy * forward.y;
    const rightDist = vx * right.x + vy * right.y;
    const radius = Math.max(lm.width, lm.depth) / 2;
    const angularMargin = dist > 0.5 ? Math.min(0.35, Math.atan2(radius, dist)) : 0;

    if (forwardDist <= 0.5) {
      offScreenLandmarks.push({ id: lm.id, name: lm.name, reason: "behind_camera" });
      if (promptMentionsName(promptText, lm.name)) {
        promptMentionsOffScreen.push(lm.name);
      }
      continue;
    }

    const angleRad = Math.atan2(rightDist, forwardDist);
    if (Math.abs(angleRad) > halfFovRad + angularMargin) {
      offScreenLandmarks.push({
        id: lm.id,
        name: lm.name,
        reason: angleRad < 0 ? "outside_left" : "outside_right",
      });
      if (promptMentionsName(promptText, lm.name)) {
        promptMentionsOffScreen.push(lm.name);
      }
      continue;
    }

    const normX = halfFovRad > 1e-4 ? angleRad / halfFovRad : 0;
    const framePosition: VisibleLandmarkResult["framePosition"] =
      normX < -0.28 ? "frame-left" : normX > 0.28 ? "frame-right" : "frame-center";
    const depthBand: VisibleLandmarkResult["depthBand"] =
      forwardDist < targetDist * 0.72
        ? "foreground"
        : forwardDist > targetDist * 1.32
          ? "background"
          : "midground";

    visibleLandmarks.push({
      id: lm.id,
      name: lm.name,
      framePosition,
      depthBand,
      distance: Number(dist.toFixed(1)),
    });
  }

  // Foreground occlusion check for blocksCamera landmarks against camera -> actor rays
  const occlusionRisks: OcclusionFinding[] = [];
  const blockingLandmarks = stage.landmarks.filter((lm) => lm.blocksCamera);
  for (const actor of blocking.actors) {
    const rayX = actor.x - blocking.cameraX;
    const rayY = actor.y - blocking.cameraY;
    const rayLen = Math.hypot(rayX, rayY);
    if (rayLen < 1) continue;
    const ux = rayX / rayLen;
    const uy = rayY / rayLen;

    for (const blocker of blockingLandmarks) {
      const bx = blocker.x - blocking.cameraX;
      const by = blocker.y - blocking.cameraY;
      const proj = bx * ux + by * uy;
      const radius = Math.max(blocker.width, blocker.depth) / 2;
      if (proj <= 0.5 || proj >= rayLen - 0.5) continue;
      const perp = Math.abs(bx * (-uy) + by * ux);
      if (perp <= radius + 1.2) {
        occlusionRisks.push({
          occluderId: blocker.id,
          occluderName: blocker.name,
          actorName: actor.name,
        });
      }
    }
  }

  // Anatomical left/right -> screen-space frame-left/frame-right hints & prompt contradiction check
  const anatomicalHints: AnatomicalScreenHint[] = [];
  const anatomyMismatches: AnatomicalScreenHint[] = [];
  const lowerPrompt = promptText.toLowerCase();

  for (const actor of blocking.actors) {
    if (!actor.satchelSide || actor.satchelSide === "none") continue;
    const rad = (actor.facingDeg * Math.PI) / 180;
    const afx = Math.cos(rad);
    const afy = Math.sin(rad);
    // Actor's anatomical right in canvas (+X right, +Y down) is (-afy, afx); anatomical left is (afy, -afx)
    const sideVec = actor.satchelSide === "right" ? { x: -afy, y: afx } : { x: afy, y: -afx };
    const dotScreenRight = sideVec.x * right.x + sideVec.y * right.y;
    const screenSide: AnatomicalScreenHint["screenSide"] =
      dotScreenRight > 0.25 ? "frame-right" : dotScreenRight < -0.25 ? "frame-left" : "centered";

    const dotCamForward = afx * forward.x + afy * forward.y;
    const dotCamRight = afx * right.x + afy * right.y;
    const facingCamera: AnatomicalScreenHint["facingCamera"] =
      dotCamForward < -0.45
        ? "toward"
        : dotCamForward > 0.45
          ? "away"
          : dotCamRight >= 0
            ? "profile-right"
            : "profile-left";

    const directive = `${actor.name}'s anatomical ${actor.satchelSide} side/satchel appears on ${screenSide} (facing ${facingCamera} relative to camera)`;
    let promptContradiction: string | undefined;

    if (screenSide === "frame-left" && /\b(?:satchel|bag|strap|sling|tas|selempang)\b[^.\n]{0,40}\b(?:frame[- ]?right|right side of frame|sisi kanan layar)\b/i.test(lowerPrompt)) {
      promptContradiction = `Prompt places satchel on frame-right, but ${actor.name}'s anatomical ${actor.satchelSide} side appears on frame-left.`;
    } else if (screenSide === "frame-right" && /\b(?:satchel|bag|strap|sling|tas|selempang)\b[^.\n]{0,40}\b(?:frame[- ]?left|left side of frame|sisi kiri layar)\b/i.test(lowerPrompt)) {
      promptContradiction = `Prompt places satchel on frame-left, but ${actor.name}'s anatomical ${actor.satchelSide} side appears on frame-right.`;
    } else if (actor.satchelSide === "right" && /\b(?:satchel|bag|strap|sling|tas|selempang)\b[^.\n]{0,35}\b(?:left shoulder|left hip|bahu kiri|pinggul kiri)\b/i.test(lowerPrompt)) {
      promptContradiction = `Character lock has satchel on anatomical right, but prompt specifies left shoulder/hip.`;
    } else if (actor.satchelSide === "left" && /\b(?:satchel|bag|strap|sling|tas|selempang)\b[^.\n]{0,35}\b(?:right shoulder|right hip|bahu kanan|pinggul kanan)\b/i.test(lowerPrompt)) {
      promptContradiction = `Character lock has satchel on anatomical left, but prompt specifies right shoulder/hip.`;
    }

    const hint: AnatomicalScreenHint = {
      actorName: actor.name,
      anatomicalSide: actor.satchelSide,
      screenSide,
      facingCamera,
      directive,
      promptContradiction,
    };
    anatomicalHints.push(hint);
    if (promptContradiction) anatomyMismatches.push(hint);
  }

  // Destination vector validation (prevents walking toward wrong landmark/direction)
  const destinationRisks: DestinationDirectionFinding[] = [];
  const landmarksById = new Map(stage.landmarks.map((l) => [l.id, l]));
  for (const actor of blocking.actors) {
    if (!actor.destinationLandmarkId) continue;
    const dest = landmarksById.get(actor.destinationLandmarkId);
    if (!dest) continue;
    const dir = norm2(dest.x - actor.x, dest.y - actor.y);
    if (dir.len < 0.5) continue;
    const rad = (actor.facingDeg * Math.PI) / 180;
    const afx = Math.cos(rad);
    const afy = Math.sin(rad);
    const alignment = afx * dir.x + afy * dir.y;
    const dotRight = dir.x * right.x + dir.y * right.y;
    const dotForward = dir.x * forward.x + dir.y * forward.y;
    const expectedScreenDirection: DestinationDirectionFinding["expectedScreenDirection"] =
      Math.abs(dotRight) >= Math.abs(dotForward)
        ? dotRight >= 0
          ? "frame-right"
          : "frame-left"
        : dotForward >= 0
          ? "into-background"
          : "toward-camera";

    if (alignment < 0.25) {
      destinationRisks.push({
        actorName: actor.name,
        destinationName: dest.name,
        expectedScreenDirection,
        facingAligned: false,
        reason: `${actor.name} is facing away from destination "${dest.name}" (expected travel toward ${expectedScreenDirection}).`,
      });
    } else if (
      (expectedScreenDirection === "frame-right" && /\b(?:walks?|moves?|heads?|runs?|berjalan|bergerak)\b[^.\n]{0,35}\b(?:left|frame[- ]?left|ke kiri)\b/i.test(lowerPrompt))
      || (expectedScreenDirection === "frame-left" && /\b(?:walks?|moves?|heads?|runs?|berjalan|bergerak)\b[^.\n]{0,35}\b(?:right|frame[- ]?right|ke kanan)\b/i.test(lowerPrompt))
    ) {
      destinationRisks.push({
        actorName: actor.name,
        destinationName: dest.name,
        expectedScreenDirection,
        facingAligned: true,
        reason: `Prompt movement contradicts stage direction to "${dest.name}" (should travel toward ${expectedScreenDirection}).`,
      });
    }
  }

  // Multi-character regional screen-space binding (prevents attribute bleed between 2+ cast members)
  const regionalBindings: RegionalActorBinding[] = [];
  for (const actor of blocking.actors) {
    let region: RegionalActorBinding["region"] | undefined = actor.frameRegion;
    if (!region) {
      const vx = actor.x - blocking.cameraX;
      const vy = actor.y - blocking.cameraY;
      const fwd = vx * forward.x + vy * forward.y;
      if (fwd > 0.5) {
        const lat = vx * right.x + vy * right.y;
        const normLat = lat / Math.max(1, fwd * Math.tan(((blocking.fovDeg ?? 50) * Math.PI) / 360));
        region = normLat < -0.22 ? "frame-left" : normLat > 0.22 ? "frame-right" : "frame-center";
      } else {
        region = "frame-center";
      }
    }
    regionalBindings.push({ actorName: actor.name, region });
  }

  // Shot-Reverse-Shot Eyeline Vector Matching (lookAtActorName -> off-screen-left / off-screen-right gaze)
  const eyelineHints: EyelineFinding[] = [];
  const eyelineMismatches: EyelineFinding[] = [];
  const actorsByLower = new Map(blocking.actors.map((a) => [a.name.trim().toLowerCase(), a]));
  for (const actor of blocking.actors) {
    if (!actor.lookAtActorName?.trim()) continue;
    const target = actorsByLower.get(actor.lookAtActorName.trim().toLowerCase());
    if (!target || target === actor) continue;
    const dir = norm2(target.x - actor.x, target.y - actor.y);
    if (dir.len < 0.5) continue;
    const dotRight = dir.x * right.x + dir.y * right.y;
    const dotForward = dir.x * forward.x + dir.y * forward.y;
    const expectedGaze: EyelineFinding["expectedGaze"] =
      Math.abs(dotRight) >= Math.abs(dotForward) * 0.7
        ? dotRight >= 0
          ? "off-screen-right"
          : "off-screen-left"
        : dotForward >= 0
          ? "into-background"
          : "toward-camera";
    const rad = (actor.facingDeg * Math.PI) / 180;
    const aligned = Math.cos(rad) * dir.x + Math.sin(rad) * dir.y >= 0.25;
    const gazePhrase = expectedGaze.replace(/-/g, " ");
    const directive = `${actor.name} gazes ${gazePhrase} at eye level toward ${target.name} (never look into camera lens)`;
    let promptContradiction: string | undefined;
    if (expectedGaze === "off-screen-right" && /\b(?:looks?|gazes?|glances?|menatap|melihat)\b[^.\n]{0,35}\b(?:left|frame[- ]?left|off[- ]?screen left|ke kiri)\b/i.test(lowerPrompt)) {
      promptContradiction = `Eyeline mismatch: prompt directs ${actor.name} to look left, but ${target.name} is positioned toward frame-right.`;
    } else if (expectedGaze === "off-screen-left" && /\b(?:looks?|gazes?|glances?|menatap|melihat)\b[^.\n]{0,35}\b(?:right|frame[- ]?right|off[- ]?screen right|ke kanan)\b/i.test(lowerPrompt)) {
      promptContradiction = `Eyeline mismatch: prompt directs ${actor.name} to look right, but ${target.name} is positioned toward frame-left.`;
    } else if (!aligned) {
      promptContradiction = `${actor.name} is facing away from gaze target ${target.name} on the spatial map.`;
    }
    const finding: EyelineFinding = {
      actorName: actor.name,
      targetName: target.name,
      expectedGaze,
      aligned,
      directive,
      promptContradiction,
    };
    eyelineHints.push(finding);
    if (promptContradiction) eyelineMismatches.push(finding);
  }

  const computedAxisSide = computeCameraAxisSide(stage, blocking);
  const promptDirectives = buildSpatialPromptDirectives({
    visibleLandmarks,
    offScreenLandmarks,
    anatomicalHints,
    eyelineHints,
    regionalBindings,
  });

  return {
    visibleLandmarks,
    offScreenLandmarks,
    promptMentionsOffScreen,
    occlusionRisks,
    anatomicalHints,
    anatomyMismatches,
    destinationRisks,
    eyelineHints,
    eyelineMismatches,
    regionalBindings,
    computedAxisSide,
    promptDirectives,
  };
}

/**
 * Checks Shot-Reverse-Shot eyeline reciprocity between consecutive dialogue shots:
 * If Actor A looks off-screen-right at Actor B in Shot 1, Actor B should look off-screen-left at Actor A in Shot 2.
 */
export function checkShotReverseShotEyeline(
  priorAnalysis: Pick<SpatialShotAnalysis, "eyelineHints"> | null | undefined,
  currentAnalysis: Pick<SpatialShotAnalysis, "eyelineHints"> | null | undefined,
): { mismatched: boolean; detail?: string } {
  if (!priorAnalysis?.eyelineHints.length || !currentAnalysis?.eyelineHints.length) {
    return { mismatched: false };
  }
  for (const prev of priorAnalysis.eyelineHints) {
    for (const cur of currentAnalysis.eyelineHints) {
      const reciprocalPair =
        prev.actorName.toLowerCase() === cur.targetName.toLowerCase()
        && prev.targetName.toLowerCase() === cur.actorName.toLowerCase();
      if (!reciprocalPair) continue;
      if (
        (prev.expectedGaze === "off-screen-right" && cur.expectedGaze === "off-screen-right")
        || (prev.expectedGaze === "off-screen-left" && cur.expectedGaze === "off-screen-left")
      ) {
        return {
          mismatched: true,
          detail: `Shot-Reverse-Shot eyeline mismatch: both ${prev.actorName} and ${cur.actorName} gaze ${cur.expectedGaze} instead of across opposite sides of frame.`,
        };
      }
    }
  }
  return { mismatched: false };
}

export function buildSpatialPromptDirectives(input: {
  visibleLandmarks: VisibleLandmarkResult[];
  offScreenLandmarks: OffScreenLandmarkResult[];
  anatomicalHints: AnatomicalScreenHint[];
  eyelineHints?: EyelineFinding[];
  regionalBindings?: RegionalActorBinding[];
}): string {
  const parts: string[] = [];
  if (input.regionalBindings && input.regionalBindings.length >= 2) {
    const mapStr = input.regionalBindings
      .slice(0, 4)
      .map((b) => `${b.region} = ${b.actorName}`)
      .join(", ");
    parts.push(`Multi-character regional separation: ${mapStr} (STRICT attribute boundary; never swap outfits, faces, or hairstyles between subjects).`);
  }
  if (input.visibleLandmarks.length > 0) {
    const items = input.visibleLandmarks
      .slice(0, 6)
      .map((l) => `${l.name} (${l.framePosition}, ${l.depthBand})`)
      .join("; ");
    parts.push(`Spatial stage framing — VISIBLE landmarks: ${items}.`);
  }
  if (input.offScreenLandmarks.length > 0) {
    const hidden = input.offScreenLandmarks
      .slice(0, 6)
      .map((l) => l.name)
      .join(", ");
    parts.push(`OFF-SCREEN / BEHIND CAMERA (MUST NOT APPEAR in frame): ${hidden}.`);
  }
  if (input.anatomicalHints.length > 0) {
    parts.push(
      `Anatomical alignment: ${input.anatomicalHints.slice(0, 3).map((h) => h.directive).join("; ")}.`,
    );
  }
  if (input.eyelineHints && input.eyelineHints.length > 0) {
    parts.push(
      `Eyeline match: ${input.eyelineHints.slice(0, 2).map((e) => e.directive).join("; ")}.`,
    );
  }
  return parts.join(" ");
}
