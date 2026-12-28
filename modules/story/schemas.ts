import { z } from "zod";
import { cameraAngleModes, cameraAnglePresets } from "./camera-angles";
import { characterProfile, locationDetails, shotProduction, voiceCode } from "./production";

const title = z.string().trim().min(1).max(120);

export const characterSlotEnum = z.enum([
  "masterSheet",
  "accessoriesSheet",
  "front",
  "back",
  "sideLeft",
  "sideRight",
  "threeQuarter",
  "faceDetail",
  "bodyDetail",
  "outfitDetail",
  "expression",
  "pose",
]);

export const characterVersionInput = z.strictObject({
  label: z.string().trim().max(80).default(""),
  identity: z.string().trim().min(1).max(2000),
  appearance: z.string().trim().max(2000).default(""),
  profile: characterProfile.optional(),
  slots: z.partialRecord(characterSlotEnum, z.uuid()).optional(),
  slotNotes: z.partialRecord(characterSlotEnum, z.string().trim().max(500)).optional(),
  imageId: z.uuid().nullable().default(null),
});

export const createCharacterVersionInput = characterVersionInput.extend({
  activate: z.boolean().default(true),
});

export const renameCharacterVersionInput = z.strictObject({
  label: z.string().trim().max(80),
});

export const activateCharacterVersionInput = z.strictObject({
  versionId: z.uuid(),
});

export const characterInput = characterVersionInput.extend({ name: title });

export const locationVersionInput = z.strictObject({
  description: z.string().trim().min(1).max(2000),
  details: locationDetails.optional(),
  imageId: z.uuid().nullable().default(null),
});

export const locationInput = locationVersionInput.extend({ name: title });

export const storyInput = z.strictObject({
  title,
  synopsis: z.string().trim().max(2000).default(""),
  season: z.int().min(1).max(9999).nullable().optional(),
  episode: z.int().min(1).max(9999).nullable().optional(),
}).refine(({ season, episode }) => (season === undefined && episode === undefined)
  || (season === null && episode === null) || (typeof season === "number" && typeof episode === "number"));

export const sceneInput = z.strictObject({
  title,
  summary: z.string().trim().max(1000).default(""),
  locationVersionId: z.uuid().nullable().default(null),
  cameraAngleMode: z.enum(cameraAngleModes).default("auto"),
  cameraAngle: z.enum(cameraAnglePresets).nullable().default(null),
});

export const shotInput = z.strictObject({
  title,
  action: z.string().trim().min(1).max(2000),
  visualPrompt: z.string().trim().max(2000).optional(),
  camera: z.string().trim().max(160).default(""),
  durationMs: z.number().int().min(100).max(60_000),
  characterVersionId: z.uuid().nullable().default(null),
  production: shotProduction.optional(),
});

export const sceneStateFields = ["outfit", "props", "time", "condition", "weather", "lighting"] as const;
const stateValue = z.string().trim().max(240).optional();
const sceneState = z.strictObject({ outfit: stateValue, props: stateValue, time: stateValue, condition: stateValue, weather: stateValue, lighting: stateValue });
export const revisionInput = z.strictObject({ revision: z.number().int().positive() });

const language = z.string().trim().min(2).max(35).transform((value, context) => {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    context.addIssue({ code: "custom", message: "Invalid language tag." });
    return z.NEVER;
  }
});

export const storyUpdate = storyInput.safeExtend({
  revision: revisionInput.shape.revision,
  language,
  narrative: z.string().trim().max(100000),
  style: z.string().trim().max(160),
});

export const sceneUpdate = sceneInput.extend({
  revision: revisionInput.shape.revision,
  before: sceneState,
  after: sceneState,
  transition: z.string().trim().max(500),
});

export const shotUpdate = shotInput.extend({ revision: revisionInput.shape.revision });

const spokenLanguage = z.string().trim().min(2).max(35).transform((value, context) => {
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    context.addIssue({ code: "custom", message: "Invalid language tag." });
    return z.NEVER;
  }
});

export const dialogueInput = z.strictObject({
  shotId: z.uuid(),
  speaker: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  spokenLanguage,
  voiceProfileCode: voiceCode.default("default"),
  voiceProfileVersion: z.int().positive().max(2147483647).default(1),
  audioId: z.uuid().nullable().optional(),
  startMs: z.number().int().nonnegative().max(1_800_000),
  endMs: z.number().int().positive().max(1_800_000),
}).refine((line) => line.endMs > line.startMs, { path: ["endMs"], message: "End time must be after start time." });

export const dialogueUpdate = dialogueInput.extend({ revision: revisionInput.shape.revision });

export const reorderInput = revisionInput.extend({
  ids: z.array(z.uuid()).min(1).max(300).refine((ids) => new Set(ids).size === ids.length),
});
