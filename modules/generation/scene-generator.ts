import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Transaction } from "@/db/connect";
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, max, or, sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import {
  billingReviews,
  characters,
  characterVersions,
  voiceProfiles,
  voiceProfileVersions,
  dialogueLines,
  generationJobs,
  generationModelCatalog,
  generationQuotes,
  locationConnections,
  locations,
  locationVersions,
  scenes,
  shots,
  stories,
  universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable } from "@/lib/config";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import { retrieveUniverseContext } from "@/modules/ai/rag";
import { expireAndReadCredit, lockVerifiedOwner, readWelcomeCreditsAmount, welcomeCredit } from "@/modules/credit/ledger";
import { recordStorySnapshot } from "@/modules/history/snapshots";
import { isModelAllowedForPlan, resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { enforceAccountCapacity, enforceCount, readEffectivePlan } from "@/modules/plans/entitlements";
import { computeInheritedSceneState } from "@/modules/story/continuity-bridge";
import { assertApprovedReference } from "@/modules/story/references";
import { getStory } from "@/modules/story/service";
import { editUniverseContent } from "@/modules/universe/service";
import { llmBudgetQuote } from "./budget";
import { getEffectiveProviderConfig } from "./providers/config-store";
import { DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY, resolveAvailableModel } from "./provider-availability";
import { submitJob } from "./service";
import { assertSafeGenerationInputs } from "./safety";
import { moderationMode } from "./moderation";
import { sceneTaskSchema, type GroundedContext } from "./scene-task";
import { getModelRegistryEntry, isLlmSupportedProvider } from "./model-registry";
import { getLlmProviderMode } from "./providers/llm";
import {
  sceneGeneratePreviewInput,
  sceneResultSchema,
  type AuthoredSceneBlueprint,
  type AuthoredSceneCommitInput,
  type SceneBlueprint,
  type SceneResult,
  type SceneGenerateCommitInput,
  type SceneGeneratePreviewRawInput,
} from "./scene-contracts";

async function storyStamp(tx: Transaction, storyId: string) {
  const [story] = await tx.select({ revision: stories.revision }).from(stories)
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt)));
  if (!story) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const sceneRows = await tx.select({ id: scenes.id, revision: scenes.revision, position: scenes.position })
    .from(scenes).where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt))).orderBy(scenes.position);
  const shotRows = await tx.select({ id: shots.id, revision: shots.revision, position: shots.position })
    .from(shots).innerJoin(scenes, eq(shots.sceneId, scenes.id)).where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt), isNull(shots.deletedAt)))
    .orderBy(shots.id);
  return createHash("sha256").update(JSON.stringify([story, sceneRows, shotRows])).digest("hex");
}

