import "server-only";
import { and, count, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  aiProviderSpendLedger,
  generationQuotes,
  stories,
  storedImages,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { ORGANIC_REALISM_DIRECTIVE } from "@/modules/ai/model-prompt-skills";
import {
  calculateLlmActualMicroUsd,
  commitProviderSpendById,
  llmBudgetQuote,
  releaseProviderSpendById,
  reserveProviderSpend,
} from "@/modules/generation/budget";
import { selectCharacterImageModel } from "@/modules/generation/character-slot";
import { moderateContent, ModerationError } from "@/modules/generation/moderation";
import { isLlmSupportedProvider } from "@/modules/generation/model-registry";
import {
  DEFAULT_VISION_LLM_PRIORITY,
  resolveAvailableModel,
} from "@/modules/generation/provider-availability";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";
import {
  extractJsonObject,
  generateLlmCompletion,
  getLlmProviderMode,
} from "@/modules/generation/providers/llm";
import { createQuote, listModels, submitJob } from "@/modules/generation/service";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { editUniverseContent } from "@/modules/universe/service";

const MAX_SKETCH_BYTES = 6 * 1024 * 1024;

export const faceFunnelInputSchema = z.strictObject({
  mode: z.literal("face_funnel"),
  characterName: z.string().trim().min(1).max(80),
  archetypeNotes: z.string().trim().min(3).max(600),
  wardrobeHint: z.string().trim().max(240).optional(),
  organicRealism: z.boolean().default(true),
  providerProcessingAccepted: z.literal(true).optional(),
});

export const supportingLineupInputSchema = z.strictObject({
  mode: z.literal("supporting_lineup"),
  groupName: z.string().trim().min(1).max(80),
  members: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(60),
        role: z.string().trim().min(1).max(160),
        wardrobe: z.string().trim().max(160).optional(),
      }),
    )
    .min(2)
    .max(6),
  leaderReferenceAssetId: z.uuid().optional(),
  organicRealism: z.boolean().default(true),
  providerProcessingAccepted: z.literal(true).optional(),
});

export const castingFunnelRequestSchema = z.discriminatedUnion("mode", [
  faceFunnelInputSchema,
  supportingLineupInputSchema,
]);

export type CastingFunnelRequest = z.infer<typeof castingFunnelRequestSchema>;

export const sketchToShotsInputSchema = z.strictObject({
  sketchDataUrl: z
    .string()
    .trim()
    .min(40)
    .max(9_000_000)
    .refine((value) => /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value), {
      message: "Sketch must be a valid base64 PNG, JPEG, or WebP data URL.",
    }),
  sceneNotes: z.string().trim().max(800).optional(),
  spatialAnchor: z.string().trim().max(160).optional(),
  desiredShotCount: z.number().int().min(1).max(6).default(3),
  providerProcessingAccepted: z.literal(true).optional(),
});

export type SketchToShotsInput = z.infer<typeof sketchToShotsInputSchema>;

const translatedShotSchema = z.object({
  title: z.string().trim().min(1).max(120),
  action: z.string().trim().min(3).max(800),
  framing: z.string().trim().max(60).default("medium"),
  cameraAngle: z.string().trim().max(60).default("three_quarter"),
  cameraMovement: z.string().trim().max(80).default("slow push-in"),
  blocking: z.string().trim().max(400).default(""),
  durationMs: z.number().int().min(2000).max(15000).default(5000),
  microBeats: z
    .object({
      contact: z.string().trim().max(200).optional(),
      draw: z.string().trim().max(200).optional(),
      release: z.string().trim().max(200).optional(),
    })
    .optional(),
});

export type TranslatedSketchShot = z.infer<typeof translatedShotSchema>;

const sketchTranslationResponseSchema = z.object({
  summary: z.string().trim().min(1).max(500),
  suggestedShots: z.array(translatedShotSchema).min(1).max(6),
});

/**
 * Generates a single 4-credit 2x2 face casting contact sheet (neutral #808080 gray)
 * that the worker automatically slices into 4 individual candidate face portraits at 0 credits.
 */
