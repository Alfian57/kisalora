import { z } from "zod";

const detail = z.string().trim().max(300).default("");
const link = z.uuid().nullable().optional();

export const recordKinds = [
  "style",
  "prop",
  "lore",
  "region",
  "organization",
  "culture",
  "history",
  "rule",
  "power",
] as const;

export type BuiltInWorldRecordKind = (typeof recordKinds)[number];

export const worldRecordKindSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Category slug must use letters, numbers, hyphens, or underscores");

export function isBuiltInRecordKind(kind: string): kind is BuiltInWorldRecordKind {
  return (recordKinds as readonly string[]).includes(kind);
}

export const detailFields = [
  "medium",
  "palette",
  "camera",
  "mood",
  "lighting",
  "aspectRatio",
  "constraints",
  "chronology",
] as const;

const recordValues = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  referenceId: z.uuid().nullable().default(null),
  referenceImageIds: z.array(z.uuid()).max(6).optional(),
  medium: detail, palette: detail, camera: detail, mood: detail, lighting: detail,
  aspectRatio: detail, constraints: detail, chronology: detail,
  condition: z.string().trim().max(300).optional(),
  ownerId: link, locationId: link, relatedRecordId: link, storyId: link,
  history: z.array(z.strictObject({
    storyId: z.uuid(), locationId: link, ownerId: link, condition: detail,
  })).max(100).optional(),
});

export const recordInput = recordValues.extend({ kind: worldRecordKindSchema });

export const recordCommand = z.discriminatedUnion("action", [
  recordValues.extend({ action: z.literal("version") }),
  recordValues.extend({ action: z.literal("edit"), versionId: z.uuid(), revision: z.int().positive() }),
  z.strictObject({ action: z.literal("approve"), versionId: z.uuid(), revision: z.int().positive().optional() }),
  z.strictObject({ action: z.literal("archive") }),
  z.strictObject({ action: z.literal("restore") }),
]);