export async function quoteGeneratedScene(
  ownerId: string,
  storyId: string,
  rawInput: SceneGeneratePreviewRawInput,
) {
  const callerSpecifiedModel =
    typeof rawInput.modelCode === "string" && rawInput.modelCode.trim().length > 0;
  const input = sceneGeneratePreviewInput.parse(rawInput);
  assertSafeGenerationInputs([input.prompt]);
  if (!generationAvailable()) {
    throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  }
  const db = getDatabase();
  const story = await getStory(ownerId, storyId);
  if (callerSpecifiedModel) {
    const explicitRegistry = getModelRegistryEntry(input.modelCode);
    if (!explicitRegistry || explicitRegistry.kind !== "llm") {
      throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    }
  }

  const now = new Date();
  const llmMode = getLlmProviderMode();
  moderationMode(llmMode !== "mock");
  if (llmMode !== "mock" && !input.providerProcessingAccepted) {
    throw new ApiError(422, "PROVIDER_CONSENT_REQUIRED", "errors.providerConsentRequired");
  }
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [review] = await tx.select({ id: billingReviews.id }).from(billingReviews)
      .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))).limit(1);
    if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");

    const [ownedUniverse] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, story.universeId),
      eq(universes.ownerUserId, ownerId),
      isNull(universes.archivedAt),
      isNull(universes.deletedAt),
    )).limit(1);
    if (!ownedUniverse) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

    const [{ recent }] = await tx.select({ recent: count() }).from(generationQuotes)
      .where(and(eq(generationQuotes.ownerUserId, ownerId), gt(generationQuotes.createdAt, new Date(now.getTime() - 60000))));
    if (recent >= 30) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    const { limits, periodStart } = await readEffectivePlan(tx, ownerId, now);
    await enforceAccountCapacity(tx, ownerId, limits);
    if (!limits.aiSceneGenerator) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    let resolvedModelCode = input.modelCode;
    if (!callerSpecifiedModel) {
      const picked = await resolveAvailableModel(tx, {
        kind: "llm",
        allowedModelCodes: limits.allowedModelCodes,
        preferredCodes: DEFAULT_PROMPT_EXPANDER_LLM_PRIORITY,
      });
      if (!picked) {
        throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
      }
      resolvedModelCode = picked.code;
    } else if (!isModelAllowedForPlan(limits, resolvedModelCode)) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    const registry = getModelRegistryEntry(resolvedModelCode);
    if (!registry || registry.kind !== "llm") {
      throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    }
    const [{ usedScenes }] = await tx
      .select({ usedScenes: count() })
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
    enforceCount(usedScenes, limits.scenes);

    const periodDate = resolveCurrentMonthlyWindow(periodStart, now).start;
    const [{ usedLlm }] = await tx
      .select({ usedLlm: count() })
      .from(generationJobs).innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
      .where(
        and(
          eq(generationQuotes.ownerUserId, ownerId),
          eq(generationQuotes.kind, "llm"),
          gte(generationQuotes.createdAt, periodDate),
        ),
      );
    if (usedLlm >= limits.monthlyLlmCalls) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }

    if (input.locationVersionId) {
      await assertApprovedReference(tx, story.universeId, "location", input.locationVersionId);
    }
    for (const charVersionId of input.characterVersionIds) {
      await assertApprovedReference(tx, story.universeId, "character", charVersionId);
    }

    // Load immediately preceding scene in this episode so AI smoothly connects Scene N -> Scene N+1
    const [prevSceneRow] = await tx
      .select()
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)))
      .orderBy(desc(scenes.position))
      .limit(1);

    let previousSceneContext: GroundedContext["previousScene"] = null;
    if (prevSceneRow) {
      const [[lastShot], [prevLoc], [nextLoc]] = await Promise.all([
        tx
          .select({ action: shots.action })
          .from(shots)
          .where(and(eq(shots.sceneId, prevSceneRow.id), isNull(shots.deletedAt)))
          .orderBy(desc(shots.position))
          .limit(1),
        prevSceneRow.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, prevSceneRow.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
        input.locationVersionId
          ? tx
              .select({ locationId: locations.id, name: locations.name })
              .from(locationVersions)
              .innerJoin(locations, eq(locations.id, locationVersions.locationId))
              .where(eq(locationVersions.id, input.locationVersionId))
              .limit(1)
          : Promise.resolve([]),
      ]);

      let locationConnectionNote: string | null = null;
      if (prevLoc && nextLoc && prevLoc.locationId !== nextLoc.locationId) {
        const [conn] = await tx
          .select({ label: locationConnections.label, travelTime: locationConnections.travelTime, description: locationConnections.description })
          .from(locationConnections)
          .where(and(
            eq(locationConnections.universeId, story.universeId),
            or(
              and(eq(locationConnections.sourceLocationId, prevLoc.locationId), eq(locationConnections.targetLocationId, nextLoc.locationId)),
              and(eq(locationConnections.sourceLocationId, nextLoc.locationId), eq(locationConnections.targetLocationId, prevLoc.locationId), eq(locationConnections.direction, "mutual")),
            ),
          ))
          .limit(1);
        if (conn) {
          locationConnectionNote = [conn.label, conn.travelTime, conn.description].filter(Boolean).join(" · ");
        }
      }

      previousSceneContext = {
        position: prevSceneRow.position,
        title: prevSceneRow.title,
        locationName: prevLoc?.name ?? null,
        after: {
          outfit: prevSceneRow.after?.outfit,
          props: prevSceneRow.after?.props,
          time: prevSceneRow.after?.time,
          condition: prevSceneRow.after?.condition,
        },
        lastShotAction: lastShot?.action ?? null,
        locationConnectionNote,
      };
    }

    const [catalogModel] = await tx
      .select()
      .from(generationModelCatalog)
      .where(
        and(
          eq(generationModelCatalog.code, resolvedModelCode),
          eq(generationModelCatalog.active, true),
          eq(generationModelCatalog.enabled, true),
        ),
      )
      .limit(1);
    if (!catalogModel) {
      throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    }

    await welcomeCredit(tx, ownerId, await readWelcomeCreditsAmount(tx));
    const balance = await expireAndReadCredit(tx, ownerId, now);

    const rag = await retrieveUniverseContext(tx, {
      universeId: story.universeId,
      userPrompt: input.prompt,
      storyId,
      characterVersionIds: input.characterVersionIds,
      locationVersionId: input.locationVersionId,
    });
    const compiled = compilePromptWithHarness({
      feature: "scene",
      kind: "llm",
      userPrompt: input.prompt,
      context: rag,
      maxLength: 6000,
    });

    const normalizedInput = { ...input, modelCode: resolvedModelCode, shotCount: Math.min(input.shotCount, limits.shots, 10) };
    const loc = rag.locations[0] ?? null;
    const context: GroundedContext = {
      storyTitle: story.title, worldStyle: rag.style?.description ?? story.style ?? "",
      location: loc ? { versionId: loc.versionId, name: loc.name, description: loc.description,
        atmosphere: typeof loc.placeProfile.atmosphere === "string" ? loc.placeProfile.atmosphere : "" } : null,
      characters: rag.characters.filter((ch) => !input.characterVersionIds.length || input.characterVersionIds.includes(ch.versionId)).map((ch) => ({
        versionId: ch.versionId, name: ch.name, identity: ch.identity, appearance: ch.appearance,
        voiceStyle: typeof ch.persona.speechStyle === "string" ? ch.persona.speechStyle : "",
        persona: ch.persona,
      })),
      previousScene: previousSceneContext,
    };
    const stamp = await storyStamp(tx, storyId);
    const task = sceneTaskSchema.parse({
      kind: "scene", input: normalizedInput, context, systemPrompt: compiled.systemPrompt,
      storyStamp: stamp, endpoint: catalogModel.endpoint || registry.endpoint,
      remainingSceneSlots: Math.max(0, limits.scenes - usedScenes), maxShotsPerScene: limits.shots,
    });
    const targetProvider = catalogModel.provider || registry.provider;
    if (!isLlmSupportedProvider(targetProvider)) {
      throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    }
    const providerCfg = await getEffectiveProviderConfig(tx, targetProvider);
    if (!providerCfg.enabled) throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    const providerMode = llmMode === "live" ? targetProvider : "mock";
    let providerCost: number | null = null;
    if (llmMode === "live") {
      providerCost = llmBudgetQuote(
        catalogModel.estimatedCostMicroUsd ?? registry.estimatedCostMicroUsd,
        2,
        targetProvider,
        providerCfg.maxJobMicroUsd,
      );
    }
    const [quote] = await tx.insert(generationQuotes).values({
      ownerUserId: ownerId, universeId: story.universeId, modelCode: resolvedModelCode,
      modelVersion: catalogModel.version, kind: "llm", providerMode,
      providerConsentVersion: llmMode === "mock" ? null : "ai-providers-v2",
      parameters: { prompt: input.prompt, feature: "scene", language: input.language, storyId },
      taskInput: task, contextDigest: stamp, prompt: compiled.compiledPrompt,
      compiledPrompt: compiled.compiledPrompt, negativePrompt: compiled.negativePrompt,
      contextSources: compiled.sources, referenceIds: [], credits: catalogModel.credits,
      estimatedProviderCost: providerCost, estimatedStorageBytes: 1024,
      expiresAt: new Date(now.getTime() + 300_000), createdAt: now,
    }).returning({ id: generationQuotes.id });
    return { quoteId: quote.id, creditAmount: catalogModel.credits, availableCredits: balance.available,
      canGenerate: balance.available >= catalogModel.credits, provider: providerMode,
      shotCount: normalizedInput.shotCount };
  });
}

