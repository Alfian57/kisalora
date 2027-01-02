import { z } from "zod";

const knownSource = z.enum(["upload", "mock", "elevenlabs", "vertex", "alibaba", "nexabot", "render", "extract"]);
export const assetQuery = z.object({
  folder: z.string().trim().max(80).optional(),
  q: z.string().trim().max(120).default(""),
  tag: z.string().trim().max(32).default(""),
  type: z.enum(["image", "audio", "video"]).optional(),
  audioCategory: z.enum(["voice", "sfx", "music", "dialogue", "dub", "isolated", "voice_change", "stems"]).optional(),
  source: knownSource.optional(),
  approved: z.enum(["yes", "no"]).optional(),
  archived: z.enum(["1"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  cursor: z.uuid().optional(),
});
export type AssetQuery = z.output<typeof assetQuery>;

export const assetMetadata = z.strictObject({
  folder: z.string().trim().max(80).optional(),
  parentAssetId: z.uuid().nullable().optional(),
  title: z.string().trim().max(120).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  originPrompt: z.string().trim().max(2000).optional(),
  originProvider: z.string().trim().max(120).optional(),
  archived: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);
export type AssetMetadata = z.output<typeof assetMetadata>;

export const bulkAssetIds = z
  .array(z.uuid())
  .min(1)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length);

export const bulkAssetCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("archive"), ids: bulkAssetIds }),
  z.strictObject({ action: z.literal("restore"), ids: bulkAssetIds }),
  z.strictObject({ action: z.literal("approve"), ids: bulkAssetIds }),
  z.strictObject({ action: z.literal("move"), ids: bulkAssetIds, folder: z.string().trim().max(80) }),
  z.strictObject({ action: z.literal("delete"), ids: bulkAssetIds }),
]);
export type BulkAssetCommand = z.output<typeof bulkAssetCommand>;

export const assetZipSelection = z.strictObject({
  ids: bulkAssetIds,
});
export type AssetZipSelection = z.output<typeof assetZipSelection>;
