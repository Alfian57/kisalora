import "server-only";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, count, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { billingReviews, generationJobs, generationModelCatalog, generationQuotes, stories, storedImages, storyTimelines, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { expireAndReadCredit, lockVerifiedOwner } from "@/modules/credit/ledger";
import { isModelAllowedForPlan } from "@/modules/plans/catalog";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { AUTO_CAPTION_MAX_DURATION_MS } from "@/modules/timeline/auto-caption";
import { compositionSchema } from "@/modules/timeline/composition";
import { budgetQuoteForProvider } from "./budget";
import { getEffectiveProviderConfig } from "./providers/config-store";
import { getModelRegistryEntry } from "./model-registry";
import { moderationMode } from "./moderation";
import { captionResultSchema } from "./caption-contracts";
import { assetFields, captionTaskSchema, hasAudio, selectTargetAudioClips, type AutoCaptionInput } from "./caption-task";
import { submitJob } from "./service";
export { autoCaptionInputSchema } from "./caption-task";
export type { AutoCaptionInput } from "./caption-task";

export async function quoteAutoCaption(ownerId: string, storyId: string, input: AutoCaptionInput) {
  if (!generationAvailable()) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
  const db = getDatabase();
  const provider = getGenerationProviderMode() === "live" ? "elevenlabs" as const : "mock" as const;
  moderationMode(provider === "elevenlabs");
  const registry = getModelRegistryEntry("audio-scribe");
  const now = new Date();

  // Read timeline & probe media audio tracks outside the user FOR UPDATE transaction.
  const [preStory] = await db.select({ universeId: stories.universeId, ownerId: universes.ownerUserId,
    archivedAt: universes.archivedAt }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id))
    .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)));
  if (!preStory) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  if (preStory.ownerId !== ownerId || preStory.archivedAt) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
  const [preTimeline] = await db.select().from(storyTimelines).where(eq(storyTimelines.storyId, storyId));
  const preParsed = compositionSchema.safeParse(preTimeline?.composition);
  let probedComposition = preParsed.success ? preParsed.data : null;
  if (probedComposition) {
    const ids = [...new Set(selectTargetAudioClips(probedComposition, input).clips.flatMap((clip) => clip.assetId ? [clip.assetId] : []))];
    const assets = ids.length ? await db.select(assetFields).from(storedImages).where(and(
      inArray(storedImages.id, ids), eq(storedImages.ownerUserId, ownerId), eq(storedImages.universeId, preStory.universeId),
      isNotNull(storedImages.readyAt), isNull(storedImages.archivedAt))) : [];
    const folder = await mkdtemp(join(tmpdir(), "kisalora-caption-probe-"));
    try {
      const audible = new Set<string>();
      for (const asset of assets) {
        if (await hasAudio(asset, folder)) audible.add(asset.id);
      }
      probedComposition = { ...probedComposition, clips: probedComposition.clips.filter((clip) => clip.assetId && audible.has(clip.assetId)) };
    } finally { await rm(folder, { recursive: true, force: true }); }
  }

  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [{ recent }] = await tx.select({ recent: count() }).from(generationQuotes)
      .where(and(eq(generationQuotes.ownerUserId, ownerId), gt(generationQuotes.createdAt, new Date(now.getTime() - 60000))));
    if (recent >= 30) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);
    const [story] = await tx.select({ universeId: stories.universeId, ownerId: universes.ownerUserId,
      archivedAt: universes.archivedAt }).from(stories).innerJoin(universes, eq(stories.universeId, universes.id))
      .where(and(eq(stories.id, storyId), isNull(stories.deletedAt), isNull(universes.deletedAt)));
    if (!story) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    if (story.ownerId !== ownerId || story.archivedAt) throw new ApiError(403, "FORBIDDEN", "errors.forbidden");
    const { code: planCode, limits } = await readEffectivePlan(tx, ownerId, now);
    const [model] = await tx.select().from(generationModelCatalog).where(and(
      eq(generationModelCatalog.code, "audio-scribe"), eq(generationModelCatalog.active, true), eq(generationModelCatalog.enabled, true)));
    const elevenLabsCfg = await getEffectiveProviderConfig(tx, "elevenlabs");
    const timeline = preTimeline;
    const composition = probedComposition;
    const selection = composition ? selectTargetAudioClips(composition, input) : { clips: [], durationMs: 0, rangeStartMs: 0, rangeEndMs: 0 };
    const unitCredits = model?.credits ?? registry?.credits ?? 6;
    const credits = Math.max(1, Math.ceil(selection.durationMs / 60000)) * unitCredits;
    const balance = await expireAndReadCredit(tx, ownerId, now);
    const available = balance.grants.filter((grant) => grant.source !== "WELCOME").reduce((sum, grant) => sum + grant.available, 0);
    let reason: "ok" | "plan_locked" | "no_audio" | "duration_exceeded" | "insufficient_credits" | "provider_disabled" = "ok";
    if (!elevenLabsCfg.enabled || !model) reason = "provider_disabled";
    else if (!limits.aiAutoCaption || !isModelAllowedForPlan(limits, "audio-scribe")) reason = "plan_locked";
    else if (!selection.clips.length || !selection.durationMs) reason = "no_audio";
    else if (selection.durationMs > AUTO_CAPTION_MAX_DURATION_MS) reason = "duration_exceeded";
    else if (available < credits) reason = "insufficient_credits";
    let quoteId: string | null = null;
    if (reason === "ok" && composition && timeline && model) {
      const [review] = await tx.select({ id: billingReviews.id }).from(billingReviews)
        .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt)));
      if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
      await enforceAccountCapacity(tx, ownerId, limits);
      let estimatedProviderCost: number | null = null;
      if (provider === "elevenlabs") {
        estimatedProviderCost = budgetQuoteForProvider({
          provider: "elevenlabs",
          code: model.code,
          credits,
          unitCredits: model.credits,
          catalogFallbackMicroUsd: model.estimatedCostMicroUsd,
          maxJobOverrideMicroUsd: elevenLabsCfg.maxJobMicroUsd,
        });
      }
      const [quote] = await tx.insert(generationQuotes).values({
        ownerUserId: ownerId, universeId: story.universeId, modelCode: model.code, modelVersion: model.version,
        kind: "audio", providerMode: provider,
        providerConsentVersion: provider === "elevenlabs" && input.providerProcessingAccepted ? "ai-providers-v2" : null,
        parameters: { feature: "auto-caption", storyId, scope: input.scope, language: input.language, durationMs: selection.durationMs },
        taskInput: { kind: "auto-caption", input, revision: timeline.revision, composition, endpoint: model.endpoint || registry?.endpoint },
        prompt: "AI Auto Caption", credits, estimatedStorageBytes: 1024,
        estimatedProviderCost,
        expiresAt: new Date(now.getTime() + 300000), createdAt: now,
      }).returning({ id: generationQuotes.id });
      quoteId = quote.id;
    }
    return { quoteId, allowed: reason === "ok", reason, planCode, provider, mock: provider === "mock",
      modelCode: "audio-scribe" as const, modelDisplayName: model?.displayName ?? registry?.displayName ?? "ElevenLabs Scribe v3", credits, available,
      remaining: Math.max(0, available - credits), durationMs: selection.durationMs, clipCount: selection.clips.length,
      range: selection.durationMs > 0 ? { startMs: selection.rangeStartMs, endMs: selection.rangeEndMs } : null };
  });
}

