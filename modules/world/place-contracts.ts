import { z } from "zod";
import type { LocationDetails } from "@/modules/story/production";
import type { CustomTaxonomyItem } from "@/modules/universe/creative-config";

export const placeTypes = [
  "residence",
  "office",
  "cafe",
  "school",
  "street",
  "transit",
  "hospital",
  "lab",
  "spaceship",
  "station",
  "facility",
  "venue",
  "castle",
  "settlement",
  "nature",
  "landmark",
  "interior",
  "ruins",
  "other",
] as const;

export type BuiltInPlaceType = (typeof placeTypes)[number];
export type PlaceType = string;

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

export type BuiltInLocationConnectionCategory = (typeof locationConnectionCategories)[number];
export type LocationConnectionCategory = string;

export const locationConnectionDirections = ["oneWay", "mutual"] as const;
export type LocationConnectionDirection = (typeof locationConnectionDirections)[number];

export const locationConnectionStatuses = ["open", "restricted", "blocked", "hidden"] as const;
export type BuiltInLocationConnectionStatus = (typeof locationConnectionStatuses)[number];
export type LocationConnectionStatus = string;

export const placeStoryLinkSchema = z.strictObject({
  storyId: z.uuid(),
  moment: z.string().trim().min(1).max(600),
});

export type PlaceStoryLink = z.infer<typeof placeStoryLinkSchema>;

const tagList = z.array(z.string().trim().min(1).max(60)).max(20);
const uuidList = z.array(z.uuid()).max(50);

export const placeCustomFieldSchema = z.strictObject({
  id: z.string().trim().min(1).max(48),
  label: z.string().trim().min(1).max(60),
  value: z.string().trim().max(1200).default(""),
});

export type PlaceCustomField = z.infer<typeof placeCustomFieldSchema>;

export const placeProfileSchema = z.strictObject({
  placeType: z.string().trim().min(1).max(60).default("other"),
  summary: z.string().trim().max(6000).default(""),
  atmosphere: z.string().trim().max(1600).default(""),
  architecture: z.string().trim().max(1600).default(""),
  history: z.string().trim().max(3000).default(""),
  secrets: z.string().trim().max(2000).default(""),
  tags: tagList.default([]),
  customFields: z.array(placeCustomFieldSchema).max(20).default([]),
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
  customFields?: PlaceCustomField[];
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
  customFields: PlaceCustomField[];
  linkedCharacterIds: string[];
  linkedStoryIds: string[];
};

export const placeProfileUpdateInput = z.strictObject({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1).max(120).optional(),
  profile: placeProfileSchema,
});

export type PlaceProfileUpdateInput = z.input<typeof placeProfileUpdateInput>;

export const locationConnectionIdSchema = z.uuid();

const connCategorySchema = z.string().trim().min(1).max(48);
const connStatusSchema = z.string().trim().min(1).max(32);

export const locationConnectionInput = z.strictObject({
  sourceLocationId: z.uuid(),
  targetLocationId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  reverseLabel: z.string().trim().max(80).default(""),
  category: connCategorySchema.default("route"),
  direction: z.enum(locationConnectionDirections).default("mutual"),
  status: connStatusSchema.default("open"),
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
  category: connCategorySchema.optional(),
  direction: z.enum(locationConnectionDirections).optional(),
  status: connStatusSchema.optional(),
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
    customFields: [],
    linkedCharacterIds: [],
    linkedStoryIds: [],
  };
}

