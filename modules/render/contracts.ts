import { z } from "zod";

const clipSchema = z.strictObject({
  assetId: z.uuid(),
  trimStartMs: z.number().int().min(0),
  trimEndMs: z.number().int().positive(),
}).refine((clip) => clip.trimEndMs > clip.trimStartMs);

const audioSchema = z.strictObject({
  assetId: z.uuid(),
  startMs: z.number().int().min(0),
  endMs: z.number().int().positive(),
  gain: z.number().min(0).max(2).default(1),
}).refine((track) => track.endMs > track.startMs);

const height = z.union([z.literal(720), z.literal(1080)]);
export const legacyRenderInput = z.strictObject({
  universeId: z.uuid(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  height,
  clips: z.array(clipSchema).min(1).max(30),
  audio: z.array(audioSchema).max(10).default([]),
  subtitles: z.array(z.strictObject({
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    text: z.string().trim().min(1).max(500),
  }).refine((line) => line.endMs > line.startMs)).max(100).default([]),
}).refine((input) => input.clips.reduce((total, clip) => total + clip.trimEndMs - clip.trimStartMs, 0) > 0);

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
});

export const renderInput = z.union([timelineRenderInput, legacyRenderInput, z.strictObject({ retryJobId: z.uuid() })]);
export type RenderRequest = z.infer<typeof renderInput>;
export type LegacyRenderRequest = z.infer<typeof legacyRenderInput>;
export type TimelineRenderRequest = z.infer<typeof timelineRenderInput>;
export const renderIdempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