export async function enqueueCaption(ownerId: string, storyId: string, quoteId: string, key: string) {
  const db = getDatabase();
  const [quote] = await db.select().from(generationQuotes).where(and(eq(generationQuotes.id, quoteId), eq(generationQuotes.ownerUserId, ownerId)));
  const task = captionTaskSchema.safeParse(quote?.taskInput);
  if (!quote || quote.parameters.storyId !== storyId || !task.success) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  return submitJob(db, ownerId, { quoteId, acknowledgedWarningIds: [] }, key);
}

export async function generateAutoCaptions(ownerId: string, storyId: string, input: AutoCaptionInput) {
  const quote = await quoteAutoCaption(ownerId, storyId, input);
  if (!quote.quoteId) {
    if (quote.reason === "provider_disabled") {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
    throw new ApiError(403, quote.reason === "insufficient_credits" ? "INSUFFICIENT_CREDITS" : "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  const job = await enqueueCaption(ownerId, storyId, quote.quoteId, randomUUID());
  const db = getDatabase();
  const { processGeneration } = await import("./worker");
  await processGeneration(db, job.jobId);
  let row: { status: string; result: unknown } | undefined;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    [row] = await db
      .select({ status: generationJobs.status, result: generationJobs.result })
      .from(generationJobs)
      .where(eq(generationJobs.id, job.jobId))
      .limit(1);
    if (!row || row.status === "COMPLETED" || row.status === "FAILED" || row.status === "CANCELLED") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const parsed = captionResultSchema.safeParse(row?.result);
  if (!row || row.status !== "COMPLETED" || !parsed.success) {
    throw new ApiError(502, "GENERATION_FAILED", "errors.unavailable");
  }
  return parsed.data;
}
