import "server-only";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { browseAssets } from "@/modules/asset/service";
import { readUsage } from "@/modules/credit/usage";
import { quoteInput, jobInput } from "@/modules/generation/contracts";
import { sceneGenerateCommitInput, sceneGeneratePreviewInput } from "@/modules/generation/scene-contracts";
import { commitGeneratedScene, enqueueScene, quoteGeneratedScene } from "@/modules/generation/scene-generator";
import { createQuote, getJob, listModelsForAccount, submitJob } from "@/modules/generation/service";
import { cameraAngleModes, cameraAnglePresets, cameraLensPresets, cameraMovementPresets } from "@/modules/story/camera-angles";
import { updateDialogueLine } from "@/modules/story/dialogue";
import { editShot } from "@/modules/story/editing";
import { screenDirections, shotStatuses, videoAudioModes } from "@/modules/story/production";
import {
  addCharacterVersion,
  createCharacter,
  createLocation,
  listReferences,
} from "@/modules/story/references";
import {
  characterInput,
  characterVersionInput,
  dialogueUpdate,
  locationInput,
  sceneInput,
  shotInput,
  shotUpdate,
  storyInput,
} from "@/modules/story/schemas";
import { createScene, createShot, createStory, listStories, readStoryboard } from "@/modules/story/service";
import { readTimeline, saveTimeline } from "@/modules/timeline/service";
import { compositionSchema } from "@/modules/timeline/composition";
import { universeInput, universeListQuery, universeUpdate } from "@/modules/universe/schemas";
import { createUniverse, getUniverse, listUniverses, updateUniverse } from "@/modules/universe/service";
import { recordInput } from "@/modules/world/contracts";
import { createWorldRecord, listWorldRecords } from "@/modules/world/service";
import { byobMcpTools, makeMcpTool as makeSchema, type McpToolDefinition } from "./byob-tools";
import { productionMcpTools } from "./production-tools";
import { hasMcpScope, type McpAuthContext } from "./tokens";

export type { McpToolDefinition };

export type McpResourceDefinition = {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  read: (ctx: McpAuthContext) => Promise<unknown>;
};

const uuid = z.uuid();

