export const cameraAngleModes = ["auto", "manual"] as const;
export type CameraAngleMode = (typeof cameraAngleModes)[number];

export const cameraAnglePresets = [
  "eye_level",
  "low_angle",
  "high_angle",
  "birds_eye",
  "worms_eye",
  "dutch_angle",
  "over_the_shoulder",
  "pov",
  "close_up",
  "extreme_close_up",
  "medium_shot",
  "medium_close_up",
  "wide_shot",
  "extreme_wide",
  "establishing",
  "tracking_side",
  "two_shot",
] as const;
export type CameraAnglePreset = (typeof cameraAnglePresets)[number];

export const cameraMovementPresets = [
  "auto",
  "static",
  "dolly_in",
  "dolly_out",
  "pan_left",
  "pan_right",
  "tilt_up",
  "tilt_down",
  "tracking",
  "handheld",
  "crane_up",
  "orbit",
  "whip_pan",
  "zoom_push",
] as const;
export type CameraMovementPreset = (typeof cameraMovementPresets)[number];

export const cameraLensPresets = [
  "auto",
  "16mm_ultra_wide",
  "24mm_wide",
  "35mm_cinematic",
  "50mm_natural",
  "85mm_portrait",
  "135mm_telephoto",
] as const;
export type CameraLensPreset = (typeof cameraLensPresets)[number];

export type CameraAngleMeta = {
  code: CameraAnglePreset;
  labelEn: string;
  labelId: string;
  promptPhrase: string;
  preferredTurnaroundSlot: "front" | "back" | "sideLeft" | "threeQuarter" | "faceDetail" | "pose";
};

export const CAMERA_ANGLE_CATALOG: readonly CameraAngleMeta[] = [
  { code: "eye_level", labelEn: "Eye Level", labelId: "Sejajar Mata", promptPhrase: "eye-level cinematic framing", preferredTurnaroundSlot: "front" },
  { code: "low_angle", labelEn: "Low Angle (Heroic)", labelId: "Sudut Bawah (Heroik)", promptPhrase: "dramatic low-angle upward shot", preferredTurnaroundSlot: "pose" },
  { code: "high_angle", labelEn: "High Angle", labelId: "Sudut Atas", promptPhrase: "high-angle downward camera perspective", preferredTurnaroundSlot: "threeQuarter" },
  { code: "birds_eye", labelEn: "Bird's Eye / Top-Down", labelId: "Tampak Atas (Bird's Eye)", promptPhrase: "overhead bird's-eye top-down aerial shot", preferredTurnaroundSlot: "pose" },
  { code: "worms_eye", labelEn: "Worm's Eye (Extreme Low)", labelId: "Sudut Sangat Rendah", promptPhrase: "extreme worm's-eye ground-level upward perspective", preferredTurnaroundSlot: "pose" },
  { code: "dutch_angle", labelEn: "Dutch Angle (Tilted)", labelId: "Sudut Miring (Dutch Angle)", promptPhrase: "tilted Dutch-angle dynamic tension shot", preferredTurnaroundSlot: "threeQuarter" },
  { code: "over_the_shoulder", labelEn: "Over-the-Shoulder (OTS)", labelId: "Dari Atas Bahu (OTS)", promptPhrase: "over-the-shoulder dialogue framing", preferredTurnaroundSlot: "back" },
  { code: "pov", labelEn: "First-Person POV", labelId: "Sudut Pandang Orang Pertama (POV)", promptPhrase: "immersive first-person POV camera", preferredTurnaroundSlot: "front" },
  { code: "close_up", labelEn: "Close-Up (Face)", labelId: "Close-Up (Wajah)", promptPhrase: "intimate close-up portrait framing", preferredTurnaroundSlot: "faceDetail" },
  { code: "extreme_close_up", labelEn: "Extreme Close-Up (ECU)", labelId: "Extreme Close-Up (Detail)", promptPhrase: "intense extreme close-up macro detail shot", preferredTurnaroundSlot: "faceDetail" },
  { code: "medium_shot", labelEn: "Medium Shot (Waist-Up)", labelId: "Medium Shot (Pinggang ke Atas)", promptPhrase: "balanced medium waist-up cinematic shot", preferredTurnaroundSlot: "threeQuarter" },
  { code: "medium_close_up", labelEn: "Medium Close-Up (Chest-Up)", labelId: "Medium Close-Up (Dada ke Atas)", promptPhrase: "expressive medium close-up chest-up framing", preferredTurnaroundSlot: "front" },
  { code: "wide_shot", labelEn: "Wide Shot (Full Body)", labelId: "Wide Shot (Seluruh Tubuh)", promptPhrase: "expansive wide full-body environmental shot", preferredTurnaroundSlot: "pose" },
  { code: "extreme_wide", labelEn: "Extreme Wide (Epic Scale)", labelId: "Extreme Wide (Skala Epik)", promptPhrase: "sweeping extreme wide landscape establishing shot", preferredTurnaroundSlot: "pose" },
  { code: "establishing", labelEn: "Establishing Shot", labelId: "Establishing Shot (Pembuka Lokasi)", promptPhrase: "cinematic establishing shot introducing the setting", preferredTurnaroundSlot: "pose" },
  { code: "tracking_side", labelEn: "Side Tracking Profile", labelId: "Tracking Samping (Profil)", promptPhrase: "lateral side-profile tracking camera shot", preferredTurnaroundSlot: "sideLeft" },
  { code: "two_shot", labelEn: "Two-Shot (Interaction)", labelId: "Two-Shot (Interaksi Dua Karakter)", promptPhrase: "balanced cinematic two-shot capturing both characters", preferredTurnaroundSlot: "threeQuarter" },
] as const;

