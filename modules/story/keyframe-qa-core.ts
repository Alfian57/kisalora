import type { KeyframeQaSummary } from "./production";
import type { SpatialShotAnalysis } from "./spatial-math";

export const KEYFRAME_QA_CHECK_CODES = [
  "facial_identity_lock",
  "wardrobe_consistency",
  "anti_spoiler_prop_lock",
  "anatomical_left_right",
  "spatial_landmark_accuracy",
  "foreground_clearance",
  "posture_and_scale",
  "lighting_and_palette",
  "anatomy_and_hands",
  "video_readiness_composition",
] as const;

export type KeyframeQaCheckCode = (typeof KEYFRAME_QA_CHECK_CODES)[number];
export type KeyframeQaStatus = "pass" | "warn" | "fail" | "manual_review";

export type KeyframeQaCheckItem = {
  code: KeyframeQaCheckCode;
  label: string;
  status: KeyframeQaStatus;
  detail: string;
  suggestedFix?: string;
};

export type KeyframeQaReport = {
  shotId: string;
  assetId: string;
  mode: "deterministic" | "vision";
  checkedAt: string;
  score: number;
  passedCount: number;
  totalChecks: number;
  verdict: "pass" | "warn" | "fail";
  faceBox2d: [number, number, number, number] | null;
  postEditNotice: string | null;
  checks: KeyframeQaCheckItem[];
  summary: KeyframeQaSummary;
};

export const KEYFRAME_QA_LABELS: Record<KeyframeQaCheckCode, string> = {
  facial_identity_lock: "1. Facial Identity Lock",
  wardrobe_consistency: "2. Wardrobe & Color Consistency",
  anti_spoiler_prop_lock: "3. Anti-Spoiler Prop Lock",
  anatomical_left_right: "4. Anatomical Left/Right & Satchel Side",
  spatial_landmark_accuracy: "5. Spatial Landmark Accuracy (Visible vs Off-Screen)",
  foreground_clearance: "6. Foreground Occlusion Clearance",
  posture_and_scale: "7. Posture & Relative Scale Lock",
  lighting_and_palette: "8. Motivated Lighting & Palette",
  anatomy_and_hands: "9. Anatomy, Hands & Artifacts",
  video_readiness_composition: "10. Video-Readiness Composition",
};

export function summarizeKeyframeQaChecks(
  assetId: string,
  mode: "deterministic" | "vision",
  checks: KeyframeQaCheckItem[],
  faceBox2d: [number, number, number, number] | null,
  checkedAt = new Date().toISOString(),
): {
  score: number;
  passedCount: number;
  totalChecks: number;
  verdict: "pass" | "warn" | "fail";
  summary: KeyframeQaSummary;
} {
  const totalChecks = checks.length || 10;
  let points = 0;
  let passedCount = 0;
  let hasFail = false;
  let hasWarn = false;
  const failedCodes: string[] = [];

  for (const item of checks) {
    if (item.status === "pass") {
      points += 10;
      passedCount += 1;
    } else if (item.status === "manual_review") {
      points += 7;
    } else if (item.status === "warn") {
      points += 5;
      hasWarn = true;
      failedCodes.push(item.code);
    } else {
      hasFail = true;
      failedCodes.push(item.code);
    }
  }

  const score = Math.max(0, Math.min(100, Math.round((points / (totalChecks * 10)) * 100)));
  const verdict: "pass" | "warn" | "fail" = hasFail ? "fail" : hasWarn ? "warn" : "pass";

  return {
    score,
    passedCount,
    totalChecks,
    verdict,
    summary: {
      assetId,
      checkedAt,
      mode,
      passedCount,
      totalChecks,
      score,
      verdict,
      faceBox2d,
      failedCodes: failedCodes.slice(0, 10),
    },
  };
}

/**
 * Pure 0-credit deterministic 10-Point Pre-Flight Keyframe QA evaluator.
 * Combines Sharp image statistics, spatial frustum math, posture/scale continuity,
 * anti-spoiler state variant checks, and video-readiness heuristics.
 */