const coreMcpTools: readonly McpToolDefinition[] = [
  // READ (12)
  makeSchema(
    "list_universes",
    "List creative universes (projects) accessible to the authenticated user.",
    "read",
    universeListQuery,
    {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max items to return (1-50)" },
        cursor: { type: "string", description: "Optional pagination cursor" },
        archived: { type: "boolean", description: "Include archived projects" },
      },
    },
    (ctx, args) => listUniverses(ctx.userId, args),
  ),
  makeSchema(
    "get_universe",
    "Get details for a single universe by ID.",
    "read",
    z.strictObject({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId"],
      properties: { universeId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => getUniverse(ctx.userId, args.universeId),
  ),
  makeSchema(
    "list_characters",
    "List characters and approved versions inside a universe.",
    "read",
    z.strictObject({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId"],
      properties: { universeId: { type: "string", format: "uuid" } },
    },
    async (ctx, args) => {
      const refs = await listReferences(ctx.userId, args.universeId);
      return { characters: refs.characters };
    },
  ),
  makeSchema(
    "list_locations",
    "List locations and approved versions inside a universe.",
    "read",
    z.strictObject({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId"],
      properties: { universeId: { type: "string", format: "uuid" } },
    },
    async (ctx, args) => {
      const refs = await listReferences(ctx.userId, args.universeId);
      return { locations: refs.locations };
    },
  ),
  makeSchema(
    "list_world_records",
    "List world codex records (built-in or custom universe categories) in a universe.",
    "read",
    z.strictObject({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId"],
      properties: { universeId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => listWorldRecords(ctx.userId, args.universeId),
  ),
  makeSchema(
    "list_stories",
    "List stories / episodes in a universe.",
    "read",
    z.strictObject({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId"],
      properties: { universeId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => listStories(ctx.userId, args.universeId),
  ),
  makeSchema(
    "get_story_workspace",
    "Get scenes, shots, and storyboard details for a story.",
    "read",
    z.strictObject({ storyId: uuid }),
    {
      type: "object",
      required: ["storyId"],
      properties: { storyId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => readStoryboard(ctx.userId, args.storyId),
  ),
  makeSchema(
    "get_timeline",
    "Read the multi-track editor timeline composition for a story.",
    "read",
    z.strictObject({ storyId: uuid }),
    {
      type: "object",
      required: ["storyId"],
      properties: { storyId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => readTimeline(ctx.userId, args.storyId),
  ),
  makeSchema(
    "list_assets",
    "List private media assets (images, videos, audio) inside a universe.",
    "read",
    z.strictObject({
      universeId: uuid,
      limit: z.number().int().min(1).max(50).default(20),
    }),
    {
      type: "object",
      required: ["universeId"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        limit: { type: "number" },
      },
    },
    (ctx, args) => browseAssets(ctx.userId, args.universeId, { limit: args.limit, q: "", tag: "" }),
  ),
  makeSchema(
    "list_ai_models",
    "List grouped active AI models (image, video, llm, audio) available on the user's plan. Reserve Kisalora credits for image/video/audio media; use your own client LLM with get_grounded_creative_context + commit_authored_scene for planning and prompt crafting at 0 credits.",
    "read",
    z.strictObject({ universeId: uuid.optional() }),
    { type: "object", properties: { universeId: { type: "string", format: "uuid" } } },
    (ctx, args) => listModelsForAccount(getDatabase(), ctx.userId, args.universeId),
  ),
  makeSchema(
    "get_generation_job",
    "Get the current status and metadata of a generation job.",
    "read",
    z.strictObject({ jobId: uuid }),
    {
      type: "object",
      required: ["jobId"],
      properties: { jobId: { type: "string", format: "uuid" } },
    },
    (ctx, args) => getJob(getDatabase(), ctx.userId, args.jobId),
  ),
  makeSchema(
    "get_account_usage",
    "Get the authenticated user's active plan, credit balance, project usage, and storage usage.",
    "read",
    z.strictObject({}),
    { type: "object", properties: {} },
    (ctx) => readUsage(getDatabase(), ctx.userId),
  ),

  // WRITE (12)
  makeSchema(
    "create_universe",
    "Create a new universe (project). Supports language 'en', 'id', or BCP-47 code and optional multi-genre themePreset or creativeConfig.",
    "write",
    universeInput,
    {
      type: "object",
      required: ["name", "projectLanguage"],
      properties: {
        name: { type: "string" },
        genre: { type: "string" },
        description: { type: "string" },
        projectLanguage: { type: "string", description: "BCP-47 language code, e.g. 'en' or 'id'" },
        themePreset: { type: "string", description: "Optional multi-genre starter preset ID" },
        creativeConfig: { type: "object", description: "Optional custom universe configuration" },
      },
    },
    (ctx, args) => createUniverse(ctx.userId, args),
  ),
  makeSchema(
    "update_universe",
    "Update name, genre, description, projectLanguage, creativeConfig, or cover asset of an existing universe.",
    "write",
    universeUpdate.extend({ universeId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId", "revision"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        name: { type: "string", minLength: 1, maxLength: 120 },
        description: { type: "string", maxLength: 2000 },
        genre: { type: "string", maxLength: 80 },
        projectLanguage: { type: "string", description: "BCP-47 language code, e.g. 'en' or 'id'" },
        coverAssetId: { type: ["string", "null"], format: "uuid" },
        creativeConfig: { type: "object", description: "Custom multi-genre universe configuration" },
      },
    },
    (ctx, { universeId, ...fields }) => updateUniverse(ctx.userId, universeId, fields),
  ),
  makeSchema(
    "create_character",
    "Create a new character with initial version inside a universe.",
    "write",
    characterInput.extend({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId", "name"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        name: { type: "string" },
        identity: { type: "string" },
        appearance: { type: "string" },
      },
    },
    (ctx, { universeId, ...fields }) => createCharacter(ctx.userId, universeId, fields),
  ),
  makeSchema(
    "update_character_version",
    "Add a new approved version to an existing character (supports binding `imageId`, `slots`, `profile`, `label`, `identity`, and `appearance`).",
    "write",
    characterVersionInput.extend({ characterId: uuid }),
    {
      type: "object",
      required: ["characterId", "identity"],
      properties: {
        characterId: { type: "string", format: "uuid" },
        label: { type: "string", maxLength: 80 },
        identity: { type: "string", minLength: 1, maxLength: 2000 },
        appearance: { type: "string", maxLength: 2000 },
        imageId: { type: ["string", "null"], format: "uuid" },
        profile: { type: "object" },
        slots: {
          type: "object",
          properties: {
            masterSheet: { type: "string", format: "uuid" },
            accessoriesSheet: { type: "string", format: "uuid" },
            faceOnly: { type: "string", format: "uuid" },
          },
        },
        slotNotes: { type: "object" },
      },
    },
    (ctx, { characterId, ...fields }) => addCharacterVersion(ctx.userId, characterId, fields),
  ),
  makeSchema(
    "create_location",
    "Create a new location inside a universe.",
    "write",
    locationInput.extend({ universeId: uuid }),
    {
      type: "object",
      required: ["universeId", "name"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        name: { type: "string" },
        description: { type: "string" },
      },
    },
    (ctx, { universeId, ...fields }) => createLocation(ctx.userId, universeId, fields),
  ),
  makeSchema(
    "create_world_record",
    "Create a world codex entry (any built-in or custom universe category slug).",
    "write",
    z.strictObject({ universeId: uuid, record: recordInput }),
    {
      type: "object",
      required: ["universeId", "record"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        record: { type: "object" },
      },
    },
    (ctx, args) => createWorldRecord(ctx.userId, args.universeId, args.record),
  ),
  makeSchema(
    "create_story",
    "Create a new story / episode inside a universe.",
    "write",
    storyInput.extend({ universeId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId", "title"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        title: { type: "string", minLength: 1, maxLength: 120 },
        synopsis: { type: "string", maxLength: 2000 },
        season: { type: ["integer", "null"], minimum: 1, maximum: 9999 },
        episode: { type: ["integer", "null"], minimum: 1, maximum: 9999 },
      },
    },
    (ctx, { universeId, ...fields }) => createStory(ctx.userId, universeId, fields),
  ),
  makeSchema(
    "create_scene",
    "Create a new scene inside a story.",
    "write",
    sceneInput.extend({ storyId: uuid }),
    {
      type: "object",
      required: ["storyId", "title"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        title: { type: "string" },
        summary: { type: "string" },
      },
    },
    (ctx, { storyId, ...fields }) => createScene(ctx.userId, storyId, fields),
  ),
  makeSchema(
    "create_shot",
    "Create a new shot inside a scene.",
    "write",
    shotInput.extend({ sceneId: uuid }),
    {
      type: "object",
      required: ["sceneId", "title"],
      properties: {
        sceneId: { type: "string", format: "uuid" },
        title: { type: "string" },
        action: { type: "string" },
        camera: { type: "string" },
        durationMs: { type: "number" },
      },
    },
    (ctx, { sceneId, ...fields }) => createShot(ctx.userId, sceneId, fields),
  ),
  makeSchema(
    "update_shot",
    "Update an existing shot's title, action, visualPrompt, camera, duration, characterVersionId, or production settings (including assigning approved pictureId/videoId takes, which automatically syncs tailFrameAssetId).",
    "write",
    shotUpdate.extend({ shotId: uuid }),
    {
      type: "object",
      required: ["shotId", "revision", "title", "action", "durationMs"],
      properties: {
        shotId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        title: { type: "string", minLength: 1, maxLength: 120 },
        action: { type: "string", minLength: 1, maxLength: 2000 },
        visualPrompt: { type: "string", maxLength: 2000 },
        camera: { type: "string", maxLength: 160 },
        durationMs: { type: "integer", minimum: 100, maximum: 60000 },
        characterVersionId: { type: ["string", "null"], format: "uuid" },
        production: {
          type: "object",
          properties: {
            status: { type: "string", enum: [...shotStatuses] },
            pictureId: { type: ["string", "null"], format: "uuid" },
            videoId: { type: ["string", "null"], format: "uuid" },
            cameraAngleMode: { type: "string", enum: [...cameraAngleModes] },
            cameraAngle: { type: ["string", "null"], enum: [...cameraAnglePresets, null] },
            cameraMovement: { type: ["string", "null"], enum: [...cameraMovementPresets, null] },
            cameraLens: { type: ["string", "null"], enum: [...cameraLensPresets, null] },
            screenDirection: { type: "string", enum: [...screenDirections] },
            castVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 16 },
            audioMode: { type: "string", enum: [...videoAudioModes] },
            motionTempo: { type: "string", enum: ["realtime_snappy", "natural", "dramatic_slow"] },
          },
        },
      },
    },
    (ctx, { shotId, ...fields }) => editShot(ctx.userId, shotId, fields),
  ),
  makeSchema(
    "update_dialogue_line",
    "Update an existing dialogue/subtitle line.",
    "write",
    dialogueUpdate.extend({ lineId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["lineId", "revision", "shotId", "speaker", "text", "spokenLanguage", "startMs", "endMs"],
      properties: {
        lineId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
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
    (ctx, { lineId, ...fields }) => updateDialogueLine(ctx.userId, lineId, fields),
  ),
  makeSchema(
    "update_timeline_clip",
    "Save an updated multi-track timeline composition for a story.",
    "write",
    z.strictObject({
      storyId: uuid,
      revision: z.number().int().min(0),
      composition: compositionSchema,
    }),
    {
      type: "object",
      required: ["storyId", "revision", "composition"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        revision: { type: "number" },
        composition: { type: "object" },
      },
    },
    (ctx, args) => saveTimeline(ctx.userId, args.storyId, { revision: args.revision, composition: args.composition }),
  ),

  // GENERATE (Server-LLM optional fallbacks + Media Generation)
  makeSchema(
    "quote_scene_blueprint",
    "[Optional Server-LLM Fallback] Quote a storyboard scene blueprint using a server LLM (consumes credits). Prefer get_grounded_creative_context + commit_authored_scene using your own client LLM at 0 credits unless the user explicitly asks for Kisalora's server LLM.",
    "generate",
    sceneGeneratePreviewInput.extend({ storyId: uuid }),
    {
      type: "object",
      required: ["storyId", "prompt"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        prompt: { type: "string" },
        modelCode: { type: "string" },
        shotCount: { type: "integer", minimum: 2, maximum: 10 },
        tone: { type: "string" }, pacing: { type: "string", enum: ["slow", "balanced", "fast"] },
        language: { type: "string" }, locationVersionId: { type: ["string", "null"], format: "uuid" },
        characterVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 6 },
        includeDialogue: { type: "boolean" }, providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { storyId, ...fields }) => quoteGeneratedScene(ctx.userId, storyId, fields),
  ),
  makeSchema(
    "generate_scene_blueprint",
    "[Optional Server-LLM Fallback] Queue a quoted server-LLM scene blueprint. Prefer commit_authored_scene (0 credits) when authoring with your own client LLM.",
    "generate", z.strictObject({ storyId: uuid, quoteId: uuid, idempotencyKey: z.string().min(8).max(128) }),
    { type: "object", required: ["storyId", "quoteId", "idempotencyKey"], properties: {
      storyId: { type: "string", format: "uuid" }, quoteId: { type: "string", format: "uuid" }, idempotencyKey: { type: "string" },
    } },
    (ctx, args) => enqueueScene(ctx.userId, args.storyId, args.quoteId, args.idempotencyKey),
  ),
  makeSchema(
    "commit_scene_blueprint",
    "[Optional Server-LLM Fallback] Commit a completed server-LLM scene blueprint job to its original story. For scenes authored by your own client LLM, use commit_authored_scene (0 credits).",
    "write", sceneGenerateCommitInput.extend({ storyId: uuid, jobId: uuid }),
    { type: "object", required: ["storyId", "jobId", "blueprint"], properties: {
      storyId: { type: "string", format: "uuid" }, jobId: { type: "string", format: "uuid" }, blueprint: { type: "object" },
    } },
    (ctx, { storyId, ...input }) => commitGeneratedScene(ctx.userId, storyId, input),
  ),
  makeSchema(
    "create_generation_quote",
    "Create a server-verified credit quote for an image, video, or audio generation job. Run run_media_preflight first (0 credits) to verify parameters and anti-slop warnings.",
    "generate",
    quoteInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId", "kind", "modelCode", "parameters"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        shotId: { type: "string", format: "uuid" },
        kind: { type: "string", enum: ["image", "video", "audio"] },
        modelCode: { type: "string", minLength: 1, maxLength: 40 },
        providerProcessingAccepted: { type: "boolean", const: true },
        referenceSelection: { type: "string", enum: ["manual", "auto"] },
        referenceVersionIds: {
          type: "array",
          items: { type: "string", format: "uuid" },
          maxItems: 14,
        },
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            prompt: { type: "string", maxLength: 4000 },
            negativePrompt: { type: "string", maxLength: 1000 },
            text: { type: "string", minLength: 1, maxLength: 5000 },
            language: { type: "string", enum: ["en", "id"] },
            voiceProfileCode: { type: "string", maxLength: 80 },
            feature: {
              type: "string",
              enum: ["general", "character", "world", "place", "scene", "shot", "editor"],
            },
            title: { type: "string", maxLength: 120 },
            folder: { type: "string", maxLength: 80 },
            aspectRatio: { type: "string", enum: ["1:1", "16:9", "9:16", "4:3", "3:4"] },
            durationSeconds: { type: "integer", minimum: 1, maximum: 180 },
            resolution: { type: "string", maxLength: 24 },
            endReferenceId: { type: "string", format: "uuid" },
            videoReferenceId: { type: "string", format: "uuid" },
            audioReferenceId: { type: "string", format: "uuid" },
            videoInputMode: {
              type: "string",
              enum: ["start_frame", "start_end_frame", "reference_ingredients", "multi_angle_sequence", "text_only"],
            },
            audioMode: { type: "string", enum: [...videoAudioModes] },
            cameraAngleMode: { type: "string", enum: [...cameraAngleModes] },
            cameraAngle: { type: ["string", "null"], enum: [...cameraAnglePresets, null] },
            generateAudio: { type: "boolean" },
            seed: { type: "integer", minimum: 0, maximum: 2147483647 },
            loop: { type: "boolean" },
            forceInstrumental: { type: "boolean" },
            sheetMode: { type: "string", enum: ["headless_3panel", "classic_turnaround"] },
            organicRealism: { type: "boolean" },
            characterVersionId: { type: "string", format: "uuid" },
            locationVersionId: { type: "string", format: "uuid" },
            worldRecordId: { type: "string", format: "uuid" },
            storyId: { type: "string", format: "uuid" },
            sceneId: { type: "string", format: "uuid" },
            targetSlot: { type: "string", maxLength: 24 },
            customLookIndex: { type: "integer", minimum: 0, maximum: 47 },
          },
        },
      },
    },
    (ctx, args) => createQuote(getDatabase(), ctx.userId, args),
  ),
  makeSchema(
    "submit_generation_job",
    "Submit a quoted AI generation job with an idempotency key.",
    "generate",
    jobInput.extend({ idempotencyKey: z.string().trim().min(8).max(128) }),
    {
      type: "object",
      required: ["quoteId", "idempotencyKey"],
      properties: {
        quoteId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string" },
        acknowledgedWarningIds: { type: "array", items: { type: "string" } },
      },
    },
    (ctx, { idempotencyKey, ...args }) => submitJob(getDatabase(), ctx.userId, args, idempotencyKey),
  ),
];

export const mcpTools: readonly McpToolDefinition[] = [
  ...coreMcpTools,
  ...byobMcpTools,
  ...productionMcpTools,
];

export const mcpResources: readonly McpResourceDefinition[] = [
  {
    uri: "kisalora://account/usage",
    name: "Account Usage",
    description: "Current plan, available AI credits, project limits, and storage usage.",
    mimeType: "application/json",
    async read(ctx) {
      if (!hasMcpScope(ctx, "read")) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      return readUsage(getDatabase(), ctx.userId);
    },
  },
  {
    uri: "kisalora://universes",
    name: "User Universes",
    description: "Summary list of universes accessible to the authenticated token owner.",
    mimeType: "application/json",
    async read(ctx) {
      if (!hasMcpScope(ctx, "read")) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
      return listUniverses(ctx.userId, universeListQuery.parse({ limit: 50 }));
    },
  },
];
