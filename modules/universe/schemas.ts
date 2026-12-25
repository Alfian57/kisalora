import { z } from "zod";

const projectLanguage = z.string().trim().min(2).max(35).refine((value) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}).transform((value) => Intl.getCanonicalLocales(value)[0]);

const details = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  genre: z.string().trim().max(80).default(""),
  projectLanguage,
});

export const universeInput = details.extend({
  template: z.enum(["blank", "verdant"]).default("blank"),
  templateId: z.uuid().optional(),
  folderId: z.uuid().optional(),
});

export const universeUpdate = details.partial().extend({
  revision: z.number().int().positive(),
  coverAssetId: z.uuid().nullable().optional(),
}).refine((value) => Object.keys(value).length > 1);
export const universeId = z.uuid();
export const universeListQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