export function normalizePlaceProfile(raw?: PlaceProfile | null): NormalizedPlaceProfile {
  if (!raw) return defaultPlaceProfile();
  const cleanType = raw.placeType?.trim().slice(0, 60) || "other";
  const customFields: PlaceCustomField[] = [];
  for (const field of raw.customFields ?? []) {
    const id = field.id?.trim().slice(0, 48);
    const label = field.label?.trim().slice(0, 60);
    if (!id || !label) continue;
    customFields.push({ id, label, value: field.value?.trim().slice(0, 1200) ?? "" });
    if (customFields.length >= 20) break;
  }
  return {
    placeType: cleanType,
    summary: raw.summary?.trim() ?? "",
    atmosphere: raw.atmosphere?.trim() ?? "",
    architecture: raw.architecture?.trim() ?? "",
    history: raw.history?.trim() ?? "",
    secrets: raw.secrets?.trim() ?? "",
    tags: dedupeStrings(raw.tags, 20, 60),
    customFields,
    linkedCharacterIds: dedupeStrings(raw.linkedCharacterIds, 50),
    linkedStoryIds: dedupeStrings(raw.linkedStoryIds, 50),
  };
}

export function hasPlaceProfileDetails(profile: NormalizedPlaceProfile): boolean {
  return Boolean(
    profile.placeType !== "other" || profile.summary || profile.atmosphere ||
    profile.architecture || profile.history || profile.secrets ||
    profile.tags.length || profile.customFields.some((f) => Boolean(f.value)) ||
    profile.linkedCharacterIds.length || profile.linkedStoryIds.length,
  );
}

export type PlacePaletteColor = { stroke: string; bg: string; text: string };

export const placeCategoryPalette: Record<string, PlacePaletteColor> = {
  route: { stroke: "#5da97e", bg: "rgba(93, 169, 126, 0.16)", text: "#9bd7b4" },
  contains: { stroke: "#e0bf7a", bg: "rgba(224, 191, 122, 0.16)", text: "#f0d79d" },
  adjacent: { stroke: "#7eb08e", bg: "rgba(126, 176, 142, 0.16)", text: "#b3dec0" },
  secret: { stroke: "#d9924c", bg: "rgba(217, 146, 76, 0.16)", text: "#f2be85" },
  portal: { stroke: "#d97a6c", bg: "rgba(217, 122, 108, 0.16)", text: "#f2aba0" },
  waterway: { stroke: "#5ea7b8", bg: "rgba(94, 167, 184, 0.16)", text: "#9cd6e4" },
  trade: { stroke: "#c9a659", bg: "rgba(201, 166, 89, 0.16)", text: "#e6cb8b" },
  other: { stroke: "#899690", bg: "rgba(137, 150, 144, 0.16)", text: "#c1ccc7" },
};

const FALLBACK_PLACE_COLORS: readonly PlacePaletteColor[] = [
  { stroke: "#5ea7b8", bg: "rgba(94, 167, 184, 0.16)", text: "#9cd6e4" },
  { stroke: "#76b08a", bg: "rgba(118, 176, 138, 0.16)", text: "#b0dcc0" },
  { stroke: "#d6b56e", bg: "rgba(214, 181, 110, 0.16)", text: "#edd39b" },
  { stroke: "#d9924c", bg: "rgba(217, 146, 76, 0.16)", text: "#f2be85" },
  { stroke: "#cf7463", bg: "rgba(207, 116, 99, 0.16)", text: "#f0a99c" },
];

export function isBuiltInPlaceType(value: string): value is BuiltInPlaceType {
  return (placeTypes as readonly string[]).includes(value);
}

export function isBuiltInLocationConnectionCategory(value: string): value is BuiltInLocationConnectionCategory {
  return (locationConnectionCategories as readonly string[]).includes(value);
}

export function isBuiltInLocationConnectionStatus(value: string): value is BuiltInLocationConnectionStatus {
  return (locationConnectionStatuses as readonly string[]).includes(value);
}

export function getPlaceCategoryPalette(
  category: string,
  customCategories?: readonly CustomTaxonomyItem[],
): PlacePaletteColor {
  const custom = customCategories?.find((c) => c.slug === category);
  if (custom?.color) {
    return { stroke: custom.color, bg: `${custom.color}29`, text: custom.color };
  }
  if (placeCategoryPalette[category]) return placeCategoryPalette[category];
  let hash = 0;
  for (let i = 0; i < category.length; i += 1) hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  return FALLBACK_PLACE_COLORS[hash % FALLBACK_PLACE_COLORS.length];
}