export async function generateCharacterCastingFunnel(
  actorId: string,
  universeId: string,
  rawInput: z.input<typeof faceFunnelInputSchema>,
  idempotencyKey: string,
) {
  const input = faceFunnelInputSchema.parse(rawInput);
  const db = getDatabase();
  const masterStyleAsset = await editUniverseContent(actorId, universeId, async (tx, _limits, projectOwnerId) => {
    const [row] = await tx
      .select({ creativeConfig: universes.creativeConfig })
      .from(universes)
      .where(eq(universes.id, universeId))
      .limit(1);
    return { assetId: row?.creativeConfig?.masterStyleAssetId ?? null, ownerUserId: projectOwnerId };
  });
  const referenceVersionIds: string[] = [];
  if (masterStyleAsset.assetId) {
    const [styleAsset] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, masterStyleAsset.assetId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.ownerUserId, masterStyleAsset.ownerUserId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (styleAsset) referenceVersionIds.push(styleAsset.id);
  }

  const promptParts = [
    `2x2 character face casting exploration grid on a flat neutral #808080 studio gray background for "${input.characterName}".`,
    `Four distinct head-and-shoulders face variations of the same archetype (${input.archetypeNotes}), arranged in an exact 2x2 grid with subtle thin dividers.`,
    input.wardrobeHint ? `Collar/wardrobe cue: ${input.wardrobeHint}.` : "",
    "Front-facing neutral expressions, soft diffused studio lighting, zero text, zero numbers, zero borders or watermarks.",
    input.organicRealism ? ORGANIC_REALISM_DIRECTIVE : "",
  ].filter(Boolean);

  const [enabledModels, effective] = await Promise.all([
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, actorId)),
  ]);
  const preferredFunnelModel = referenceVersionIds.length > 0 ? "image-wan-standard" : "image-draft";
  const chosenModel = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    referenceVersionIds.length,
    preferredFunnelModel,
    referenceVersionIds.length > 0,
  );
  const maxFunnelRefs = chosenModel.capabilities.maxReferences ?? 0;
  const effectiveFunnelRefs = maxFunnelRefs > 0 ? referenceVersionIds.slice(0, maxFunnelRefs) : [];

  const quote = await createQuote(db, actorId, {
    universeId,
    modelCode: chosenModel.code,
    kind: "image",
    providerProcessingAccepted: input.providerProcessingAccepted,
    referenceVersionIds: effectiveFunnelRefs,
    referenceSelection: "manual",
    parameters: {
      feature: "character",
      title: `${input.characterName} — 4-Face Casting Funnel`.slice(0, 120),
      folder: "Casting Funnel",
      prompt: promptParts.join(" ").slice(0, 2400),
      aspectRatio: "1:1",
      targetSlot: "castingFunnel4",
      organicRealism: input.organicRealism,
      sheetLayout: {
        cols: 2,
        rows: 2,
        panelCount: 4,
        panelLabels: ["Face A", "Face B", "Face C", "Face D"],
      },
    },
  });

  const job = await submitJob(
    db,
    actorId,
    {
      quoteId: quote.quoteId,
      acknowledgedWarningIds: quote.warnings.map((w) => w.id),
    },
    idempotencyKey,
  );

  return {
    mode: "face_funnel" as const,
    quoteId: quote.quoteId,
    jobId: job.jobId,
    estimatedCredits: quote.creditAmount,
    grid: { cols: 2, rows: 2, candidates: 4 },
    usedMasterStyleAnchor: referenceVersionIds.length > 0,
  };
}

/**
 * Generates a single 7-credit 16:9 Supporting Cast Lineup sheet (2-6 minor/group characters together),
 * anchored to the universe's Master Style Anchor and optional faction leader reference.
 */
