import "server-only";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { assertWritesEnabled } from "@/lib/maintenance";
import { approveImage } from "@/modules/asset/service";
import { authoredSceneCommitInput, sceneCutGrammars } from "@/modules/generation/scene-contracts";
import { commitAuthoredScene } from "@/modules/generation/scene-generator";
import { masterAudioPresets, renderIdempotencyKey, timelineRenderInput } from "@/modules/render/contracts";
import { createRenderJob, listRenderJobs, readRenderJob } from "@/modules/render/service";
import { cameraAngleModes, cameraAnglePresets, cameraLensPresets, cameraMovementPresets } from "@/modules/story/camera-angles";
import { auditStoryContinuity } from "@/modules/story/continuity-audit";
import { createDialogueLine } from "@/modules/story/dialogue";
import { screenDirections } from "@/modules/story/production";
import { approveCharacter, approveLocation } from "@/modules/story/references";
import { dialogueInput } from "@/modules/story/schemas";
import { analyzeShotVisualConsistency } from "@/modules/story/visual-consistency";
import {
  buildGroundedCreativeContext,
  groundedCreativeContextInput,
  mediaPreflightInput,
  runMediaPreflightDryRun,
} from "./creative-context";
import { hasMcpScope, type McpAuthContext } from "./tokens";
import type { McpScope } from "./types";

export type McpToolDefinition = {
  name: string;
  description: string;
  scope: McpScope;
  inputSchema: Record<string, unknown>;
  run: (ctx: McpAuthContext, rawArgs: unknown) => Promise<unknown>;
};

const uuid = z.uuid();

export function makeMcpTool<T extends z.ZodType>(
  name: string,
  description: string,
  scope: McpScope,
  parser: T,
  inputSchema: Record<string, unknown>,
  handler: (ctx: McpAuthContext, args: z.output<T>) => Promise<unknown>,
): McpToolDefinition {
  return {
    name,
    description,
    scope,
    inputSchema,
    async run(ctx, rawArgs) {
      if (!hasMcpScope(ctx, scope)) {
        throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      }
      if (scope !== "read") {
        await assertWritesEnabled();
      }
      const parsed = parser.parse(rawArgs ?? {});
      return handler(ctx, parsed);
    },
  };
}

const mcpRenderJobInput = z.union([
  timelineRenderInput.extend({ idempotencyKey: renderIdempotencyKey }),
  z.strictObject({ retryJobId: uuid, idempotencyKey: renderIdempotencyKey }),
]);

