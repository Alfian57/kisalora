import { z } from "zod";
import { themePresetIds, universeCreativeConfigSchema } from "./creative-config";

const projectLanguage = z.string().trim().min(2).max(35).refine((value) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}).transform((value) => Intl.getCanonicalLocales(value)[0]);

const baseDetails = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  genre: z.string().trim().max(80),
  projectLanguage,
};

const details = z.strictObject({
  ...baseDetails,
  description: baseDetails.description.default(""),
  genre: baseDetails.genre.default(""),
});

export const universeInput = details.extend({
  template: z.enum(["blank", "verdant"]).default("blank"),
  themePreset: z.enum(themePresetIds).optional(),
  creativeConfig: universeCreativeConfigSchema.optional(),
  templateId: z.uuid().optional(),
  folderId: z.uuid().optional(),
});

export const universeUpdate = z.strictObject(baseDetails).partial().extend({
  revision: z.number().int().positive(),
  coverAssetId: z.uuid().nullable().optional(),
  creativeConfig: universeCreativeConfigSchema.optional(),
}).refine((value) => Object.keys(value).length > 1);

export const universeId = z.uuid();
export const universeListQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  archived: z.coerce.boolean().optional(),
});
