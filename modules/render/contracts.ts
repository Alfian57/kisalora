import { z } from "zod";

const height = z.union([z.literal(720), z.literal(1080)]);

export const masterAudioPresets = ["raw", "youtube_14", "cinema_24", "mobile_clarity"] as const;
export type MasterAudioPreset = (typeof masterAudioPresets)[number];

export const timelineRenderInput = z.strictObject({
  schemaVersion: z.literal(2),
  universeId: z.uuid(),
  storyId: z.uuid(),
  revision: z.number().int().positive(),
  range: z.strictObject({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
  }).refine(({ startMs, endMs }) => endMs - startMs >= 34),
  height,
  masterAudioPreset: z.enum(masterAudioPresets).optional(),
  embedAiProvenance: z.boolean().optional(),
  antiBandingExport: z.boolean().optional(),
});

export const renderInput = z.union([timelineRenderInput, z.strictObject({ retryJobId: z.uuid() })]);
export type RenderRequest = z.infer<typeof renderInput>;
export type TimelineRenderRequest = z.infer<typeof timelineRenderInput>;
export const renderIdempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
