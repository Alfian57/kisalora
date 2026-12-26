import { z } from "zod";
import type { CustomTaxonomyItem } from "@/modules/universe/creative-config";
import type { NormalizedCharacterPersona } from "./persona";

export const relationshipCategories = [
  "family",
  "ally",
  "romance",
  "mentor",
  "rival",
  "enemy",
  "secret",
  "other",
] as const;

export type BuiltInRelationshipCategory = (typeof relationshipCategories)[number];
export type RelationshipCategory = string;

export const relationshipDirections = ["oneWay", "mutual"] as const;
export type RelationshipDirection = (typeof relationshipDirections)[number];

export const relationshipStatuses = ["active", "past", "strained", "secret"] as const;
export type BuiltInRelationshipStatus = (typeof relationshipStatuses)[number];
export type RelationshipStatus = string;

const categoryString = z.string().trim().min(1).max(48);
const statusString = z.string().trim().min(1).max(32);

export const relationshipStoryLinkSchema = z.strictObject({
  storyId: z.uuid(),
  moment: z.string().trim().min(1).max(600),
});

export type RelationshipStoryLink = z.infer<typeof relationshipStoryLinkSchema>;

export const relationshipIdSchema = z.uuid();

export const relationshipInput = z.strictObject({
  sourceCharacterId: z.uuid(),
  targetCharacterId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  reverseLabel: z.string().trim().max(80).default(""),
  category: categoryString.default("other"),
  direction: z.enum(relationshipDirections).default("mutual"),
  status: statusString.default("active"),
  strength: z.number().int().min(1).max(5).default(3),
  description: z.string().trim().max(6000).default(""),
  storyLinks: z.array(relationshipStoryLinkSchema).max(50).default([]),
}).refine((value) => value.sourceCharacterId !== value.targetCharacterId, {
  message: "Characters cannot link to themselves",
  path: ["targetCharacterId"],
});

export type RelationshipInput = z.infer<typeof relationshipInput>;

export const relationshipUpdate = z.strictObject({
  revision: z.number().int().positive(),
  sourceCharacterId: z.uuid().optional(),
  targetCharacterId: z.uuid().optional(),
  label: z.string().trim().min(1).max(80).optional(),
  reverseLabel: z.string().trim().max(80).optional(),
  category: categoryString.optional(),
  direction: z.enum(relationshipDirections).optional(),
  status: statusString.optional(),
  strength: z.number().int().min(1).max(5).optional(),
  description: z.string().trim().max(6000).optional(),
  storyLinks: z.array(relationshipStoryLinkSchema).max(50).optional(),
}).refine((value) => (
  !value.sourceCharacterId || !value.targetCharacterId || value.sourceCharacterId !== value.targetCharacterId
), {
  message: "Characters cannot link to themselves",
  path: ["targetCharacterId"],
});

export type RelationshipUpdate = z.infer<typeof relationshipUpdate>;

export const graphLayoutInput = z.strictObject({
  positions: z.array(z.strictObject({
    characterId: z.uuid(),
    x: z.number().int().min(-10000).max(10000),
    y: z.number().int().min(-10000).max(10000),
  })).min(1).max(200),
});

export type GraphLayoutInput = z.infer<typeof graphLayoutInput>;

export type RelationshipItem = {
  id: string;
  universeId: string;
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
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type GraphCharacterNode = {
  id: string;
  name: string;
  role: string;
  identity: string;
  imageId: string | null;
  approved: boolean;
  version: number;
  persona: NormalizedCharacterPersona;
  personaRevision: number;
  graphX: number | null;
  graphY: number | null;
};

export type PaletteColor = { stroke: string; bg: string; text: string };

export const categoryPalette: Record<string, PaletteColor> = {
  family: { stroke: "#5da97e", bg: "rgba(93, 169, 126, 0.16)", text: "#9bd7b4" },
  ally: { stroke: "#5ea7b8", bg: "rgba(94, 167, 184, 0.16)", text: "#9cd6e4" },
  romance: { stroke: "#d97a6c", bg: "rgba(217, 122, 108, 0.16)", text: "#f2aba0" },
  mentor: { stroke: "#e0bf7a", bg: "rgba(224, 191, 122, 0.16)", text: "#f0d79d" },
  rival: { stroke: "#d9924c", bg: "rgba(217, 146, 76, 0.16)", text: "#f2be85" },
  enemy: { stroke: "#c9534a", bg: "rgba(201, 83, 74, 0.18)", text: "#f49c95" },
  secret: { stroke: "#9aa59c", bg: "rgba(154, 165, 156, 0.16)", text: "#c9d2ca" },
  other: { stroke: "#7f8f88", bg: "rgba(127, 143, 136, 0.16)", text: "#bcc7c2" },
};

const FALLBACK_COLORS: readonly PaletteColor[] = [
  { stroke: "#76b08a", bg: "rgba(118, 176, 138, 0.16)", text: "#b0dcc0" },
  { stroke: "#d6b56e", bg: "rgba(214, 181, 110, 0.16)", text: "#edd39b" },
  { stroke: "#5ea7b8", bg: "rgba(94, 167, 184, 0.16)", text: "#9cd6e4" },
  { stroke: "#d9924c", bg: "rgba(217, 146, 76, 0.16)", text: "#f2be85" },
  { stroke: "#cf7463", bg: "rgba(207, 116, 99, 0.16)", text: "#f0a99c" },
];

export function isBuiltInRelationshipCategory(value: string): value is BuiltInRelationshipCategory {
  return (relationshipCategories as readonly string[]).includes(value);
}

export function isBuiltInRelationshipStatus(value: string): value is BuiltInRelationshipStatus {
  return (relationshipStatuses as readonly string[]).includes(value);
}

export function getRelationshipCategoryPalette(
  category: string,
  customCategories?: readonly CustomTaxonomyItem[],
): PaletteColor {
  const custom = customCategories?.find((c) => c.slug === category);
  if (custom?.color) {
    return { stroke: custom.color, bg: `${custom.color}29`, text: custom.color };
  }
  if (categoryPalette[category]) return categoryPalette[category];
  let hash = 0;
  for (let i = 0; i < category.length; i += 1) hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}
