import { z } from "zod";
import type { LocationDetails } from "@/modules/story/production";

export const placeTypes = [
  "residence",
  "castle",
  "settlement",
  "nature",
  "landmark",
  "interior",
  "ruins",
  "other",
] as const;

export type PlaceType = (typeof placeTypes)[number];

export const locationConnectionCategories = [
  "route",
  "contains",
  "adjacent",
  "secret",
  "portal",
  "waterway",
  "trade",
  "other",
] as const;

export type LocationConnectionCategory = (typeof locationConnectionCategories)[number];

export const locationConnectionDirections = ["oneWay", "mutual"] as const;
export type LocationConnectionDirection = (typeof locationConnectionDirections)[number];

export const locationConnectionStatuses = ["open", "restricted", "blocked", "hidden"] as const;
export type LocationConnectionStatus = (typeof locationConnectionStatuses)[number];

export const placeStoryLinkSchema = z.strictObject({
  storyId: z.uuid(),
  moment: z.string().trim().min(1).max(600),
});

export type PlaceStoryLink = z.infer<typeof placeStoryLinkSchema>;

const tagList = z.array(z.string().trim().min(1).max(60)).max(20);
const uuidList = z.array(z.uuid()).max(50);

export const placeProfileSchema = z.strictObject({
  placeType: z.enum(placeTypes).default("other"),
  summary: z.string().trim().max(6000).default(""),
  atmosphere: z.string().trim().max(1600).default(""),
  architecture: z.string().trim().max(1600).default(""),
  history: z.string().trim().max(3000).default(""),
  secrets: z.string().trim().max(2000).default(""),
  tags: tagList.default([]),
  linkedCharacterIds: uuidList.default([]),
  linkedStoryIds: uuidList.default([]),
});

export type PlaceProfile = {
  placeType?: PlaceType;
  summary?: string;
  atmosphere?: string;
  architecture?: string;
  history?: string;
  secrets?: string;
  tags?: string[];
  linkedCharacterIds?: string[];
  linkedStoryIds?: string[];
};

export type NormalizedPlaceProfile = {
  placeType: PlaceType;
  summary: string;
  atmosphere: string;
  architecture: string;
  history: string;
  secrets: string;
  tags: string[];
  linkedCharacterIds: string[];
  linkedStoryIds: string[];
};

export const placeProfileUpdateInput = z.strictObject({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  profile: placeProfileSchema,
});

export type PlaceProfileUpdateInput = z.infer<typeof placeProfileUpdateInput>;

export const locationConnectionIdSchema = z.uuid();

export const locationConnectionInput = z.strictObject({
  sourceLocationId: z.uuid(),
  targetLocationId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  reverseLabel: z.string().trim().max(80).default(""),
  category: z.enum(locationConnectionCategories).default("route"),
  direction: z.enum(locationConnectionDirections).default("mutual"),
  status: z.enum(locationConnectionStatuses).default("open"),
  travelTime: z.string().trim().max(120).default(""),
  description: z.string().trim().max(6000).default(""),
  storyLinks: z.array(placeStoryLinkSchema).max(50).default([]),
}).refine((val) => val.sourceLocationId !== val.targetLocationId, {
  message: "A place cannot connect to itself",
  path: ["targetLocationId"],
});

export type LocationConnectionInput = z.infer<typeof locationConnectionInput>;

export const locationConnectionUpdate = z.strictObject({
  revision: z.number().int().positive(),
  sourceLocationId: z.uuid().optional(),
  targetLocationId: z.uuid().optional(),
  label: z.string().trim().min(1).max(80).optional(),
  reverseLabel: z.string().trim().max(80).optional(),
  category: z.enum(locationConnectionCategories).optional(),
  direction: z.enum(locationConnectionDirections).optional(),
  status: z.enum(locationConnectionStatuses).optional(),
  travelTime: z.string().trim().max(120).optional(),
  description: z.string().trim().max(6000).optional(),
  storyLinks: z.array(placeStoryLinkSchema).max(50).optional(),
}).refine((val) => (
  !val.sourceLocationId || !val.targetLocationId || val.sourceLocationId !== val.targetLocationId
), {
  message: "A place cannot connect to itself",
  path: ["targetLocationId"],
});

