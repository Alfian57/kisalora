import { z } from "zod";
import {
  cameraAngleModes,
  cameraAnglePresets,
  cameraLensPresets,
  cameraMovementPresets,
} from "./camera-angles";
import {
  actorPostures,
  shotSpatialBlockingSchema,
  spatialStageSchema,
} from "./spatial-math";

const trait = z.string().trim().max(400).optional();
const link = z.uuid().nullable().optional();
export const voiceCode = z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/);

export const videoAudioModes = [
  "silent",
  "diegetic_only",
  "diegetic_and_dialogue",
  "full_score",
] as const;
export type VideoAudioMode = (typeof videoAudioModes)[number];

export const characterStateVariantSchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  storyId: link,
  fromScenePosition: z.number().int().positive().max(999).nullable().optional(),
  toScenePosition: z.number().int().positive().max(999).nullable().optional(),
  masterSheetAssetId: link,
  excludedAccessories: z.array(z.string().trim().min(1).max(120)).max(16).default([]),
  includedAccessories: z.array(z.string().trim().min(1).max(120)).max(16).default([]),
  negativeLockText: z.string().trim().max(400).optional(),
});
export type CharacterStateVariant = z.infer<typeof characterStateVariantSchema>;

export const accessorySliceSchema = z.strictObject({
  label: z.string().trim().min(1).max(120),
  assetId: z.uuid(),
  row: z.number().int().min(0).max(8).default(0),
  col: z.number().int().min(0).max(8).default(0),
});
export type AccessorySlice = z.infer<typeof accessorySliceSchema>;

export const multiAngleSegmentSchema = z.strictObject({
  index: z.number().int().min(0).max(5),
  startSec: z.number().min(0).max(60),
  endSec: z.number().positive().max(60),
  cameraAngle: z.enum(cameraAnglePresets).nullable().optional(),
  action: z.string().trim().min(1).max(600),
  endAnchorAssetId: link,
  startAnchorAssetId: link,
});
export type MultiAngleSegment = z.infer<typeof multiAngleSegmentSchema>;

export const keyframeQaSummarySchema = z.strictObject({
  assetId: z.uuid(),
  checkedAt: z.string().trim().max(40),
  mode: z.enum(["deterministic", "vision"]),
  passedCount: z.number().int().min(0).max(10),
  totalChecks: z.number().int().min(1).max(10),
  score: z.number().int().min(0).max(100),
  verdict: z.enum(["pass", "warn", "fail"]),
  faceBox2d: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable().optional(),
  failedCodes: z.array(z.string().trim().max(64)).max(10).default([]),
});
export type KeyframeQaSummary = z.infer<typeof keyframeQaSummarySchema>;

export const profileFields = [
  "role", "age", "origin", "species", "build", "face", "hair", "marks", "constraints",
  "personality", "motivation", "goals", "fears", "principles", "habits", "charisma", "speech",
  "outfit", "accessories", "voiceDirection",
] as const;
export const characterProfile = z.strictObject({
  role: trait, age: trait, origin: trait, species: trait, build: trait, face: trait, hair: trait, marks: trait,
  constraints: trait, personality: trait, motivation: trait, goals: trait, fears: trait, principles: trait,
  habits: trait, charisma: trait, speech: trait, outfit: trait, accessories: trait, voiceDirection: trait,
  biography: z.string().trim().max(4000).optional(),
  heightCm: z.number().int().min(40).max(320).nullable().optional(),
  accessoryItems: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
  accessorySlices: z.array(accessorySliceSchema).max(16).optional(),
  stateVariants: z.array(characterStateVariantSchema).max(12).optional(),
  videoIdAssetId: link,
  referenceImageIds: z.array(z.uuid()).max(6).optional(),
  voiceProfileCode: voiceCode.optional(),
  voiceProfileVersion: z.number().int().positive().max(9999).optional(),
  states: z.array(z.strictObject({
    storyId: z.uuid(), knowledge: trait, emotion: trait, condition: trait, outfit: trait,
  })).max(100).refine((rows) => new Set(rows.map((row) => row.storyId)).size === rows.length).optional(),
  gallery: z.array(z.strictObject({
    kind: z.string().trim().min(1).max(48), name: z.string().trim().min(1).max(120), imageId: link,
    referenceImageIds: z.array(z.uuid()).max(6).optional(),
    notes: trait,
  })).max(48).optional(),
  customFields: z.array(z.strictObject({
    id: z.string().trim().min(1).max(48),
    label: z.string().trim().min(1).max(60),
    value: z.string().trim().max(1200).default(""),
  })).max(20).optional(),
});
export type CharacterProfile = z.infer<typeof characterProfile>;