export const byobMcpTools: readonly McpToolDefinition[] = [
  // READ — 0-credit BYOB grounding, QA, preflight, and render status (6)
  makeMcpTool(
    "get_grounded_creative_context",
    "0-credit BYOB grounding: returns universe RAG (style, approved characters & reference slots, locations, props, lore, previous beats, tail frame) plus native Model Prompt Skills and optional compiled prompt preview so your own LLM crafts scenes and prompts without server LLM calls.",
    "read",
    groundedCreativeContextInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        storyId: { type: "string", format: "uuid" },
        sceneId: { type: "string", format: "uuid" },
        shotId: { type: "string", format: "uuid" },
        characterVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 6 },
        locationVersionId: { type: "string", format: "uuid" },
        targetModelCode: { type: "string", minLength: 1, maxLength: 40 },
        kind: { type: "string", enum: ["image", "video", "audio", "llm"] },
        draftPrompt: { type: "string", maxLength: 2000 },
        videoInputMode: {
          type: "string",
          enum: ["start_frame", "start_end_frame", "reference_ingredients", "multi_angle_sequence", "text_only"],
        },
        organicRealism: { type: "boolean" },
        durationSeconds: { type: "integer", minimum: 1, maximum: 60 },
        hasVideoReference: { type: "boolean" },
      },
    },
    (ctx, args) => buildGroundedCreativeContext(ctx.userId, args),
  ),
  makeMcpTool(
    "run_continuity_audit",
    "0-credit deterministic 6-axis Scene Continuity Bridge & Shot Transition Audit (spatial jumps, temporal/lighting drift, wardrobe/prop continuity, camera-axis reversals, visual anchors).",
    "read",
    z.strictObject({ storyId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId"],
      properties: { storyId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => auditStoryContinuity(ctx.userId, args.storyId),
  ),
  makeMcpTool(
    "run_visual_consistency_check",
    "0-credit deterministic Sharp/FFmpeg visual consistency & 3-tier anti-slop audit for a shot (never invokes server Vision LLM).",
    "read",
    z.strictObject({ shotId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["shotId"],
      properties: { shotId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => analyzeShotVisualConsistency(ctx.userId, args.shotId),
  ),
  makeMcpTool(
    "run_media_preflight",
    "0-credit dry-run preflight before quoting image/video/audio generation: checks provider/plan availability, exact credit cost, anti-slop continuity warnings, and safety filter risks without reserving credits.",
    "read",
    mediaPreflightInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId", "kind", "modelCode"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        shotId: { type: "string", format: "uuid" },
        kind: { type: "string", enum: ["image", "video", "audio"] },
        modelCode: { type: "string", minLength: 1, maxLength: 40 },
        prompt: { type: "string", maxLength: 4000 },
        text: { type: "string", maxLength: 4000 },
        referenceVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 14 },
        endReferenceId: { type: ["string", "null"], format: "uuid" },
        videoReferenceId: { type: ["string", "null"], format: "uuid" },
        audioReferenceId: { type: ["string", "null"], format: "uuid" },
        durationSeconds: { type: "integer", minimum: 1, maximum: 60 },
        resolution: { type: "string", maxLength: 24 },
        generateAudio: { type: "boolean" },
        videoInputMode: {
          type: "string",
          enum: ["start_frame", "start_end_frame", "reference_ingredients", "multi_angle_sequence", "text_only"],
        },
      },
    },
    (ctx, args) => runMediaPreflightDryRun(ctx.userId, args),
  ),
  makeMcpTool(
    "get_render_job",
    "Read the status, watermark flag, and output asset ID of an MP4 render job.",
    "read",
    z.strictObject({ renderJobId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["renderJobId"],
      properties: { renderJobId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => readRenderJob(getDatabase(), ctx.userId, args.renderJobId),
  ),
  makeMcpTool(
    "list_render_jobs",
    "List recent MP4 render jobs for the authenticated owner, optionally filtered by storyId.",
    "read",
    z.strictObject({ storyId: uuid.optional() }),
    {
      type: "object",
      additionalProperties: false,
      properties: { storyId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => listRenderJobs(getDatabase(), ctx.userId, args.storyId ?? null),
  ),

  // WRITE — 0-credit BYOB scene authoring, dialogue creation, and approvals (5)
  makeMcpTool(
    "commit_authored_scene",
    "PREFERRED 0-credit BYOB scene commit: atomically validates and saves a full scene blueprint (1-15 shots, 1000-30000ms each, dialogue, continuity state) authored directly by your own client LLM without calling any server LLM.",
    "write",
    authoredSceneCommitInput.extend({ storyId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "blueprint"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        expectedStoryRevision: { type: "integer", minimum: 1 },
        blueprint: {
          type: "object",
          additionalProperties: false,
          required: ["title", "shots"],
          properties: {
            title: { type: "string", minLength: 1, maxLength: 120 },
            summary: { type: "string", maxLength: 1000 },
            locationVersionId: { type: ["string", "null"], format: "uuid" },
            cameraAngleMode: { type: "string", enum: [...cameraAngleModes] },
            cameraAngle: { type: ["string", "null"], enum: [...cameraAnglePresets, null] },
            before: { type: "object" },
            after: { type: "object" },
            transition: { type: "string", maxLength: 500 },
            cutGrammar: { type: "string", enum: [...sceneCutGrammars] },
            shots: {
              type: "array",
              minItems: 1,
              maxItems: 15,
              items: {
                type: "object",
                required: ["title", "action", "durationMs"],
                properties: {
                  title: { type: "string", minLength: 1, maxLength: 120 },
                  action: { type: "string", minLength: 1, maxLength: 2000 },
                  camera: { type: "string", maxLength: 160 },
                  cameraAngle: { type: "string", enum: [...cameraAnglePresets] },
                  cameraMovement: { type: "string", enum: [...cameraMovementPresets] },
                  cameraLens: { type: "string", enum: [...cameraLensPresets] },
                  screenDirection: { type: "string", enum: [...screenDirections] },
                  durationMs: { type: "integer", minimum: 1000, maximum: 30000 },
                  characterVersionId: { type: ["string", "null"], format: "uuid" },
                  castVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 6 },
                  visualPrompt: { type: "string", maxLength: 2000 },
                  dialogue: {
                    type: "array",
                    maxItems: 6,
                    items: {
                      type: "object",
                      required: ["speaker", "text", "startMs", "endMs"],
                      properties: {
                        speaker: { type: "string", minLength: 1, maxLength: 120 },
                        text: { type: "string", minLength: 1, maxLength: 2000 },
                        spokenLanguage: { type: "string", minLength: 2, maxLength: 35 },
                        startMs: { type: "integer", minimum: 0, maximum: 60000 },
                        endMs: { type: "integer", minimum: 1, maximum: 60000 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    (ctx, { storyId, ...input }) => commitAuthoredScene(ctx.userId, storyId, input),
  ),
  makeMcpTool(
    "create_dialogue_line",
    "Add a new spoken dialogue/subtitle line to a shot inside a story.",
    "write",
    dialogueInput.extend({ storyId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "shotId", "speaker", "text", "spokenLanguage", "startMs", "endMs"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        shotId: { type: "string", format: "uuid" },
        speaker: { type: "string", minLength: 1, maxLength: 120 },
        text: { type: "string", minLength: 1, maxLength: 2000 },
        spokenLanguage: { type: "string", description: "BCP-47 language tag, e.g. 'en' or 'id'" },
        voiceProfileCode: { type: "string", minLength: 1, maxLength: 80, pattern: "^[a-zA-Z0-9._-]+$" },
        voiceProfileVersion: { type: "integer", minimum: 1, maximum: 2147483647 },
        audioId: { type: ["string", "null"], format: "uuid" },
        startMs: { type: "integer", minimum: 0, maximum: 1800000 },
        endMs: { type: "integer", minimum: 1, maximum: 1800000 },
      },
    },
    (ctx, { storyId, ...fields }) => createDialogueLine(ctx.userId, storyId, fields),
  ),
  makeMcpTool(
    "approve_asset",
    "Approve a ready image, video, or audio asset (automatically approves extracted video tail frames and binds generated character reference slots).",
    "write",
    z.strictObject({ assetId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["assetId"],
      properties: { assetId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => approveImage(ctx.userId, args.assetId),
  ),
  makeMcpTool(
    "approve_character_version",
    "Approve a draft character version so it can be referenced in scenes, shots, and generation quotes.",
    "write",
    z.strictObject({
      versionId: uuid,
      revision: z.number().int().positive().optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["versionId"],
      properties: {
        versionId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
      },
    },
    (ctx, args) => approveCharacter(ctx.userId, args.versionId, args.revision),
  ),
  makeMcpTool(
    "approve_location_version",
    "Approve a draft location version so it can be referenced in scenes, shots, and generation quotes.",
    "write",
    z.strictObject({
      versionId: uuid,
      revision: z.number().int().positive().optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["versionId"],
      properties: {
        versionId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
      },
    },
    (ctx, args) => approveLocation(ctx.userId, args.versionId, args.revision),
  ),

  // GENERATE — FFmpeg MP4 render export worker queue (1)
  makeMcpTool(
    "create_render_job",
    "Queue a server-side FFmpeg MP4 render export from a saved story timeline revision (0 AI credits; uses monthly render quota & storage). Poll get_render_job for completion.",
    "generate",
    mcpRenderJobInput,
    {
      type: "object",
      required: ["idempotencyKey"],
      properties: {
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        schemaVersion: { type: "integer", enum: [2] },
        universeId: { type: "string", format: "uuid" },
        storyId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        range: {
          type: "object",
          required: ["startMs", "endMs"],
          properties: {
            startMs: { type: "integer", minimum: 0 },
            endMs: { type: "integer", minimum: 34 },
          },
        },
        height: { type: "integer", enum: [720, 1080] },
        masterAudioPreset: { type: "string", enum: [...masterAudioPresets] },
        embedAiProvenance: { type: "boolean" },
        antiBandingExport: { type: "boolean" },
        retryJobId: { type: "string", format: "uuid" },
      },
    },
    (ctx, args) => {
      const { idempotencyKey, ...request } = args;
      return createRenderJob(getDatabase(), ctx.userId, request, idempotencyKey);
    },
  ),
];
