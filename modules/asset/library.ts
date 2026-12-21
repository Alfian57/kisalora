import { z } from "zod";

const knownSource = z.enum(["upload", "mock", "fal", "render"]);
export const assetQuery = z.object({
  folder: z.string().trim().max(80).optional(),
  q: z.string().trim().max(120).default(""),
  tag: z.string().trim().max(32).default(""),
  type: z.enum(["image", "audio", "video"]).optional(),
  source: knownSource.optional(),
  approved: z.enum(["yes", "no"]).optional(),
  archived: z.enum(["1"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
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
