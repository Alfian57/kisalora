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

export const renderInput = z.strictObject({
  universeId: z.uuid(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  height: z.union([z.literal(720), z.literal(1080)]),
  clips: z.array(clipSchema).min(1).max(30),
  audio: z.array(audioSchema).max(10).default([]),
  subtitles: z.array(z.strictObject({
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    text: z.string().trim().min(1).max(500),
  }).refine((line) => line.endMs > line.startMs)).max(100).default([]),
}).refine((input) => input.clips.reduce((total, clip) => total + clip.trimEndMs - clip.trimStartMs, 0) > 0);

export const renderIdempotencyKey = z.string().regex(/^[A-Za-z0-9.:_-]{1,128}$/);