export async function enqueueScene(ownerId: string, storyId: string, quoteId: string, key: string) {
  const db = getDatabase();
  const [quote] = await db.select().from(generationQuotes).where(and(eq(generationQuotes.id, quoteId), eq(generationQuotes.ownerUserId, ownerId)));
  if (!quote || quote.parameters.storyId !== storyId || !sceneTaskSchema.safeParse(quote.taskInput).success) {
    throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  }
  return submitJob(db, ownerId, { quoteId, acknowledgedWarningIds: [] }, key);
}

// Kept for server-side callers that require the completed blueprint in a single operation.
export async function previewGeneratedScene(ownerId: string, storyId: string, input: SceneGeneratePreviewRawInput) {
  const quote = await quoteGeneratedScene(ownerId, storyId, input);
  const accepted = await enqueueScene(ownerId, storyId, quote.quoteId, randomUUID());
  const db = getDatabase();
  const { processGeneration } = await import("./worker");
  await processGeneration(db, accepted.jobId);
  let job: { status: string; result: unknown } | undefined;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    [job] = await db
      .select({ status: generationJobs.status, result: generationJobs.result })
      .from(generationJobs)
      .where(eq(generationJobs.id, accepted.jobId))
      .limit(1);
    if (!job || job.status === "COMPLETED" || job.status === "FAILED" || job.status === "CANCELLED") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const parsed = sceneResultSchema.safeParse(job?.result);
  if (!job || job.status !== "COMPLETED" || !parsed.success) {
    throw new ApiError(502, "GENERATION_FAILED", "errors.unavailable");
  }
  return { ...parsed.data, jobId: accepted.jobId };
}