export const locationDetails = z.strictObject({
  region: trait, space: z.enum(["interior", "exterior", "both"]).optional(), landmarks: trait,
  time: trait, weather: trait, lighting: trait, sound: trait, constraints: trait,
  spatialAnchor: trait,
  motivatedLightSource: trait,
  perspectiveMode: z.enum(["three_quarter", "front_back", "wide"]).optional(),
  environmentState: z.enum(["base", "damaged", "night", "weather_shift", "custom"]).optional(),
  spatialStage: spatialStageSchema.optional(),
  parentLocationId: link, regionId: link,
  referenceImageIds: z.array(z.uuid()).max(6).optional(),
});
export type LocationDetails = z.infer<typeof locationDetails>;

export const shotStatuses = ["draft", "planned", "inProgress", "review", "approved"] as const;
const versionIds = z.array(z.uuid()).max(16).refine((ids) => new Set(ids).size === ids.length).optional();
export const screenDirections = ["neutral", "left-to-right", "right-to-left", "toward-camera", "away-from-camera"] as const;
export const shotProduction = z.strictObject({
  screenDirection: z.enum(screenDirections).optional(),
  cameraAngleMode: z.enum(cameraAngleModes).optional(),
  cameraAngle: z.enum(cameraAnglePresets).nullable().optional(),
  cameraMovement: z.enum(cameraMovementPresets).optional(),
  cameraLens: z.enum(cameraLensPresets).optional(),
  castVersionIds: versionIds,
  props: z.array(z.strictObject({
    versionId: z.uuid(), ownerId: link, condition: trait,
  })).max(16).refine((props) => new Set(props.map(({ versionId }) => versionId)).size === props.length).optional(),
  pictureId: link, videoId: link, takeIds: versionIds,
  previewPictureId: link,
  previewVideoId: link,
  previewSource: z.enum(["animatic_sheet", "draft_image", "draft_video"]).optional(),
  status: z.enum(shotStatuses).optional(),
  notes: z.string().trim().max(1000).optional(),
  framing: trait, movement: trait, lens: trait, lighting: trait, sound: trait,
  blocking: trait,
  characterPosture: z.enum(actorPostures).optional(),
  scaleAnchorNote: z.string().trim().max(240).optional(),
  audioMode: z.enum(videoAudioModes).optional(),
  allowCameraLook: z.boolean().optional(),
  motionTempo: z.enum(["realtime_snappy", "natural", "dramatic_slow"]).optional(),
  matchAnchor: z.strictObject({
    kind: z.enum(["action_overlap", "graphic_shape", "push_through"]),
    description: z.string().trim().min(1).max(240),
  }).optional(),
  spatialBlocking: shotSpatialBlockingSchema.optional(),
  multiAnglePlan: z.array(multiAngleSegmentSchema).max(6).optional(),
  keyframeQaSummary: keyframeQaSummarySchema.optional(),
  microBeats: z.strictObject({
    contact: trait,
    draw: trait,
    release: trait,
  }).optional(),
  flashbackCue: z.enum(["none", "background_strip", "charcoal_shift", "monochrome_memory"]).optional(),
  contactShotLead: z.boolean().optional(),
  adaptiveFps: z.enum(["normal", "on_twos"]).optional(),
  videoReferenceIds: versionIds,
});
export type ShotProduction = z.infer<typeof shotProduction>;

export function castIds(shot: { characterVersionId: string | null; production?: ShotProduction }) {
  return [...(shot.characterVersionId ? [shot.characterVersionId] : []), ...shot.production?.castVersionIds ?? []];
}

export const continuityCode = z.enum(["missingLocation", "missingCharacter", "staleCharacter", "staleLocation",
  "locationChanged", "outfit", "props", "time", "condition", "staleProp", "archivedMedia", "screenDirection", "propDiscontinuity", "lighting", "weather", "relayRisk",
  "relayDepth", "framePair", "cameraMotion", "pacing", "dialogueTiming", "speakerRisk", "nativeAudio", "referenceComposition", "voiceProfileMissing", "castTransition",
  "multiPassDegradation", "ruleOfTwoProp",
  "hiddenPropExtraction", "multiTurnPathRisk", "propMorphDurationRisk", "staticHoldCatchupRisk",
  "oneChangeRuleViolation", "crossEngineStyleDrift", "locationDetailConflict", "postureScaleDrift",
  "reverseAngleLandmarkError", "foregroundOcclusionRisk", "anatomyLeftRightMismatch",
  "wrongDestinationDirection", "axisLineCrossed", "upscaleFlickerRisk",
  "providerFilterRisk", "eyelineMismatch", "crowdMeltingRisk",
  "reflectionPhysicsRisk", "fluidCollisionPhysicsRisk", "lipSyncAngleRisk", "multiCharacterBleedRisk",
  "logoMeltingRisk", "negativeSlowMoTrap", "vehicleAnimalPhysicsRisk", "wideLensFaceDistortionRisk"]);
export const continuityWarning = z.object({
  id: z.string(), code: continuityCode, before: z.string().optional(), after: z.string().optional(), acknowledged: z.boolean(),
});
export type ContinuityWarning = z.infer<typeof continuityWarning>;