export function evaluateKeyframeQaDeterministic(input: {
  shotId: string;
  assetId: string;
  width: number;
  height: number;
  paletteScore: number | null;
  lightingScore: number | null;
  sharpnessMetric: number;
  hasFaceOnlyRef: boolean;
  hasApprovedRefs: boolean;
  excludedAccessories: string[];
  promptText: string;
  hiddenPropExtractionRisk: boolean;
  locationConflict: { conflict: boolean; before?: string; after?: string };
  postureDrift: { drifted: boolean; before?: string; after?: string };
  spatialAnalysis: SpatialShotAnalysis | null;
  isPostEditAsset: boolean;
}): KeyframeQaReport {
  const checks: KeyframeQaCheckItem[] = [];
  const lowerPrompt = input.promptText.toLowerCase();

  // 1. Facial Identity Lock
  if (input.sharpnessMetric < 14) {
    checks.push({
      code: "facial_identity_lock",
      label: KEYFRAME_QA_LABELS.facial_identity_lock,
      status: "warn",
      detail: `Low keyframe edge detail/contrast (${input.sharpnessMetric.toFixed(1)}); face may soften during I2V.`,
      suggestedFix: "Run Zero-Drift Face-Detailer Patch anchored to the character's Face-Only reference.",
    });
  } else if (!input.hasFaceOnlyRef) {
    checks.push({
      code: "facial_identity_lock",
      label: KEYFRAME_QA_LABELS.facial_identity_lock,
      status: "manual_review",
      detail: "Sharpness looks healthy, but character has no Face-Only slot bound for automated identity locking.",
      suggestedFix: "Extract a 0-credit Face-Only portrait on the Character page or run Vision QA.",
    });
  } else {
    checks.push({
      code: "facial_identity_lock",
      label: KEYFRAME_QA_LABELS.facial_identity_lock,
      status: "pass",
      detail: "Keyframe detail sharpness is solid and Face-Only reference is bound.",
    });
  }

  // 2. Wardrobe Consistency
  if (input.paletteScore !== null && input.paletteScore < 60) {
    checks.push({
      code: "wardrobe_consistency",
      label: KEYFRAME_QA_LABELS.wardrobe_consistency,
      status: "warn",
      detail: `Palette alignment against canonical references is low (${input.paletteScore}/100).`,
      suggestedFix: "Lock Universe Image Engine or regenerate with Master Sheet + Style Anchor.",
    });
  } else if (!input.hasApprovedRefs) {
    checks.push({
      code: "wardrobe_consistency",
      label: KEYFRAME_QA_LABELS.wardrobe_consistency,
      status: "manual_review",
      detail: "No approved character/location reference linked to benchmark wardrobe palette.",
    });
  } else {
    checks.push({
      code: "wardrobe_consistency",
      label: KEYFRAME_QA_LABELS.wardrobe_consistency,
      status: "pass",
      detail: `Palette consistency aligned (${input.paletteScore ?? 85}/100).`,
    });
  }

  // 3. Anti-Spoiler Prop Lock
  const leakedSpoilers = input.excludedAccessories.filter((acc) => {
    const clean = acc.trim().toLowerCase();
    if (!clean) return false;
    return lowerPrompt.includes(clean) && !lowerPrompt.includes(`no ${clean}`) && !lowerPrompt.includes(`without ${clean}`);
  });
  if (leakedSpoilers.length > 0) {
    checks.push({
      code: "anti_spoiler_prop_lock",
      label: KEYFRAME_QA_LABELS.anti_spoiler_prop_lock,
      status: "fail",
      detail: `Excluded spoiler accessory mentioned in shot prompt: ${leakedSpoilers.join(", ")}.`,
      suggestedFix: "Remove spoiler prop from prompt and use Mask Inpaint to erase any leaked artifact.",
    });
  } else {
    checks.push({
      code: "anti_spoiler_prop_lock",
      label: KEYFRAME_QA_LABELS.anti_spoiler_prop_lock,
      status: "pass",
      detail: input.excludedAccessories.length > 0
        ? `Active state variant excludes: ${input.excludedAccessories.join(", ")} (no prompt leak detected).`
        : "No spoiler exclusions active for this scene.",
    });
  }

  // 4. Anatomical Left/Right
  if (input.spatialAnalysis && input.spatialAnalysis.anatomyMismatches.length > 0) {
    const m = input.spatialAnalysis.anatomyMismatches[0]!;
    checks.push({
      code: "anatomical_left_right",
      label: KEYFRAME_QA_LABELS.anatomical_left_right,
      status: "fail",
      detail: m.promptContradiction ?? m.directive,
      suggestedFix: `Align satchel/strap placement to ${m.screenSide} (${m.directive}).`,
    });
  } else if (input.isPostEditAsset) {
    checks.push({
      code: "anatomical_left_right",
      label: KEYFRAME_QA_LABELS.anatomical_left_right,
      status: "manual_review",
      detail: "Post-edit asset detected — double-check that satchel/strap side did not flip during inpaint or pose edit.",
      suggestedFix: "Enable Vision QA or visually confirm anatomical shoulder side before generating video.",
    });
  } else {
    checks.push({
      code: "anatomical_left_right",
      label: KEYFRAME_QA_LABELS.anatomical_left_right,
      status: "pass",
      detail: input.spatialAnalysis?.anatomicalHints[0]?.directive ?? "No anatomical left/right contradiction detected.",
    });
  }

  // 5. Spatial Landmark Accuracy
  if (input.spatialAnalysis && input.spatialAnalysis.promptMentionsOffScreen.length > 0) {
    checks.push({
      code: "spatial_landmark_accuracy",
      label: KEYFRAME_QA_LABELS.spatial_landmark_accuracy,
      status: "fail",
      detail: `Off-screen/behind-camera landmark referenced as visible: ${input.spatialAnalysis.promptMentionsOffScreen.join(", ")}.`,
      suggestedFix: "Remove off-screen landmarks from reverse-angle shot prompt and regenerate keyframe.",
    });
  } else if (input.locationConflict.conflict) {
    checks.push({
      code: "spatial_landmark_accuracy",
      label: KEYFRAME_QA_LABELS.spatial_landmark_accuracy,
      status: "warn",
      detail: `Location detail conflict (${input.locationConflict.before} vs ${input.locationConflict.after}).`,
      suggestedFix: "Reconcile shot prompt with canonical Location Bible.",
    });
  } else {
    checks.push({
      code: "spatial_landmark_accuracy",
      label: KEYFRAME_QA_LABELS.spatial_landmark_accuracy,
      status: "pass",
      detail: input.spatialAnalysis
        ? `${input.spatialAnalysis.visibleLandmarks.length} visible landmark(s), ${input.spatialAnalysis.offScreenLandmarks.length} off-screen cleanly excluded.`
        : "No location landmark contradiction detected.",
    });
  }

  // 6. Foreground Occlusion Clearance
  if (input.spatialAnalysis && input.spatialAnalysis.occlusionRisks.length > 0) {
    const occ = input.spatialAnalysis.occlusionRisks[0]!;
    checks.push({
      code: "foreground_clearance",
      label: KEYFRAME_QA_LABELS.foreground_clearance,
      status: "warn",
      detail: `"${occ.occluderName}" lies directly between camera and ${occ.actorName}.`,
      suggestedFix: "Shift camera position slightly on the 2D Spatial Stage to clear the sightline.",
    });
  } else {
    checks.push({
      code: "foreground_clearance",
      label: KEYFRAME_QA_LABELS.foreground_clearance,
      status: "pass",
      detail: "Camera-to-subject sightline is clear of blocking stage landmarks.",
    });
  }

  // 7. Posture & Scale Lock
  if (input.postureDrift.drifted) {
    checks.push({
      code: "posture_and_scale",
      label: KEYFRAME_QA_LABELS.posture_and_scale,
      status: "warn",
      detail: `Posture jumps from ${input.postureDrift.before} to ${input.postureDrift.after} without an explicit transition.`,
      suggestedFix: "Set matching characterPosture or add a transition beat (e.g. stands up / kneels down).",
    });
  } else {
    checks.push({
      code: "posture_and_scale",
      label: KEYFRAME_QA_LABELS.posture_and_scale,
      status: "pass",
      detail: "Character posture and scale continuity consistent with prior beat.",
    });
  }

  // 8. Motivated Lighting & Palette
  if (input.lightingScore !== null && input.lightingScore < 60) {
    checks.push({
      code: "lighting_and_palette",
      label: KEYFRAME_QA_LABELS.lighting_and_palette,
      status: "warn",
      detail: `Luminance/contrast diverges from scene reference (${input.lightingScore}/100).`,
      suggestedFix: "Apply 0-credit Reference Color Match in Sequencer or lock motivated lighting cues.",
    });
  } else {
    checks.push({
      code: "lighting_and_palette",
      label: KEYFRAME_QA_LABELS.lighting_and_palette,
      status: "pass",
      detail: `Lighting exposure & contrast balanced (${input.lightingScore ?? 85}/100).`,
    });
  }

  // 9. Anatomy & Hands
  checks.push({
    code: "anatomy_and_hands",
    label: KEYFRAME_QA_LABELS.anatomy_and_hands,
    status: "manual_review",
    detail: "Deterministic pass cannot count fingers or micro-artifacts; run 1024px Vision QA or inspect at 100% zoom.",
    suggestedFix: "Use Localized Mask Inpaint (Zero-Drift) to repair any warped fingers.",
  });

  // 10. Video-Readiness Composition
  const aspect = input.width / Math.max(1, input.height);
  const ratioOff = Math.abs(aspect - 16 / 9) > 0.25 && Math.abs(aspect - 9 / 16) > 0.25;
  if (input.hiddenPropExtractionRisk) {
    checks.push({
      code: "video_readiness_composition",
      label: KEYFRAME_QA_LABELS.video_readiness_composition,
      status: "warn",
      detail: "Prompt pulls a hidden prop out of a bag/pocket — high risk of hand/prop morphing during video gen.",
      suggestedFix: "Use 1-Click Auto Bridge Start Frame with the prop visibly held in hand.",
    });
  } else if (ratioOff || input.width < 640) {
    checks.push({
      code: "video_readiness_composition",
      label: KEYFRAME_QA_LABELS.video_readiness_composition,
      status: "warn",
      detail: `Keyframe resolution/aspect (${input.width}×${input.height}) may crop or soften in 16:9 video models.`,
      suggestedFix: "Generate a 16:9 2K keyframe or use 16:9 Telephoto Crop.",
    });
  } else {
    checks.push({
      code: "video_readiness_composition",
      label: KEYFRAME_QA_LABELS.video_readiness_composition,
      status: "pass",
      detail: `Clean ${input.width}×${input.height} video-ready framing with no hidden-prop trap.`,
    });
  }

  const checkedAt = new Date().toISOString();
  const { score, passedCount, totalChecks, verdict, summary } = summarizeKeyframeQaChecks(
    input.assetId,
    "deterministic",
    checks,
    null,
    checkedAt,
  );

  return {
    shotId: input.shotId,
    assetId: input.assetId,
    mode: "deterministic",
    checkedAt,
    score,
    passedCount,
    totalChecks,
    verdict,
    faceBox2d: null,
    postEditNotice: input.isPostEditAsset
      ? "Post-edit verification active: confirm satchel side, collar spoiler lock, and face patch edge seam."
      : null,
    checks,
    summary,
  };
}
