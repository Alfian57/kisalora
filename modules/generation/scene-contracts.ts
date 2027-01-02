import { z } from "zod";
import {
  cameraAngleModes,
  cameraAnglePresets,
  cameraLensPresets,
  cameraMovementPresets,
} from "@/modules/story/camera-angles";
import { screenDirections } from "@/modules/story/production";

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

const bcp47Tag = z.string().trim().min(2).max(35).transform((value, ctx) => {
  try { return Intl.getCanonicalLocales(value)[0]!; }
  catch { ctx.addIssue({ code: "custom", message: "Invalid language tag." }); return z.NEVER; }
});

export const sceneGeneratePreviewInput = z.strictObject({
  prompt: z.string().trim().min(5).max(2000),
  modelCode: z.string().trim().min(1).max(40).default("llm-qwen-flash"),
  shotCount: z.number().int().min(2).max(10).default(4),
  tone: z.string().trim().min(1).max(80).default("cinematic"),
  pacing: z.enum(scenePacings).default("balanced"),
  language: bcp47Tag.default("id"),
  locationVersionId: z.uuid().nullable().default(null),
  characterVersionIds: z.array(z.uuid()).max(6).default([]),
  cameraAngleMode: z.enum(cameraAngleModes).default("auto"),
  cameraAngle: z.enum(cameraAnglePresets).nullable().default(null),
  includeDialogue: z.boolean().default(true),
  providerProcessingAccepted: z.literal(true).optional(),
});

export type SceneGeneratePreviewInput = z.infer<typeof sceneGeneratePreviewInput>;
export type SceneGeneratePreviewRawInput = z.input<typeof sceneGeneratePreviewInput>;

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
  cameraAngle: z.enum(cameraAnglePresets).optional(),
  cameraMovement: z.enum(cameraMovementPresets).optional(),
  cameraLens: z.enum(cameraLensPresets).optional(),
  screenDirection: z.enum(screenDirections).optional(),
  durationMs: z.number().int().min(1000).max(10_000),
  characterVersionId: z.uuid().nullable().default(null),
  castVersionIds: z.array(z.uuid()).max(6).optional(),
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
  lighting: z.string().trim().max(240).optional(),
  weather: z.string().trim().max(240).optional(),
});

export const sceneBlueprintSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(1000).default(""),
  locationVersionId: z.uuid().nullable().default(null),
  cameraAngleMode: z.enum(cameraAngleModes).default("auto"),
  cameraAngle: z.enum(cameraAnglePresets).nullable().default(null),
  before: sceneStateSchema.default({}),
  after: sceneStateSchema.default({}),
  transition: z.string().trim().max(500).default(""),
  shots: z.array(generatedShotSchema).min(1).max(10),
});

export type SceneBlueprint = z.infer<typeof sceneBlueprintSchema>;
export type GeneratedShot = z.infer<typeof generatedShotSchema>;

export const sceneGenerateCommitInput = z.strictObject({
  blueprint: sceneBlueprintSchema,
  jobId: z.uuid().optional(),
  acceptContextChange: z.literal(true).optional(),
});

export type SceneGenerateCommitInput = z.infer<typeof sceneGenerateCommitInput>;

export const sceneCutGrammars = [
  "continuous",
  "j-cut",
  "l-cut",
  "match-cut",
  "dissolve",
  "fade-black",
  "time-skip",
] as const;

export const authoredShotSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  action: z.string().trim().min(1).max(2000),
  camera: z.string().trim().max(160).default(""),
  cameraAngle: z.enum(cameraAnglePresets).optional(),
  cameraMovement: z.enum(cameraMovementPresets).optional(),
  cameraLens: z.enum(cameraLensPresets).optional(),
  screenDirection: z.enum(screenDirections).optional(),
  durationMs: z.number().int().min(1000).max(30_000),
  characterVersionId: z.uuid().nullable().default(null),
  castVersionIds: z.array(z.uuid()).max(6).optional(),
  visualPrompt: z.string().trim().max(2000).default(""),
  dialogue: z.array(generatedDialogueLineSchema).max(6).default([]),
}).refine(
  (shot) => shot.dialogue.every((line) => line.startMs < shot.durationMs && line.endMs <= shot.durationMs),
  { path: ["dialogue"], message: "Dialogue lines must fit within the shot duration." },
);

export const authoredSceneBlueprintSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(1000).default(""),
  locationVersionId: z.uuid().nullable().default(null),
  cameraAngleMode: z.enum(cameraAngleModes).default("auto"),
  cameraAngle: z.enum(cameraAnglePresets).nullable().default(null),
  before: sceneStateSchema.default({}),
  after: sceneStateSchema.default({}),
  transition: z.string().trim().max(500).default(""),
  cutGrammar: z.enum(sceneCutGrammars).default("continuous"),
  shots: z.array(authoredShotSchema).min(1).max(15),
});

export type AuthoredSceneBlueprint = z.infer<typeof authoredSceneBlueprintSchema>;
export type AuthoredShot = z.infer<typeof authoredShotSchema>;

export const authoredSceneCommitInput = z.strictObject({
  blueprint: authoredSceneBlueprintSchema,
  expectedStoryRevision: z.number().int().positive().optional(),
});

export type AuthoredSceneCommitInput = z.infer<typeof authoredSceneCommitInput>;

export const sceneResultSchema = z.object({
  kind: z.literal("scene"), storyId: z.uuid(), storyStamp: z.string(),
  provider: z.enum(["mock", "llm"]), modelCode: z.string(), modelDisplayName: z.string(),
  creditsCharged: z.number(), blueprint: sceneBlueprintSchema,
  qualityWarnings: z.array(z.enum(["requestGrounding", "repeatedBeat", "stateChange", "dialogueTiming", "dialogueRepeat"])).optional(),
  remainingSceneSlots: z.number(), maxShotsPerScene: z.number(),
  applied: z.object({ sceneId: z.uuid(), title: z.string(), shotIds: z.array(z.uuid()) }).optional(),
});
export type SceneResult = z.infer<typeof sceneResultSchema>;
