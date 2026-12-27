import { z } from "zod";
import { referenceSlots } from "@/db/schema";
import { characterPersonaSchema } from "@/modules/story/persona";
import { characterProfile, locationDetails, shotProduction } from "@/modules/story/production";
import { recordInput } from "@/modules/world/contracts";
import { placeProfileSchema } from "@/modules/world/place-contracts";
import { worldProfileSchema } from "@/modules/world/world-profile";
import { portableOmission } from "./portable-coverage";

export const importedAssetMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullable().optional(),
  title: z.string().max(120).optional(),
  folder: z.string().max(80).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  type: z.enum(["image", "audio", "video"]),
  mime: z.string().max(40).nullable().optional(),
  bytes: z.number().int().positive().optional(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  durationMs: z.number().int().positive().nullable().optional(),
  sha256: z.string().max(64).nullable().optional(),
  approved: z.boolean().optional(),
  archived: z.boolean().optional(),
  renderSource: z.string().max(16).optional(),
  parentAssetId: z.string().nullable().optional(),
  originPrompt: z.string().optional(),
  originProvider: z.string().max(120).optional(),
  path: z.string().min(1).max(240),
});

const approvalDate = z.iso.datetime().nullable().optional();
const versionFields = { approvedAt: approvalDate, id: z.string().optional() };
export const importedCharacterVersionSchema = z.object({
  ...versionFields,
  profile: characterProfile.optional(),
  version: z.number().int().positive().default(1),
  label: z.string().max(80).optional(),
  identity: z.string().default(""),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

const importedCharacterSchema = z.object({
  versionId: z.string().optional(),
  version: z.number().int().positive().optional(),
  profile: characterProfile.optional(),
  approvedAt: approvalDate,
  label: z.string().max(80).optional(),
  activeVersionId: z.string().nullable().optional(),
  voiceProfileId: z.string().nullable().optional(),
  persona: characterPersonaSchema.partial().optional(),
  graphX: z.number().int().nullable().optional(),
  graphY: z.number().int().nullable().optional(),
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedCharacterVersionSchema).max(20).optional(),
  identity: z.string().optional(),
  appearance: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

export const importedLocationVersionSchema = z.object({
  ...versionFields,
  details: locationDetails.optional(),
  version: z.number().int().positive().default(1),
  description: z.string().default(""),
  imageId: z.string().nullable().optional(),
});

const importedLocationSchema = z.object({
  versionId: z.string().optional(),
  version: z.number().int().positive().optional(),
  details: locationDetails.optional(),
  approvedAt: approvalDate,
  placeProfile: placeProfileSchema.partial().optional(),
  mapX: z.number().int().nullable().optional(),
  mapY: z.number().int().nullable().optional(),
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  versions: z.array(importedLocationVersionSchema).max(20).optional(),
  description: z.string().optional(),
  imageId: z.string().nullable().optional(),
});

export const recordDetails = recordInput.omit({ kind: true, title: true, description: true, referenceId: true }).partial().extend({
  material: z.string().optional(), source: z.string().optional(), era: z.string().optional(), base: z.string().optional(),
});
const importedWorldRecordSchema = z.object({
  id: z.string().optional(),
  activeVersion: z.number().int().positive().nullable().optional(),
  profile: worldProfileSchema.partial().optional(),
  archivedAt: approvalDate,
  kind: z.string().trim().min(1).max(48),
  versions: z.array(
    z.object({
      ...versionFields,
      details: recordDetails.optional(),
      version: z.number().int().positive().default(1),
      title: z.string().trim().min(1).max(120),
      description: z.string().default(""),
      referenceId: z.string().nullable().optional(),
    }),
  ).max(20),
});

const importedDialogueSchema = z.object({
  id: z.string().optional(),
  voiceProfileVersionId: z.string().nullable().optional(),
  speaker: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  spokenLanguage: z.string().trim().min(2).max(35).default("en"),
  voiceProfileCode: z.string().trim().min(1).max(80).default("default"),
  voiceProfileVersion: z.number().int().positive().default(1),
  audioId: z.string().nullable().optional(),
  startMs: z.number().int().nonnegative().default(0),
  endMs: z.number().int().positive().default(2000),
});

const importedShotSchema = z.object({
  id: z.string().optional(),
  position: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(120),
  action: z.string().default(""),
  visualPrompt: z.string().optional(),
  prompt: z.string().optional(),
  camera: z.string().max(160).optional(),
  durationMs: z.number().int().positive().max(600_000).default(4000),
  characterVersionId: z.string().nullable().optional(),
  production: shotProduction.optional(),
  tailFrameAssetId: z.string().nullable().optional(),
  continuityMeta: z.object({
    isBridgeShot: z.boolean().optional(),
    bridgeSourceSceneId: z.string().nullable().optional(),
    relayFromShotId: z.string().nullable().optional(),
    endFrameAssetId: z.string().nullable().optional(),
    screenDirection: z.enum(["left-to-right", "right-to-left", "toward-camera", "away-from-camera", "neutral"]).optional(),
    continuityWeave: z.string().optional(),
    autoSplitGroupId: z.string().nullable().optional(),
    autoSplitIndex: z.number().int().optional(),
    autoSplitTotal: z.number().int().optional(),
  }).optional(),
  dialogue: z.array(importedDialogueSchema).max(50).optional(),
});

const sceneState = z.object({
  outfit: z.string().optional(), props: z.string().optional(), time: z.string().optional(),
  condition: z.string().optional(), weather: z.string().optional(), lighting: z.string().optional(),
  mood: z.string().optional(), custom: z.record(z.string(), z.string()).optional(),
});
const importedSceneSchema = z.object({
  id: z.string().optional(),
  before: sceneState.optional(),
  after: sceneState.optional(),
  continuitySnapshot: z.object({
    cutGrammar: z.enum(["continuous", "j-cut", "l-cut", "match-cut", "dissolve", "fade-black", "time-skip"]).optional(),
    inheritedFromSceneId: z.string().nullable().optional(),
    bridgeArrivalNote: z.string().optional(),
    smoothnessScore: z.number().optional(),
    screenDirection: z.enum(["left-to-right", "right-to-left", "toward-camera", "away-from-camera", "neutral"]).optional(),
    lightingPalette: z.string().optional(),
    audioPreLapMs: z.number().optional(),
  }).optional(),
  position: z.number().int().nonnegative().optional(),
  title: z.string().trim().min(1).max(120),
  summary: z.string().optional(),
  transition: z.string().optional(),
  locationVersionId: z.string().nullable().optional(),
  shots: z.array(importedShotSchema).max(60).optional(),
});

const importedStorySchema = z.object({
  id: z.string().optional(),
  season: z.number().int().positive().nullable().optional(),
  episode: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().optional(),
  narrative: z.string().optional(),
  style: z.string().max(160).optional(),
  language: z.string().trim().min(2).max(35).default("en"),
  timeline: z.object({ composition: z.unknown() }).nullable().optional(),
  scenes: z.array(importedSceneSchema).max(150).optional(),
});

const importedVoiceProfileSchema = z.object({
  id: z.string().optional(),
  activeVersionId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(80),
  versions: z.array(
    z.object({
      ...versionFields,
      sampleAssetId: z.string().nullable().optional(),
      version: z.number().int().positive().default(1),
      providerVoiceId: z.string().trim().min(1).max(80).default("Rachel"),
      language: z.string().trim().min(2).max(35).default("en"),
      style: z.string().trim().max(80).default("neutral"),
      pace: z.enum(["slow", "normal", "fast"]).default("normal"),
      pitch: z.enum(["low", "normal", "high"]).default("normal"),
      notes: z.string().default(""),
    }),
  ).max(15),
});

export const portableManifestSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  complete: z.boolean().optional(),
  omissions: z.array(portableOmission).optional(),
  project: z.object({
    universe: z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(4000).default(""),
      genre: z.string().max(80).default(""),
      projectLanguage: z.string().trim().min(2).max(35).default("en"),
      coverAssetId: z.string().nullable().optional(),
      creativeConfig: z.unknown().optional(),
    }),
    characters: z.array(importedCharacterSchema).max(100).optional(),
    locations: z.array(importedLocationSchema).max(100).optional(),
    references: z.object({
      characters: z.array(importedCharacterSchema).max(100).optional(),
      locations: z.array(importedLocationSchema).max(100).optional(),
    }).optional(),
    world: z.array(importedWorldRecordSchema).max(100).optional(),
    voiceProfiles: z.array(importedVoiceProfileSchema).max(50).optional(),
    stories: z.array(importedStorySchema).max(50).optional(),
    relationships: z.array(z.record(z.string(), z.unknown())).optional(),
    connections: z.array(z.record(z.string(), z.unknown())).optional(),
    slots: z.array(z.object({
      versionId: z.string(), slot: z.enum(referenceSlots), assetId: z.string(), notes: z.string().max(500),
    })).optional(),
  }),
  assets: z.array(importedAssetMetaSchema).max(200).default([]),
});