function collectAuthoredSceneWarnings(blueprint: AuthoredSceneBlueprint): string[] {
  const warnings: string[] = [];
  const normalizedActions = blueprint.shots.map((shot) =>
    shot.action.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim(),
  );
  if (new Set(normalizedActions).size < normalizedActions.length) {
    warnings.push("repeatedBeat");
  }
  const hasDialogueOverlap = blueprint.shots.some((shot) => {
    const sorted = [...shot.dialogue].sort((a, b) => a.startMs - b.startMs);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i]!.startMs < sorted[i - 1]!.endMs) return true;
    }
    return false;
  });
  if (hasDialogueOverlap) warnings.push("dialogueTiming");

  const dialogueTexts = blueprint.shots
    .flatMap((shot) => shot.dialogue)
    .map((line) => line.text.trim().toLowerCase());
  if (dialogueTexts.length > 1 && new Set(dialogueTexts).size < dialogueTexts.length) {
    warnings.push("dialogueRepeat");
  }

  const beforeJson = JSON.stringify(blueprint.before ?? {});
  const afterJson = JSON.stringify(blueprint.after ?? {});
  if (beforeJson !== afterJson && !blueprint.transition.trim()) {
    warnings.push("stateChange");
  }
  return warnings;
}

async function persistSceneBlueprintTx(
  tx: Transaction,
  params: {
    ownerId: string;
    universeId: string;
    storyId: string;
    limits: { scenes: number; shots: number };
    blueprint: SceneBlueprint | AuthoredSceneBlueprint;
    maxShotDurationMs: number;
    expectedStoryRevision?: number;
  },
) {
  const { ownerId, universeId, storyId, limits, blueprint, maxShotDurationMs, expectedStoryRevision } = params;
  const [parent] = await tx
    .select({ id: stories.id, revision: stories.revision })
    .from(stories)
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt)))
    .for("update");
  if (!parent) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (expectedStoryRevision !== undefined && parent.revision !== expectedStoryRevision) {
    throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
  }

  const [{ usedScenes }] = await tx.select({
    usedScenes: count(),
  }).from(scenes).where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)));
  const [{ maxPos }] = await tx.select({
    maxPos: max(scenes.position),
  }).from(scenes).where(eq(scenes.storyId, storyId));
  enforceCount(usedScenes, limits.scenes);

  if (blueprint.shots.length > limits.shots) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }

  if (blueprint.locationVersionId) {
    await assertApprovedReference(tx, universeId, "location", blueprint.locationVersionId);
  }

  const uniqueCharVersions = [...new Set(
    blueprint.shots.flatMap((shot) => [shot.characterVersionId, ...(shot.castVersionIds ?? [])]).filter((v): v is string => Boolean(v)),
  )];
  for (const charVersionId of uniqueCharVersions) {
    await assertApprovedReference(tx, universeId, "character", charVersionId);
  }

  // Inherit unresolved state from previous scene & resolve character voice profiles
  const [[prevScene], charVoiceRows] = await Promise.all([
    tx
      .select({ after: scenes.after })
      .from(scenes)
      .where(and(eq(scenes.storyId, storyId), isNull(scenes.deletedAt)))
      .orderBy(desc(scenes.position))
      .limit(1),
    uniqueCharVersions.length > 0
      ? tx
          .select({
            versionId: characterVersions.id,
            name: characters.name,
            profile: characterVersions.profile,
            linkedCode: voiceProfiles.code,
            linkedVersion: voiceProfileVersions.version,
            linkedVersionId: voiceProfileVersions.id,
          })
          .from(characterVersions)
          .innerJoin(characters, eq(characters.id, characterVersions.characterId))
          .leftJoin(voiceProfiles, eq(voiceProfiles.id, characters.voiceProfileId))
          .leftJoin(voiceProfileVersions, and(eq(voiceProfileVersions.id, voiceProfiles.activeVersionId), isNotNull(voiceProfileVersions.approvedAt)))
          .where(inArray(characterVersions.id, uniqueCharVersions))
      : Promise.resolve([]),
  ]);
  const inheritedBefore = computeInheritedSceneState(prevScene?.after, blueprint.before).effectiveBefore;
  const cutGrammar = "cutGrammar" in blueprint ? blueprint.cutGrammar : "continuous";

  const [createdScene] = await tx.insert(scenes).values({
    storyId,
    position: (maxPos ?? 0) + 1,
    title: blueprint.title,
    summary: blueprint.summary,
    locationVersionId: blueprint.locationVersionId,
    cameraAngleMode: blueprint.cameraAngleMode ?? "auto",
    cameraAngle: blueprint.cameraAngle ?? null,
    before: inheritedBefore,
    after: blueprint.after,
    transition: blueprint.transition,
    continuitySnapshot: { cutGrammar, audioPreLapMs: 0 },
  }).returning({ id: scenes.id, title: scenes.title });

  const createdShotIds: string[] = [];
  for (let i = 0; i < blueprint.shots.length; i += 1) {
    const shot = blueprint.shots[i]!;
    const clampedDurationMs = Math.max(1000, Math.min(maxShotDurationMs, shot.durationMs));
    const [createdShot] = await tx.insert(shots).values({
      sceneId: createdScene.id,
      position: i + 1,
      title: shot.title,
      action: shot.action,
      visualPrompt: shot.visualPrompt?.trim() ?? "",
      camera: shot.camera,
      durationMs: clampedDurationMs,
      characterVersionId: shot.characterVersionId,
      production: {
        status: "draft",
        cameraAngleMode: blueprint.cameraAngleMode ?? "auto",
        cameraAngle: shot.cameraAngle ?? blueprint.cameraAngle ?? undefined,
        cameraMovement: shot.cameraMovement ?? undefined,
        cameraLens: shot.cameraLens ?? undefined,
        screenDirection: shot.screenDirection,
        castVersionIds: [...new Set((shot.castVersionIds ?? []).filter((id) => id !== shot.characterVersionId))],
      },
    }).returning({ id: shots.id });
    createdShotIds.push(createdShot.id);

    for (const line of shot.dialogue) {
      const shotCast = [shot.characterVersionId, ...(shot.castVersionIds ?? [])];
      const matches = charVoiceRows.filter((row) => shotCast.includes(row.versionId)
        && row.name.trim().toLowerCase() === line.speaker.trim().toLowerCase());
      const match = matches.length === 1 ? matches[0] : undefined;
      const speakerVoice = match ? {
        code: match.linkedVersionId && match.linkedCode ? match.linkedCode : match.profile?.voiceProfileCode?.trim() || "default",
        version: match.linkedVersion ?? match.profile?.voiceProfileVersion ?? 1,
        versionId: match.linkedVersionId,
      } : undefined;
      await tx.insert(dialogueLines).values({
        storyId,
        shotId: createdShot.id,
        speaker: line.speaker,
        text: line.text,
        spokenLanguage: line.spokenLanguage,
        voiceProfileCode: speakerVoice?.code ?? "default",
        voiceProfileVersion: speakerVoice?.version ?? 1,
        voiceProfileVersionId: speakerVoice?.versionId ?? null,
        startMs: line.startMs,
        endMs: line.endMs,
      });
    }
  }

  const nextRevision = parent.revision + 1;
  await tx.update(stories)
    .set({ revision: sql`${stories.revision} + 1`, updatedAt: new Date() })
    .where(eq(stories.id, storyId));

  await recordStorySnapshot(tx, {
    storyId,
    actorUserId: ownerId,
    changeType: "scene_created",
    summary: blueprint.title.slice(0, 120),
  });

  return {
    sceneId: createdScene.id,
    title: createdScene.title,
    shotIds: createdShotIds,
    storyRevision: nextRevision,
  };
}