export async function generateSupportingCastLineup(
  actorId: string,
  universeId: string,
  rawInput: z.input<typeof supportingLineupInputSchema>,
  idempotencyKey: string,
) {
  const input = supportingLineupInputSchema.parse(rawInput);
  const db = getDatabase();
  const masterStyleAsset = await editUniverseContent(actorId, universeId, async (tx, _limits, projectOwnerId) => {
    const [row] = await tx
      .select({ creativeConfig: universes.creativeConfig })
      .from(universes)
      .where(eq(universes.id, universeId))
      .limit(1);
    return { assetId: row?.creativeConfig?.masterStyleAssetId ?? null, ownerUserId: projectOwnerId };
  });

  const candidateRefIds = [
    masterStyleAsset.assetId,
    input.leaderReferenceAssetId,
  ].filter((id): id is string => Boolean(id));

  const verifiedRefs: string[] = [];
  for (const refId of new Set(candidateRefIds)) {
    const [asset] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(
        and(
          eq(storedImages.id, refId),
          eq(storedImages.universeId, universeId),
          eq(storedImages.ownerUserId, masterStyleAsset.ownerUserId),
          eq(storedImages.assetType, "image"),
          isNotNull(storedImages.readyAt),
          isNotNull(storedImages.approvedAt),
          isNull(storedImages.archivedAt),
        ),
      )
      .limit(1);
    if (asset) verifiedRefs.push(asset.id);
  }

  const rosterLines = input.members.map(
    (m, idx) =>
      `${idx + 1}. ${m.name} (${m.role}${m.wardrobe ? `; attire: ${m.wardrobe}` : ""})`,
  );

  const prompt = [
    `16:9 widescreen production supporting-cast lineup sheet for "${input.groupName}" on a flat neutral #808080 studio gray background.`,
    `Standing full-body height-comparison lineup from left to right (${input.members.length} distinct characters): ${rosterLines.join(" | ")}.`,
    "Clear distinct silhouettes, unified world costume language matching the Master Style Anchor, grounded studio lighting, zero text or height lines.",
    input.organicRealism ? ORGANIC_REALISM_DIRECTIVE : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 2400);

  const [enabledModels, effective] = await Promise.all([
    listModels(db),
    db.transaction((tx) => readEffectivePlan(tx, actorId)),
  ]);
  const chosenLineupModel = selectCharacterImageModel(
    enabledModels,
    effective.limits.allowedModelCodes,
    verifiedRefs.length,
    "image-wan-standard",
    true,
  );
  const maxLineupRefs = chosenLineupModel.capabilities.maxReferences ?? 0;
  const effectiveLineupRefs = maxLineupRefs > 0 ? verifiedRefs.slice(0, maxLineupRefs) : [];

  const quote = await createQuote(db, actorId, {
    universeId,
    modelCode: chosenLineupModel.code,
    kind: "image",
    providerProcessingAccepted: input.providerProcessingAccepted,
    referenceVersionIds: effectiveLineupRefs,
    referenceSelection: "manual",
    parameters: {
      feature: "character",
      title: `${input.groupName} — Supporting Cast Lineup`.slice(0, 120),
      folder: "Supporting Cast",
      prompt,
      aspectRatio: "16:9",
      targetSlot: "supportingLineup",
      organicRealism: input.organicRealism,
    },
  });

  const job = await submitJob(
    db,
    actorId,
    {
      quoteId: quote.quoteId,
      acknowledgedWarningIds: quote.warnings.map((w) => w.id),
    },
    idempotencyKey,
  );

  return {
    mode: "supporting_lineup" as const,
    quoteId: quote.quoteId,
    jobId: job.jobId,
    estimatedCredits: quote.creditAmount,
    memberCount: input.members.length,
    referenceCount: verifiedRefs.length,
  };
}

function buildMockSketchShots(
  count: number,
  notes: string,
  anchor: string,
): z.infer<typeof sketchTranslationResponseSchema> {
  const templates: TranslatedSketchShot[] = [
    {
      title: "Establishing Blocking Shot",
      action: notes
        ? `Wide establishing beat anchoring the room layout: ${notes.slice(0, 180)}.`
        : "Wide establishing beat showing spatial layout and character entry positions.",
      framing: "wide",
      cameraAngle: "three_quarter",
      cameraMovement: "subtle handheld settle",
      blocking: anchor
        ? `Primary subject framed stage-left of ${anchor}; foreground depth cue on frame-right.`
        : "Primary subject stage-left facing center; clear foreground-to-background depth separation.",
      durationMs: 4000,
      microBeats: {
        contact: "Subject pauses at frame-left threshold and surveys the space.",
        draw: "Weight shifts forward as eye-line locks onto focal target.",
        release: "Decisive first step crosses into the main lighting pool.",
      },
    },
    {
      title: "Action Escalation Beat",
      action: notes
        ? `Medium kinetic beat executing the core storyboard motion: ${notes.slice(0, 180)}.`
        : "Medium kinetic beat translating the directional motion arrows from the sketch.",
      framing: "medium",
      cameraAngle: "low_angle",
      cameraMovement: "tracking lateral dolly",
      blocking: anchor
        ? `Character crosses in front of ${anchor} moving left-to-right along the diagonal line of action.`
        : "Character drives left-to-right across center frame along a crisp diagonal line of action.",
      durationMs: 5000,
      microBeats: {
        contact: "Plant leading foot and coil torso against the motion axis.",
        draw: "Full extension with prop/hand crossing foreground plane.",
        release: "Follow-through impact settles with natural handheld recoil.",
      },
    },
    {
      title: "Reaction & Payoff Close-Up",
      action: "Tight emotional close-up locking facial expression and eye-line continuity after the action.",
      framing: "close-up",
      cameraAngle: "eye_level",
      cameraMovement: "slow push-in",
      blocking: anchor
        ? `Tight portrait with soft out-of-focus silhouette of ${anchor} in background.`
        : "Tight off-center portrait with motivated key light and shallow depth of field.",
      durationMs: 4000,
    },
    {
      title: "Overhead Spatial Reset",
      action: "Brief high-angle beat re-establishing spatial distance between opposing positions.",
      framing: "wide",
      cameraAngle: "overhead",
      cameraMovement: "static locked crane",
      blocking: anchor
        ? `Top-down geography anchored around ${anchor} clarifying left/right orientation.`
        : "Top-down spatial reset clarifying character distance and exit vectors.",
      durationMs: 4000,
    },
  ];

  return {
    summary: `Translated rough sketch into ${count} structured camera-ready shot specification(s) (never sent raw to video model).`,
    suggestedShots: templates.slice(0, Math.max(1, Math.min(count, templates.length))),
  };
}

