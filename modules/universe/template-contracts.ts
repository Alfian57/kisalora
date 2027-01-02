import { z } from "zod";
import type { SceneState, WorldDetails, referenceSlots } from "@/db/schema";
import type { AudioAssetCategory } from "@/modules/generation/model-registry";
import type { CharacterPersona } from "@/modules/story/persona";
import type { CharacterProfile, LocationDetails, ShotProduction } from "@/modules/story/production";
import type {
  RelationshipCategory,
  RelationshipDirection,
  RelationshipStatus,
  RelationshipStoryLink,
} from "@/modules/story/relationship-contracts";
import type { Composition } from "@/modules/timeline/composition";
import type { UniverseCreativeConfig } from "@/modules/universe/creative-config";
import type {
  LocationConnectionCategory,
  LocationConnectionDirection,
  LocationConnectionStatus,
  PlaceProfile,
  PlaceStoryLink,
} from "@/modules/world/place-contracts";
import type { WorldProfile } from "@/modules/world/world-profile";

export const templateScopes = ["personal", "global"] as const;
export type TemplateScope = (typeof templateScopes)[number];

export const templateOrigins = [
  "original",
  "verdant",
  "global_template",
  "community_template",
] as const;
export type TemplateOrigin = (typeof templateOrigins)[number];

export const templateCategories = [
  "general",
  "series",
  "shortFilm",
  "worldbuilding",
  "characterPack",
  "animation",
  "documentary",
  "musicVideo",
  "visualNovel",
  "commercial",
  "custom",
] as const;
export type BuiltinTemplateCategory = (typeof templateCategories)[number];
export type TemplateCategory = string;

export const templateCategorySchema = z.string().trim().min(1).max(48);

export type TemplateAssetSnapshot = {
  id: string;
  assetType: "image" | "audio" | "video";
  audioCategory?: AudioAssetCategory | null;
  originalName: string;
  title: string;
  tags: string[];
  folder: string;
  parentAssetId: string | null;
  originPrompt: string;
  originProvider: string;
  mime: string;
  bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  approved: boolean;
};

export type TemplateCharacterSnapshot = {
  id: string;
  name: string;
  persona: CharacterPersona;
  graphX: number | null;
  graphY: number | null;
  versions: Array<{
    id: string;
    version: number;
    identity: string;
    profile: CharacterProfile;
    appearance: string;
    imageId: string | null;
    approved: boolean;
    slots: Array<{ slot: (typeof referenceSlots)[number]; assetId: string }>;
  }>;
};

export type TemplateRelationshipSnapshot = {
  sourceCharacterId: string;
  targetCharacterId: string;
  label: string;
  reverseLabel: string;
  category: RelationshipCategory;
  direction: RelationshipDirection;
  status: RelationshipStatus;
  strength: number;
  description: string;
  storyLinks: RelationshipStoryLink[];
};

export type TemplateLocationSnapshot = {
  id: string;
  name: string;
  placeProfile?: PlaceProfile;
  mapX?: number | null;
  mapY?: number | null;
  versions: Array<{
    id: string;
    version: number;
    description: string;
    details: LocationDetails;
    imageId: string | null;
    approved: boolean;
  }>;
};

export type TemplateLocationConnectionSnapshot = {
  sourceLocationId: string;
  targetLocationId: string;
  label: string;
  reverseLabel: string;
  category: LocationConnectionCategory;
  direction: LocationConnectionDirection;
  status: LocationConnectionStatus;
  travelTime: string;
  description: string;
  storyLinks: PlaceStoryLink[];
};

export type TemplateWorldRecordSnapshot = {
  id: string;
  kind: string;
  activeVersion: number | null;
  profile?: WorldProfile;
  versions: Array<{
    id: string;
    version: number;
    title: string;
    description: string;
    details: WorldDetails;
    referenceId: string | null;
    approved: boolean;
  }>;
};