export async function commitGeneratedScene(
  ownerId: string,
  storyId: string,
  input: SceneGenerateCommitInput,
) {
  const story = await getStory(ownerId, storyId);
  const { blueprint } = input;
  return editUniverseContent(ownerId, story.universeId, async (tx, limits) => {
    let result: SceneResult | null = null;
    if (input.jobId) {
      const [job] = await tx.select({ result: generationJobs.result, status: generationJobs.status }).from(generationJobs)
        .where(and(eq(generationJobs.id, input.jobId), eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.universeId, story.universeId))).for("update");
      const parsed = sceneResultSchema.safeParse(job?.result);
      if (!parsed.success || job?.status !== "COMPLETED" || parsed.data.storyId !== storyId) {
        throw new ApiError(404, "NOT_FOUND", "errors.notFound");
      }
      result = parsed.data;
      if (result.applied) return result.applied;
      if (result.storyStamp !== await storyStamp(tx, storyId) && !input.acceptContextChange) throw new ApiError(409, "REVISION_CONFLICT", "errors.revisionConflict");
    }
    if (!limits.aiSceneGenerator) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    const persisted = await persistSceneBlueprintTx(tx, {
      ownerId,
      universeId: story.universeId,
      storyId,
      limits,
      blueprint,
      maxShotDurationMs: 10_000,
    });
    const applied = { sceneId: persisted.sceneId, title: persisted.title, shotIds: persisted.shotIds };
    if (input.jobId && result) await tx.update(generationJobs).set({ result: { ...result, applied } })
      .where(eq(generationJobs.id, input.jobId));
    return applied;
  }, true);
}

