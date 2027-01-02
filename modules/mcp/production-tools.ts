import "server-only";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  autoCaptionInputSchema,
  enqueueCaption,
  quoteAutoCaption,
} from "@/modules/generation/auto-caption-service";
import { idempotencyKey } from "@/modules/generation/contracts";
import { queueAssetMaskInpaint } from "@/modules/generation/multi-take";
import { queueAssetOutpaint } from "@/modules/generation/outpaint";
import { cropAssetTelephoto, queueKeyframeVariants } from "@/modules/generation/pixel-tools";
import { cameraAngleModes, cameraAnglePresets } from "@/modules/story/camera-angles";
import { editScene, editShot, reorderScenes, reorderShots } from "@/modules/story/editing";
import { addLocationVersion } from "@/modules/story/references";
import { locationVersionInput, reorderInput, sceneUpdate } from "@/modules/story/schemas";
import { queueContinuousRoomToneBed } from "@/modules/timeline/room-tone";
import { applyGeneratedCaptions } from "@/modules/timeline/service";
import { textPresets } from "@/modules/timeline/text";
import {
  bindDesignedVoiceToCharacter,
  designVoiceFromCharacterPersona,
} from "@/modules/voice/service";
import {
  assetPreviewInput,
  buildAssetPreviewForMcp,
  normalizedMaskRegionSchema,
  renderMaskBase64ForAssetRegions,
} from "./asset-preview";
import { makeMcpTool, type McpToolDefinition } from "./byob-tools";

const uuid = z.uuid();

const sceneStateJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    outfit: { type: "string", maxLength: 240 },
    props: { type: "string", maxLength: 240 },
    time: { type: "string", maxLength: 240 },
    condition: { type: "string", maxLength: 240 },
    weather: { type: "string", maxLength: 240 },
    lighting: { type: "string", maxLength: 240 },
  },
};

const mcpMaskInpaintInput = z
  .strictObject({
    assetId: uuid,
    idempotencyKey,
    prompt: z.string().trim().min(3).max(1500),
    maskBase64Png: z.string().min(32).max(1_500_000).optional(),
    maskRegions: z.array(normalizedMaskRegionSchema).min(1).max(8).optional(),
    modelCode: z.string().trim().min(1).max(40).optional(),
    providerProcessingAccepted: z.literal(true).optional(),
  })
  .refine(
    (v) => Boolean(v.maskBase64Png) !== Boolean(v.maskRegions),
    { message: "Provide exactly one of maskBase64Png or maskRegions." },
  );

const mcpAutoCaptionQuoteInput = z
  .strictObject({
    storyId: uuid,
    scope: z.enum(["timeline", "selection", "range"]).default("timeline"),
    clipIds: z.array(uuid).max(64).default([]),
    range: z
      .strictObject({
        startMs: z.number().int().min(0),
        endMs: z.number().int().positive(),
      })
      .refine((r) => r.endMs > r.startMs)
      .optional(),
    language: z.string().trim().min(2).max(16).default("auto"),
    stylePreset: z.enum(textPresets).default("karaoke"),
    maxWordsPerCue: z.number().int().min(2).max(14).default(6),
    replaceExisting: z.boolean().default(true),
    providerProcessingAccepted: z.literal(true).optional(),
  })
  .refine((input) => input.scope !== "range" || Boolean(input.range), {
    path: ["range"],
    message: "Range required.",
  })
  .refine((input) => input.scope !== "selection" || input.clipIds.length > 0, {
    path: ["clipIds"],
    message: "Select at least one clip.",
  });

const mcpDesignVoiceInput = z
  .strictObject({
    characterId: uuid,
    idempotencyKey: idempotencyKey.optional(),
    customVibe: z.string().trim().max(500).optional(),
    sampleText: z.string().trim().max(480).optional(),
    language: z.enum(["en", "id"]).optional(),
    quoteOnly: z.boolean().optional(),
    providerProcessingAccepted: z.literal(true).optional(),
  })
  .refine((v) => v.quoteOnly === true || Boolean(v.idempotencyKey), {
    path: ["idempotencyKey"],
    message: "idempotencyKey is required unless quoteOnly is true.",
  });