export type TemplateStorySnapshot = {
  id: string;
  title: string;
  synopsis: string;
  season: number | null;
  episode: number | null;
  narrative: string;
  style: string;
  language: string;
  scenes: Array<{
    id: string;
    position: number;
    title: string;
    summary: string;
    locationVersionId: string | null;
    before: SceneState;
    after: SceneState;
    transition: string;
    shots: Array<{
      id: string;
      position: number;
      title: string;
      action: string;
      visualPrompt?: string;
      camera: string;
      durationMs: number;
      characterVersionId: string | null;
      tailFrameAssetId?: string | null;
      production: ShotProduction;
      dialogueLines: Array<{
        speaker: string;
        text: string;
        spokenLanguage: string;
        voiceProfileCode: string;
        voiceProfileVersion: number;
        audioId: string | null;
        startMs: number;
        endMs: number;
      }>;
    }>;
  }>;
  timeline: Composition | null;
};

export type ProjectTemplateSnapshot = {
  schemaVersion: 1;
  coverAssetId: string | null;
  creativeConfig?: UniverseCreativeConfig;
  assets: TemplateAssetSnapshot[];
  characters: TemplateCharacterSnapshot[];
  characterRelationships: TemplateRelationshipSnapshot[];
  locations: TemplateLocationSnapshot[];
  locationConnections?: TemplateLocationConnectionSnapshot[];
  worldRecords: TemplateWorldRecordSnapshot[];
  stories: TemplateStorySnapshot[];
};

export type TemplateStats = {
  characters: number;
  relationships: number;
  locations: number;
  worldRecords: number;
  stories: number;
  assets: number;
  totalBytes: number;
};

export type TemplateSummary = {
  id: string;
  canEdit?: boolean;
  scope: TemplateScope;
  sourceTemplateOrigin: TemplateOrigin;
  name: string;
  description: string;
  genre: string;
  projectLanguage: string;
  category: TemplateCategory;
  published: boolean;
  stats: TemplateStats;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export const templateIdSchema = z.uuid();

const projectLanguage = z.string().trim().min(2).max(35).refine((value) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}).transform((value) => Intl.getCanonicalLocales(value)[0]);

export const saveTemplateInput = z.strictObject({
  universeId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  genre: z.string().trim().max(80).default(""),
  category: templateCategorySchema.default("general"),
  includeMedia: z.boolean().default(true),
});

export type SaveTemplateInput = z.infer<typeof saveTemplateInput>;

export const updateTemplateInput = z.strictObject({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  genre: z.string().trim().max(80).optional(),
  category: templateCategorySchema.optional(),
}).refine((value) => Object.keys(value).length > 1);

export type UpdateTemplateInput = z.infer<typeof updateTemplateInput>;

const starterCharacterInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  identity: z.string().trim().min(1).max(600),
  role: z.string().trim().max(240).default(""),
  archetype: z.string().trim().max(240).default(""),
});

const starterLocationInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(600),
});

const starterStoryInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().max(1200).default(""),
});

export const adminCreateTemplateInput = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("universe"),
    universeId: z.uuid(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).default(""),
    genre: z.string().trim().max(80).default(""),
    category: templateCategorySchema.default("general"),
    includeMedia: z.boolean().default(true),
    published: z.boolean().default(true),
  }),
  z.strictObject({
    source: z.literal("custom"),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).default(""),
    genre: z.string().trim().max(80).default(""),
    projectLanguage: projectLanguage.default("en"),
    category: templateCategorySchema.default("general"),
    published: z.boolean().default(true),
    characters: z.array(starterCharacterInput).max(10).default([]),
    locations: z.array(starterLocationInput).max(10).default([]),
    stories: z.array(starterStoryInput).max(5).default([]),
  }),
]);

export type AdminCreateTemplateInput = z.infer<typeof adminCreateTemplateInput>;

export const adminUpdateTemplateInput = z.strictObject({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  genre: z.string().trim().max(80).optional(),
  category: templateCategorySchema.optional(),
  published: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 1);

export type AdminUpdateTemplateInput = z.infer<typeof adminUpdateTemplateInput>;

export function emptyTemplateSnapshot(): ProjectTemplateSnapshot {
  return {
    schemaVersion: 1,
    coverAssetId: null,
    assets: [],
    characters: [],
    characterRelationships: [],
    locations: [],
    worldRecords: [],
    stories: [],
  };
}

export function emptyTemplateStats(): TemplateStats {
  return {
    characters: 0,
    relationships: 0,
    locations: 0,
    worldRecords: 0,
    stories: 0,
    assets: 0,
    totalBytes: 0,
  };
}