/**
 * Atomic 0-credit, 0-server-LLM scene commit for client/user-authored blueprints (e.g. MCP BYOB).
 * Enforces standard scene/shot plan caps, approved references, state inheritance, and optional
 * optimistic story revision checking without requiring server LLM entitlements (`aiSceneGenerator`).
 */
export async function commitAuthoredScene(
  ownerId: string,
  storyId: string,
  input: AuthoredSceneCommitInput,
) {
  const story = await getStory(ownerId, storyId);
  const { blueprint, expectedStoryRevision } = input;
  const qualityWarnings = collectAuthoredSceneWarnings(blueprint);

  const persisted = await editUniverseContent(ownerId, story.universeId, async (tx, limits) =>
    persistSceneBlueprintTx(tx, {
      ownerId,
      universeId: story.universeId,
      storyId,
      limits,
      blueprint,
      maxShotDurationMs: 30_000,
      expectedStoryRevision,
    }),
  true);

  return {
    ...persisted,
    qualityWarnings,
  };
}

export async function listUniverseGenerationJobs(ownerId: string, universeId: string, limit = 20) {
  const db = getDatabase();
  const { listJobs } = await import("./service");
  const page = await listJobs(db, ownerId, { universeId, limit: Math.min(100, limit) });
  return page.items;
}