export const productionMcpTools: readonly McpToolDefinition[] = [
  // GAP 4 — Multimodal visual inspection (READ, 0 credits)
  makeMcpTool(
    "inspect_asset_preview",
    "0-credit visual inspection for multimodal MCP clients: returns asset metadata AND a compact downscaled WebP image content block for an owned/accessible ready image or video frame (captured via FFmpeg at timestampMs or extracted tail frame).",
    "read",
    assetPreviewInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["universeId", "assetId"],
      properties: {
        universeId: { type: "string", format: "uuid" },
        assetId: { type: "string", format: "uuid" },
        maxDimension: {
          type: "integer",
          minimum: 128,
          maximum: 1024,
          description: "Max width/height in pixels for the downscaled WebP preview (default 768).",
        },
        timestampMs: {
          type: "integer",
          minimum: 0,
          maximum: 600000,
          description: "Optional frame timestamp in ms for video assets.",
        },
      },
    },
    (ctx, args) => buildAssetPreviewForMcp(ctx.userId, args),
  ),

  // GAP 1 — Scene & Location Version Editing (WRITE, 0 credits)
  makeMcpTool(
    "update_scene",
    "Update an existing scene's title, summary, locationVersionId, camera angle, before/after continuity state, and transition note (optimistic revision check).",
    "write",
    sceneUpdate.extend({ sceneId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["sceneId", "revision", "title", "before", "after", "transition"],
      properties: {
        sceneId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        title: { type: "string", minLength: 1, maxLength: 120 },
        summary: { type: "string", maxLength: 1000 },
        locationVersionId: { type: ["string", "null"], format: "uuid" },
        cameraAngleMode: { type: "string", enum: [...cameraAngleModes] },
        cameraAngle: { type: ["string", "null"], enum: [...cameraAnglePresets, null] },
        before: sceneStateJsonSchema,
        after: sceneStateJsonSchema,
        transition: { type: "string", maxLength: 500 },
      },
    },
    (ctx, { sceneId, ...fields }) => editScene(ctx.userId, sceneId, fields),
  ),
  makeMcpTool(
    "delete_scene",
    "Soft-delete an existing scene inside a story (optimistic revision check).",
    "write",
    z.strictObject({ sceneId: uuid, revision: z.number().int().positive() }),
    {
      type: "object",
      additionalProperties: false,
      required: ["sceneId", "revision"],
      properties: {
        sceneId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
      },
    },
    (ctx, { sceneId, revision }) => editScene(ctx.userId, sceneId, { revision }),
  ),
  makeMcpTool(
    "update_location_version",
    "Add a new approved version to an existing location, allowing MCP agents to bind approved generated location images (`imageId` / `details.referenceImageIds`) and refine lighting, weather, sound, or spatial anchor details.",
    "write",
    locationVersionInput.extend({ locationId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["locationId", "description"],
      properties: {
        locationId: { type: "string", format: "uuid" },
        description: { type: "string", minLength: 1, maxLength: 2000 },
        imageId: { type: ["string", "null"], format: "uuid" },
        details: {
          type: "object",
          properties: {
            region: { type: "string", maxLength: 400 },
            space: { type: "string", enum: ["interior", "exterior", "both"] },
            landmarks: { type: "string", maxLength: 400 },
            time: { type: "string", maxLength: 400 },
            weather: { type: "string", maxLength: 400 },
            lighting: { type: "string", maxLength: 400 },
            sound: { type: "string", maxLength: 400 },
            constraints: { type: "string", maxLength: 400 },
            spatialAnchor: { type: "string", maxLength: 400 },
            motivatedLightSource: { type: "string", maxLength: 400 },
            perspectiveMode: { type: "string", enum: ["three_quarter", "front_back", "wide"] },
            environmentState: { type: "string", enum: ["base", "damaged", "night", "weather_shift", "custom"] },
            parentLocationId: { type: ["string", "null"], format: "uuid" },
            regionId: { type: ["string", "null"], format: "uuid" },
            referenceImageIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 6 },
          },
        },
      },
    },
    (ctx, { locationId, ...fields }) => addLocationVersion(ctx.userId, locationId, fields),
  ),

  // GAP 2 — Shot Deletion & Shot/Scene Reordering (WRITE, 0 credits)
  makeMcpTool(
    "delete_shot",
    "Soft-delete an existing shot inside a scene (optimistic revision check).",
    "write",
    z.strictObject({ shotId: uuid, revision: z.number().int().positive() }),
    {
      type: "object",
      additionalProperties: false,
      required: ["shotId", "revision"],
      properties: {
        shotId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
      },
    },
    (ctx, { shotId, revision }) => editShot(ctx.userId, shotId, { revision }),
  ),
  makeMcpTool(
    "reorder_shots",
    "Reorder all active shots inside a scene by supplying their exact UUIDs in the desired order plus the current scene revision.",
    "write",
    reorderInput.extend({ sceneId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["sceneId", "revision", "ids"],
      properties: {
        sceneId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        ids: { type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 300 },
      },
    },
    (ctx, { sceneId, ids, revision }) => reorderShots(ctx.userId, sceneId, { ids, revision }),
  ),
  makeMcpTool(
    "reorder_scenes",
    "Reorder all active scenes inside a story by supplying their exact UUIDs in the desired order plus the current story revision.",
    "write",
    reorderInput.extend({ storyId: uuid }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "revision", "ids"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 1 },
        ids: { type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 300 },
      },
    },
    (ctx, { storyId, ids, revision }) => reorderScenes(ctx.userId, storyId, { ids, revision }),
  ),

  // GAP 3 — Interactive Visual, Keyframe, Caption & Audio Production Tools
  makeMcpTool(
    "crop_asset_telephoto",
    "0-credit Sharp Lanczos3 telephoto punch-in crop on an owned ready image asset (supports normalized 0..1 coordinates and optional shot take attachment).",
    "write",
    z.strictObject({
      assetId: uuid,
      left: z.number().min(0),
      top: z.number().min(0),
      width: z.number().positive(),
      height: z.number().positive(),
      normalized: z.boolean().default(true),
      outputWidth: z.number().int().min(64).max(2048).optional(),
      outputHeight: z.number().int().min(64).max(2048).optional(),
      title: z.string().trim().min(1).max(120).optional(),
      attachToShotId: uuid.optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["assetId", "left", "top", "width", "height"],
      properties: {
        assetId: { type: "string", format: "uuid" },
        left: { type: "number", minimum: 0 },
        top: { type: "number", minimum: 0 },
        width: { type: "number", exclusiveMinimum: 0 },
        height: { type: "number", exclusiveMinimum: 0 },
        normalized: { type: "boolean", description: "True (default) for 0..1 normalized fractions; false for raw pixels." },
        outputWidth: { type: "integer", minimum: 64, maximum: 2048 },
        outputHeight: { type: "integer", minimum: 64, maximum: 2048 },
        title: { type: "string", minLength: 1, maxLength: 120 },
        attachToShotId: { type: "string", format: "uuid" },
      },
    },
    (ctx, { assetId, ...fields }) => cropAssetTelephoto(getDatabase(), ctx.userId, assetId, fields),
  ),
  makeMcpTool(
    "queue_asset_outpaint",
    "Queue zero-drift AI keyframe outpainting (e.g., 16:9 <-> 9:16, 1:1, 4:5) using an active mask-inpaint capable model while keeping original center pixels exact diff === 0.",
    "generate",
    z.strictObject({
      assetId: uuid,
      idempotencyKey,
      targetAspect: z.enum(["9:16", "16:9", "1:1", "4:5"]).default("9:16"),
      prompt: z.string().trim().max(500).optional(),
      modelCode: z.string().trim().min(1).max(40).optional(),
      shotId: uuid.optional(),
      providerProcessingAccepted: z.literal(true).optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["assetId", "idempotencyKey"],
      properties: {
        assetId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        targetAspect: { type: "string", enum: ["9:16", "16:9", "1:1", "4:5"] },
        prompt: { type: "string", maxLength: 500 },
        modelCode: { type: "string", minLength: 1, maxLength: 40 },
        shotId: { type: "string", format: "uuid" },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { assetId, idempotencyKey: key, ...fields }) =>
      queueAssetOutpaint(getDatabase(), ctx.userId, assetId, fields, key),
  ),
  makeMcpTool(
    "queue_asset_mask_inpaint",
    "Queue localized zero-drift mask inpainting on an approved image asset. Supply either `maskRegions` (1-8 normalized 0..1 boxes rendered server-side into a binary mask—recommended for AI agents after `inspect_asset_preview`) OR `maskBase64Png`.",
    "generate",
    mcpMaskInpaintInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["assetId", "idempotencyKey", "prompt"],
      properties: {
        assetId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        prompt: { type: "string", minLength: 3, maxLength: 1500 },
        maskBase64Png: { type: "string", minLength: 32, maxLength: 1500000 },
        maskRegions: {
          type: "array",
          minItems: 1,
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["left", "top", "width", "height"],
            properties: {
              left: { type: "number", minimum: 0, maximum: 0.99 },
              top: { type: "number", minimum: 0, maximum: 0.99 },
              width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
              height: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            },
          },
        },
        modelCode: { type: "string", minLength: 1, maxLength: 40 },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    async (ctx, { assetId, idempotencyKey: key, maskBase64Png, maskRegions, prompt, modelCode, providerProcessingAccepted }) => {
      const resolvedMask = maskBase64Png
        ?? await renderMaskBase64ForAssetRegions(ctx.userId, assetId, maskRegions!);
      return queueAssetMaskInpaint(
        getDatabase(),
        ctx.userId,
        assetId,
        { maskBase64Png: resolvedMask, prompt, modelCode, providerProcessingAccepted },
        key,
      );
    },
  ),
  makeMcpTool(
    "queue_keyframe_variants",
    "Queue 4-Up Keyframe Variants for a shot: `budget` mode (1x credit, all plans) generates a 2x2 grid auto-sliced at 0 credits into 4 takes; `pro` mode (paid plans) queues 2-4 parallel seeded full-res takes.",
    "generate",
    z.strictObject({
      shotId: uuid,
      idempotencyKey,
      mode: z.enum(["budget", "pro"]).default("budget"),
      variantCount: z.number().int().min(2).max(4).optional(),
      modelCode: z.string().trim().min(1).max(40).optional(),
      prompt: z.string().trim().max(1800).optional(),
      referenceVersionIds: z.array(uuid).max(6).optional(),
      providerProcessingAccepted: z.literal(true).optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["shotId", "idempotencyKey"],
      properties: {
        shotId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        mode: { type: "string", enum: ["budget", "pro"] },
        variantCount: { type: "integer", minimum: 2, maximum: 4 },
        modelCode: { type: "string", minLength: 1, maxLength: 40 },
        prompt: { type: "string", maxLength: 1800 },
        referenceVersionIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 6 },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { shotId, idempotencyKey: key, ...fields }) =>
      queueKeyframeVariants(getDatabase(), ctx.userId, shotId, fields, key),
  ),
  makeMcpTool(
    "quote_auto_caption",
    "Quote AI Auto-Caption transcription (ElevenLabs Scribe v3) for audible tracks on a story timeline, checking plan entitlement, audio presence, duration, and credit cost.",
    "generate",
    mcpAutoCaptionQuoteInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        scope: { type: "string", enum: ["timeline", "selection", "range"] },
        clipIds: { type: "array", items: { type: "string", format: "uuid" }, maxItems: 64 },
        range: {
          type: "object",
          additionalProperties: false,
          required: ["startMs", "endMs"],
          properties: {
            startMs: { type: "integer", minimum: 0 },
            endMs: { type: "integer", minimum: 1 },
          },
        },
        language: { type: "string", minLength: 2, maxLength: 16 },
        stylePreset: { type: "string", enum: [...textPresets] },
        maxWordsPerCue: { type: "integer", minimum: 2, maximum: 14 },
        replaceExisting: { type: "boolean" },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { storyId, ...fields }) => quoteAutoCaption(ctx.userId, storyId, autoCaptionInputSchema.parse(fields)),
  ),
  makeMcpTool(
    "enqueue_auto_caption",
    "Queue a quoted Auto-Caption transcription job onto the worker (poll `get_generation_job`, then apply with `apply_auto_captions`).",
    "generate",
    z.strictObject({
      storyId: uuid,
      quoteId: uuid,
      idempotencyKey,
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "quoteId", "idempotencyKey"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        quoteId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
    (ctx, args) => enqueueCaption(ctx.userId, args.storyId, args.quoteId, args.idempotencyKey),
  ),
  makeMcpTool(
    "apply_auto_captions",
    "Apply completed Auto-Caption subtitle clips from a finished caption job directly onto the story's timeline.",
    "write",
    z.strictObject({
      storyId: uuid,
      jobId: uuid,
      revision: z.number().int().nonnegative(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "jobId", "revision"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        jobId: { type: "string", format: "uuid" },
        revision: { type: "integer", minimum: 0 },
      },
    },
    (ctx, args) => applyGeneratedCaptions(ctx.userId, args.storyId, args.jobId, args.revision),
  ),
  makeMcpTool(
    "queue_room_tone",
    "Generate a seamless loopable Room-Tone / Environmental Ambience SFX bed grounded in the story/scene's Location Bible (auto-selects active ElevenLabs or NexaBot SFX model).",
    "generate",
    z.strictObject({
      storyId: uuid,
      idempotencyKey,
      sceneId: uuid.optional(),
      durationSeconds: z.number().int().min(5).max(22).optional(),
      customAmbienceNote: z.string().trim().max(240).optional(),
      providerProcessingAccepted: z.literal(true).optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["storyId", "idempotencyKey"],
      properties: {
        storyId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        sceneId: { type: "string", format: "uuid" },
        durationSeconds: { type: "integer", minimum: 5, maximum: 22 },
        customAmbienceNote: { type: "string", maxLength: 240 },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { storyId, ...fields }) => queueContinuousRoomToneBed(ctx.userId, storyId, fields),
  ),
  makeMcpTool(
    "design_character_voice",
    "Design a custom character voice preview from the character's persona & vibe (or pass `quoteOnly: true` for a credit preview). Poll `get_generation_job` then call `bind_character_voice`.",
    "generate",
    mcpDesignVoiceInput,
    {
      type: "object",
      additionalProperties: false,
      required: ["characterId"],
      properties: {
        characterId: { type: "string", format: "uuid" },
        idempotencyKey: { type: "string", minLength: 1, maxLength: 128 },
        customVibe: { type: "string", maxLength: 500 },
        sampleText: { type: "string", maxLength: 480 },
        language: { type: "string", enum: ["en", "id"] },
        quoteOnly: { type: "boolean" },
        providerProcessingAccepted: { type: "boolean", const: true },
      },
    },
    (ctx, { characterId, idempotencyKey: key, ...fields }) =>
      designVoiceFromCharacterPersona(ctx.userId, characterId, fields, key),
  ),
  makeMcpTool(
    "bind_character_voice",
    "Bind a generated or curated `providerVoiceId` onto a character's canonical approved voice profile so all future dialogue stays voice-locked.",
    "write",
    z.strictObject({
      characterId: uuid,
      providerVoiceId: z.string().trim().min(1).max(80),
      sampleAssetId: uuid.nullable().optional(),
      language: z.enum(["en", "id"]).optional(),
      vibeNotes: z.string().trim().max(1000).optional(),
    }),
    {
      type: "object",
      additionalProperties: false,
      required: ["characterId", "providerVoiceId"],
      properties: {
        characterId: { type: "string", format: "uuid" },
        providerVoiceId: { type: "string", minLength: 1, maxLength: 80 },
        sampleAssetId: { type: ["string", "null"], format: "uuid" },
        language: { type: "string", enum: ["en", "id"] },
        vibeNotes: { type: "string", maxLength: 1000 },
      },
    },
    (ctx, { characterId, ...fields }) => bindDesignedVoiceToCharacter(ctx.userId, characterId, fields),
  ),
];