export type LocationConnectionUpdate = z.infer<typeof locationConnectionUpdate>;

export const placeMapLayoutInput = z.strictObject({
  positions: z.array(z.strictObject({
    locationId: z.uuid(),
    x: z.number().int().min(-10000).max(10000),
    y: z.number().int().min(-10000).max(10000),
  })).min(1).max(200),
});

export type PlaceMapLayoutInput = z.infer<typeof placeMapLayoutInput>;

export type LocationConnectionItem = {
  id: string;
  universeId: string;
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
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type PlaceNodeItem = {
  id: string;
  name: string;
  description: string;
  imageId: string | null;
  referenceImageIds: string[];
  approved: boolean;
  version: number;
  versionId: string;
  versionRevision: number;
  details: LocationDetails;
  placeProfile: NormalizedPlaceProfile;
  placeRevision: number;
  mapX: number | null;
  mapY: number | null;
};

function dedupeStrings(values: string[] | undefined, max: number, maxLen?: number): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(maxLen ? clean.slice(0, maxLen) : clean);
    if (out.length >= max) break;
  }
  return out;
}

export function defaultPlaceProfile(): NormalizedPlaceProfile {
  return {
    placeType: "other",
    summary: "",
    atmosphere: "",
    architecture: "",
    history: "",
    secrets: "",
    tags: [],
    linkedCharacterIds: [],
    linkedStoryIds: [],
  };
}

export function normalizePlaceProfile(raw?: PlaceProfile | null): NormalizedPlaceProfile {
  if (!raw) return defaultPlaceProfile();
  const validType = raw.placeType && placeTypes.includes(raw.placeType) ? raw.placeType : "other";
  return {
    placeType: validType,
    summary: raw.summary?.trim() ?? "",
    atmosphere: raw.atmosphere?.trim() ?? "",
    architecture: raw.architecture?.trim() ?? "",
    history: raw.history?.trim() ?? "",
    secrets: raw.secrets?.trim() ?? "",
    tags: dedupeStrings(raw.tags, 20, 60),
    linkedCharacterIds: dedupeStrings(raw.linkedCharacterIds, 50),
    linkedStoryIds: dedupeStrings(raw.linkedStoryIds, 50),
  };
}

export function hasPlaceProfileDetails(profile: NormalizedPlaceProfile): boolean {
  return Boolean(
    profile.placeType !== "other" || profile.summary || profile.atmosphere ||
    profile.architecture || profile.history || profile.secrets ||
    profile.tags.length || profile.linkedCharacterIds.length || profile.linkedStoryIds.length,
  );
}

export const placeCategoryPalette: Record<LocationConnectionCategory, { stroke: string; bg: string; text: string }> = {
  route: { stroke: "#5da97e", bg: "rgba(93, 169, 126, 0.16)", text: "#9bd7b4" },
  contains: { stroke: "#e0bf7a", bg: "rgba(224, 191, 122, 0.16)", text: "#f0d79d" },
  adjacent: { stroke: "#7eb08e", bg: "rgba(126, 176, 142, 0.16)", text: "#b3dec0" },
  secret: { stroke: "#d9924c", bg: "rgba(217, 146, 76, 0.16)", text: "#f2be85" },
  portal: { stroke: "#d97a6c", bg: "rgba(217, 122, 108, 0.16)", text: "#f2aba0" },
  waterway: { stroke: "#5ea7b8", bg: "rgba(94, 167, 184, 0.16)", text: "#9cd6e4" },
  trade: { stroke: "#c9a659", bg: "rgba(201, 166, 89, 0.16)", text: "#e6cb8b" },
  other: { stroke: "#899690", bg: "rgba(137, 150, 144, 0.16)", text: "#c1ccc7" },
};