export const CAMERA_ANGLE_MAP = new Map<CameraAnglePreset, CameraAngleMeta>(
  CAMERA_ANGLE_CATALOG.map((item) => [item.code, item]),
);

export const CAMERA_MOVEMENT_PHRASES: Record<Exclude<CameraMovementPreset, "auto">, string> = {
  static: "locked-off static tripod camera",
  dolly_in: "smooth slow dolly-in push toward subject",
  dolly_out: "gradual dolly-out pull back revealing context",
  pan_left: "steady horizontal pan left",
  pan_right: "steady horizontal pan right",
  tilt_up: "vertical tilt upward reveal",
  tilt_down: "vertical tilt downward reveal",
  tracking: "fluid lateral tracking follow camera",
  handheld: "subtle naturalistic handheld camera motion",
  crane_up: "sweeping rising crane shot",
  orbit: "cinematic circular orbit camera around subject",
  whip_pan: "high-energy whip pan transition motion",
  zoom_push: "punchy rapid zoom push-in",
};

export const CAMERA_LENS_PHRASES: Record<Exclude<CameraLensPreset, "auto">, string> = {
  "16mm_ultra_wide": "16mm ultra-wide anamorphic lens",
  "24mm_wide": "24mm wide cinema lens",
  "35mm_cinematic": "35mm classic cinema prime lens",
  "50mm_natural": "50mm natural perspective lens",
  "85mm_portrait": "85mm shallow depth-of-field portrait lens",
  "135mm_telephoto": "135mm compressed telephoto lens",
};

export type AutoCameraInput = {
  action: string;
  dialogueCount?: number;
  shotIndex?: number;
  totalShots?: number;
  tone?: string;
  previousAngle?: CameraAnglePreset | null;
  fastPaced?: boolean;
};

export type ResolvedCameraDirection = {
  angle: CameraAnglePreset;
  movement: Exclude<CameraMovementPreset, "auto">;
  lens: Exclude<CameraLensPreset, "auto">;
  summary: string;
};

/**
 * Deterministically picks optimal cinematic camera angle, movement, and lens when cameraAngleMode = "auto".
 * Avoids repetitive consecutive angles and matches action/dialogue/emotional beats.
 */
