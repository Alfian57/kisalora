import { z } from "zod";

const title = z.string().trim().min(1).max(120);

export const characterVersionInput = z.strictObject({
  identity: z.string().trim().min(1).max(2000),
  appearance: z.string().trim().max(2000).default(""),
  imageId: z.uuid().nullable().default(null),
});

export const characterInput = characterVersionInput.extend({ name: title });

export const locationVersionInput = z.strictObject({
  description: z.string().trim().min(1).max(2000),
  imageId: z.uuid().nullable().default(null),
});

export const locationInput = locationVersionInput.extend({ name: title });

export const storyInput = z.strictObject({
  title,
  synopsis: z.string().trim().max(2000).default(""),
});

export const sceneInput = z.strictObject({
  title,
  summary: z.string().trim().max(1000).default(""),
  locationVersionId: z.uuid().nullable().default(null),
});

export const shotInput = z.strictObject({
  title,
  action: z.string().trim().min(1).max(2000),
  camera: z.string().trim().max(160).default(""),
  durationMs: z.number().int().min(100).max(60_000),
  characterVersionId: z.uuid().nullable().default(null),
});
