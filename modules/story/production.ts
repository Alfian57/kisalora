import { z } from "zod";
import {
  cameraAngleModes,
  cameraAnglePresets,
  cameraLensPresets,
  cameraMovementPresets,
} from "./camera-angles";

const trait = z.string().trim().max(400).optional();
const link = z.uuid().nullable().optional();
export const voiceCode = z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/);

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
  accessoryItems: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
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
  "multiPassDegradation", "ruleOfTwoProp"]);
export const continuityWarning = z.object({
  id: z.string(), code: continuityCode, before: z.string().optional(), after: z.string().optional(), acknowledged: z.boolean(),
});
export type ContinuityWarning = z.infer<typeof continuityWarning>;