export function resolveAutoCameraDirection(input: AutoCameraInput): ResolvedCameraDirection {
  const text = `${input.action} ${input.tone ?? ""}`.toLowerCase();
  const idx = input.shotIndex ?? 0;
  const total = input.totalShots ?? 1;
  const hasDialogue = (input.dialogueCount ?? 0) > 0;

  let angle: CameraAnglePreset = "medium_shot";
  let movement: Exclude<CameraMovementPreset, "auto"> = "dolly_in";
  let lens: Exclude<CameraLensPreset, "auto"> = "35mm_cinematic";

  if (input.fastPaced) {
    const hypeCycle: CameraAnglePreset[] = [
      "extreme_close_up",
      "low_angle",
      "dutch_angle",
      "tracking_side",
      "wide_shot",
      "close_up",
    ];
    angle = hypeCycle[idx % hypeCycle.length] ?? "low_angle";
    movement = idx % 2 === 0 ? "zoom_push" : "whip_pan";
    lens = angle === "wide_shot" ? "24mm_wide" : "35mm_cinematic";
  } else if (idx === 0 && total >= 2 && !/\b(close|whisper|eyes|tears|detail|wajah|mata)\b/.test(text)) {
    angle = "establishing";
    movement = "crane_up";
    lens = "24mm_wide";
  } else if (/\b(whisper|tear|tears|eyes|smile|frown|shock|gasp|breathe|wajah|mata|menangis|bisik|kaget)\b/.test(text)) {
    angle = "close_up";
    movement = "dolly_in";
    lens = "85mm_portrait";
  } else if (/\b(hand|hands|ring|key|letter|blade|pendant|clock|trigger|tangan|cincin|kunci|surat|detail)\b/.test(text)) {
    angle = "extreme_close_up";
    movement = "static";
    lens = "85mm_portrait";
  } else if (/\b(run|runs|running|chase|sprint|sprints|ride|drive|fly|jump|leap|leaps|fight|sword|lari|kejar|lompat|tarung|terbang)\b/.test(text)) {
    angle = "tracking_side";
    movement = "tracking";
    lens = "35mm_cinematic";
  } else if (/\b(tower|cliff|giant|power|hero|rise|stand tall|menara|tebing|raksasa|pahlawan|bangkit)\b/.test(text)) {
    angle = "low_angle";
    movement = "tilt_up";
    lens = "24mm_wide";
  } else if (/\b(city|valley|forest|ocean|horizon|landscape|kota|lembah|hutan|laut|cakrawala)\b/.test(text)) {
    angle = "extreme_wide";
    movement = "pan_right";
    lens = "16mm_ultra_wide";
  } else if (/\b(chaos|fear|panic|betray|dizzy|tension|panik|khianat|tegang|cemas)\b/.test(text)) {
    angle = "dutch_angle";
    movement = "handheld";
    lens = "35mm_cinematic";
  } else if (hasDialogue) {
    angle = idx % 2 === 0 ? "over_the_shoulder" : "medium_close_up";
    movement = "static";
    lens = "50mm_natural";
  } else if (idx === total - 1 && total >= 3) {
    angle = "wide_shot";
    movement = "dolly_out";
    lens = "35mm_cinematic";
  }

  // Prevent repeating the exact same camera angle back-to-back
  if (input.previousAngle && angle === input.previousAngle) {
    const alternates: Record<CameraAnglePreset, CameraAnglePreset> = {
      establishing: "medium_shot",
      wide_shot: "medium_close_up",
      extreme_wide: "medium_shot",
      medium_shot: "over_the_shoulder",
      medium_close_up: "close_up",
      close_up: "over_the_shoulder",
      extreme_close_up: "medium_close_up",
      over_the_shoulder: "medium_close_up",
      low_angle: "tracking_side",
      high_angle: "eye_level",
      birds_eye: "low_angle",
      worms_eye: "wide_shot",
      dutch_angle: "close_up",
      pov: "medium_shot",
      eye_level: "medium_close_up",
      tracking_side: "low_angle",
      two_shot: "over_the_shoulder",
    };
    angle = alternates[angle] ?? "medium_close_up";
  }

  const angleMeta = CAMERA_ANGLE_MAP.get(angle) ?? CAMERA_ANGLE_CATALOG[0]!;
  return {
    angle,
    movement,
    lens,
    summary: `${angleMeta.promptPhrase}, ${CAMERA_MOVEMENT_PHRASES[movement]}, ${CAMERA_LENS_PHRASES[lens]}`,
  };
}

export function buildCameraPromptSnippet(options: {
  mode?: CameraAngleMode;
  angle?: CameraAnglePreset | null;
  movement?: CameraMovementPreset | null;
  lens?: CameraLensPreset | null;
  fallbackAutoInput?: AutoCameraInput;
}): string {
  const mode = options.mode ?? "auto";
  if (mode === "auto" || !options.angle) {
    if (options.fallbackAutoInput) {
      return resolveAutoCameraDirection(options.fallbackAutoInput).summary;
    }
    if (!options.angle) return "";
  }
  const parts: string[] = [];
  if (options.angle) {
    const meta = CAMERA_ANGLE_MAP.get(options.angle);
    if (meta) parts.push(meta.promptPhrase);
  }
  if (options.movement && options.movement !== "auto") {
    parts.push(CAMERA_MOVEMENT_PHRASES[options.movement]);
  }
  if (options.lens && options.lens !== "auto") {
    parts.push(CAMERA_LENS_PHRASES[options.lens]);
  }
  return parts.join(", ");
}