/**
 * Storyboard Sketch -> Vision LLM -> Structured Shot List translator.
 * Enforces the filmmaking rule: rough user sketches are translated into structured text/blocking
 * specifications via LLM and NEVER fed raw as reference frames into video generation APIs.
 */
export async function translateStoryboardSketchToShots(
  actorId: string,
  storyId: string,
  rawInput: z.input<typeof sketchToShotsInputSchema>,
) {
  const input = sketchToShotsInputSchema.parse(rawInput);
  const db = getDatabase();

  const [story] = await db
    .select({
      id: stories.id,
      title: stories.title,
      universeId: stories.universeId,
      ownerUserId: universes.ownerUserId,
    })
    .from(stories)
    .innerJoin(universes, eq(universes.id, stories.universeId))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)))
    .limit(1);

  if (!story) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  await editUniverseContent(actorId, story.universeId, async () => true);

  // Server-side plan gate (Starter+), DB rate limit, and monthly LLM quota
  const now = new Date();
  const effective = await db.transaction((tx) =>
    readEffectivePlan(tx, story.ownerUserId, now),
  );
  if (effective.code === "explorer") {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  await enforceDbRateLimit({
    key: `sketch-to-shots:${actorId}`,
    max: 10,
    windowSeconds: 3600,
  });

  const periodStart = resolveCurrentMonthlyWindow(effective.periodStart, now).start;
  const [[{ quoteLlm }], [{ directLlm }]] = await Promise.all([
    db
      .select({ quoteLlm: count() })
      .from(generationQuotes)
      .where(
        and(
          eq(generationQuotes.ownerUserId, story.ownerUserId),
          eq(generationQuotes.kind, "llm"),
          gte(generationQuotes.createdAt, periodStart),
        ),
      ),
    db
      .select({ directLlm: count() })
      .from(aiProviderSpendLedger)
      .where(
        and(
          eq(aiProviderSpendLedger.ownerUserId, story.ownerUserId),
          inArray(aiProviderSpendLedger.feature, ["expand_prompt", "sketch_to_shots", "visual_consistency"]),
          inArray(aiProviderSpendLedger.status, ["RESERVED", "COMMITTED"]),
          gte(aiProviderSpendLedger.createdAt, periodStart),
        ),
      ),
  ]);
  if (Number(quoteLlm) + Number(directLlm) >= effective.limits.monthlyLlmCalls) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }

  const base64Part = input.sketchDataUrl.slice(input.sketchDataUrl.indexOf(",") + 1);
  const rawBuffer = Buffer.from(base64Part, "base64");
  if (!rawBuffer.length || rawBuffer.length > MAX_SKETCH_BYTES) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
  }

  let width = 0;
  let height = 0;
  let normalizedJpeg: Buffer;
  try {
    const meta = await sharp(rawBuffer, { limitInputPixels: 32_000_000 }).metadata();
    if (!meta.width || !meta.height) {
      throw new Error("Invalid sketch dimensions");
    }
    width = meta.width;
    height = meta.height;
    normalizedJpeg = await sharp(rawBuffer, { limitInputPixels: 32_000_000 })
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch {
    throw new ApiError(422, "INVALID_IMAGE", "errors.invalidImage");
  }

  const visionModel = await resolveAvailableModel(db, {
    kind: "llm",
    preferredCodes: DEFAULT_VISION_LLM_PRIORITY,
    predicate: (m) => m.capabilities.supportsVision === true,
    ignoreGenerationOff: true,
  });
  if (!visionModel || !isLlmSupportedProvider(visionModel.provider)) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const llmMode = getLlmProviderMode();
  if (llmMode === "live" && input.providerProcessingAccepted !== true) {
    throw new ApiError(422, "PROVIDER_CONSENT_REQUIRED", "errors.providerConsentRequired");
  }

  if (llmMode === "mock") {
    await moderateContent({
      live: false,
      stage: "input",
      texts: [input.sceneNotes, input.spatialAnchor],
      inlineImages: [{ base64Data: normalizedJpeg.toString("base64") }],
    });
    const mock = buildMockSketchShots(
      input.desiredShotCount,
      input.sceneNotes ?? "",
      input.spatialAnchor ?? "",
    );
    return {
      mode: "mock" as const,
      modelCode: visionModel.code,
      storyId: story.id,
      sketchDimensions: { width, height },
      ...mock,
    };
  }

  const providerCfg = await getEffectiveProviderConfig(db, visionModel.provider);
  const estimatedCost = llmBudgetQuote(
    visionModel.estimatedCostMicroUsd || 2500,
    1,
    visionModel.provider,
    providerCfg.maxJobMicroUsd,
  );
  const { spendId } = await db.transaction((tx) =>
    reserveProviderSpend(tx, {
      provider: visionModel.provider,
      ownerUserId: story.ownerUserId,
      feature: "sketch_to_shots",
      modelCode: visionModel.code,
      modelVersion: visionModel.version,
      estimatedMicroUsd: estimatedCost,
      now,
    }),
  );

  const instruction = [
    `Analyze this rough hand-drawn storyboard sketch for story "${story.title}" and convert it into ${input.desiredShotCount} clean cinematic shot descriptions for a video generation prompt pipeline.`,
    input.sceneNotes ? `Director notes: ${input.sceneNotes}` : "",
    input.spatialAnchor ? `Spatial anchor object in location: ${input.spatialAnchor}` : "",
    'Return ONLY JSON matching: {"summary": string, "suggestedShots": [{"title": string, "action": string, "framing": "wide"|"medium"|"close-up"|"extreme_wide"|"ecu", "cameraAngle": string, "cameraMovement": string, "blocking": string, "durationMs": number (2000-12000), "microBeats": {"contact"?: string, "draw"?: string, "release"?: string}}]}.',
    "Never instruct the video model to look like a pencil sketch — translate arrows, stick figures, and framing boxes into concrete 3D cinematic staging and camera grammar.",
  ]
    .filter(Boolean)
    .join(" ");

  try {
    const completion = await generateLlmCompletion(
      {
        db,
        modelCode: visionModel.code,
        provider: visionModel.provider,
        endpoint: visionModel.endpoint,
        jsonMode: true,
        maxOutputTokens: 900,
        temperature: 0.2,
        messages: [
          {
            role: "user",
            content: instruction,
            images: [{ mimeType: "image/jpeg", base64Data: normalizedJpeg.toString("base64") }],
          },
        ],
      },
      () => JSON.stringify(buildMockSketchShots(input.desiredShotCount, input.sceneNotes ?? "", input.spatialAnchor ?? "")),
    );

    const parsed = sketchTranslationResponseSchema.parse(extractJsonObject(completion.text));
    const actualMicroUsd = calculateLlmActualMicroUsd(visionModel.code, completion.usage);
    await commitProviderSpendById(db, spendId, {
      actualMicroUsd,
      inputTokens: completion.usage?.inputTokens,
      outputTokens: completion.usage?.outputTokens,
    });

    return {
      mode: "vision_llm" as const,
      modelCode: visionModel.code,
      storyId: story.id,
      sketchDimensions: { width, height },
      ...parsed,
    };
  } catch (error) {
    if (error instanceof ModerationError && error.stage === "output") {
      await commitProviderSpendById(db, spendId, { actualMicroUsd: estimatedCost }).catch(() => undefined);
    } else {
      await releaseProviderSpendById(db, spendId).catch(() => undefined);
    }
    if (error instanceof ModerationError || error instanceof ApiError) {
      throw error;
    }
    const fallback = buildMockSketchShots(
      input.desiredShotCount,
      input.sceneNotes ?? "",
      input.spatialAnchor ?? "",
    );
    return {
      mode: "fallback" as const,
      storyId: story.id,
      sketchDimensions: { width, height },
      ...fallback,
    };
  }
}
