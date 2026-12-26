import { z } from "zod";

export const sceneTones = [
  "cinematic",
  "dramatic",
  "action",
  "mystery",
  "fantasy",
  "scifi",
  "cyberpunk",
  "horror",
  "thriller",
  "noir",
  "sliceOfLife",
  "comedy",
  "romance",
  "documentary",
  "historical",
  "anime",
  "emotional",
  "lighthearted",
] as const;

export const scenePacings = ["slow", "balanced", "fast"] as const;

export type BuiltInSceneTone = (typeof sceneTones)[number];
export type SceneTone = string;
export type ScenePacing = (typeof scenePacings)[number];

const bcp47Tag = z.string().trim().min(2).max(35).default("en");

export const sceneGeneratePreviewInput = z.strictObject({
  prompt: z.string().trim().min(5).max(2000),
  modelCode: z.string().trim().min(1).max(40).default("llm-deepseek-v3"),
  shotCount: z.number().int().min(2).max(10).default(4),
  tone: z.string().trim().min(1).max(80).default("cinematic"),
  pacing: z.enum(scenePacings).default("balanced"),
  language: bcp47Tag.default("id"),
  locationVersionId: z.uuid().nullable().default(null),
  characterVersionIds: z.array(z.uuid()).max(6).default([]),
  includeDialogue: z.boolean().default(true),
});

export type SceneGeneratePreviewInput = z.infer<typeof sceneGeneratePreviewInput>;

export const generatedDialogueLineSchema = z.strictObject({
  speaker: z.string().trim().min(1).max(120),
  text: z.string().trim().min(1).max(2000),
  spokenLanguage: bcp47Tag.default("id"),
  startMs: z.number().int().nonnegative().max(60_000),
  endMs: z.number().int().positive().max(60_000),
}).refine((line) => line.endMs > line.startMs, { path: ["endMs"], message: "End time must be after start time." });

export const generatedShotSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  action: z.string().trim().min(1).max(2000),
  camera: z.string().trim().max(160).default(""),
  durationMs: z.number().int().min(1000).max(60_000),
  characterVersionId: z.uuid().nullable().default(null),
  visualPrompt: z.string().trim().max(2000).default(""),
  dialogue: z.array(generatedDialogueLineSchema).max(4).default([]),
}).refine(
  (shot) => shot.dialogue.every((line) => line.startMs < shot.durationMs && line.endMs <= shot.durationMs),
  { path: ["dialogue"], message: "Dialogue lines must fit within the shot duration." },
);

const sceneStateSchema = z.strictObject({
  outfit: z.string().trim().max(240).optional(),
  props: z.string().trim().max(240).optional(),
  time: z.string().trim().max(240).optional(),
  condition: z.string().trim().max(240).optional(),
});

export const sceneBlueprintSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(1000).default(""),
  locationVersionId: z.uuid().nullable().default(null),
  before: sceneStateSchema.default({}),
  after: sceneStateSchema.default({}),
  transition: z.string().trim().max(500).default(""),
  shots: z.array(generatedShotSchema).min(1).max(10),
});

export type SceneBlueprint = z.infer<typeof sceneBlueprintSchema>;
export type GeneratedShot = z.infer<typeof generatedShotSchema>;

export const sceneGenerateCommitInput = z.strictObject({
  blueprint: sceneBlueprintSchema,
});

export type SceneGenerateCommitInput = z.infer<typeof sceneGenerateCommitInput>;
