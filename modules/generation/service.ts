import { and, count, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  billingReviews, creditReservations, generationJobs, generationModelCatalog, generationOutbox, generationQuotes,
  storedImages, systemHeartbeats, universes,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { generationAvailable, getGenerationProviderMode } from "@/lib/config";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { expireAndReadCredit, lockVerifiedOwner, reserveCredits, settleCredits, welcomeCredit } from "@/modules/credit/ledger";
import type { PlanLimits } from "@/modules/plans/catalog";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { generationModels, generationCreditCost, isPremiumModel, imageSize, modelCodes, terminalStatuses, type GenerationFeature, type jobInput, type pageInput, type quoteInput } from "./contracts";

import { acknowledgeShotQuote, shotContinuity } from "@/modules/story/continuity";
import { budgetQuote, configuredModelCost, reserveProviderBudget } from "./budget";

const activeStatuses = ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"] as const;

function missing() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function ensureGeneration() {
  if (!generationAvailable()) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
}

function enforceGenerationFeature(
  limits: PlanLimits,
  kind: "image" | "video" | "audio",
  modelCode: typeof modelCodes[number],
  feature?: GenerationFeature,
  shotId?: string | null,
) {
  if (isPremiumModel(modelCode) && !limits.premiumGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (shotId && !limits.individualShotRegeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (kind === "image" && !limits.aiImageGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (kind === "audio" && !limits.aiVoiceGeneration) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if (feature === "character" && !limits.aiCharacterStudio) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
  if ((feature === "world" || feature === "place") && !limits.aiWorldStudio) {
    throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
  }
}

export async function getGenerationWorkspaceStatus(
  db: Database, ownerId: string, universeId: string, now = new Date(),
) {
  const accessCondition = or(
    eq(universes.ownerUserId, ownerId),
    sql`EXISTS (SELECT 1 FROM universe_members members WHERE members.universe_id = ${universes.id} AND members.user_id = ${ownerId})`,
  );
  const [project] = await db.select({ id: universes.id, ownerUserId: universes.ownerUserId })
    .from(universes)
    .where(and(eq(universes.id, universeId), accessCondition, isNull(universes.deletedAt)))
    .limit(1);
  if (!project) throw missing();

  const [models, heartbeatRows, planAndBalance] = await Promise.all([
    listModels(db),
    db.select({ lastSeenAt: systemHeartbeats.lastSeenAt })
      .from(systemHeartbeats)
      .where(eq(systemHeartbeats.process, "worker"))
      .limit(1),
    db.transaction(async (tx) => {
      const plan = await readEffectivePlan(tx, project.ownerUserId, now);
      if (project.ownerUserId === ownerId) {
        await welcomeCredit(tx, ownerId, plan.limits.credits);
      }
      const balances = await expireAndReadCredit(tx, project.ownerUserId, now);
      return { plan, availableCredits: balances.available };
    }),
  ]);
  const lastSeen = heartbeatRows[0]?.lastSeenAt ?? null;
  const workerOnline = Boolean(lastSeen && now.getTime() - lastSeen.getTime() < 30_000);
  return {
    available: generationAvailable(),
    providerMode: getGenerationProviderMode(),
    workerOnline,
    workerLastSeenAt: lastSeen ? lastSeen.toISOString() : null,
    availableCredits: planAndBalance.availableCredits,
    planCode: planAndBalance.plan.code,
    limits: planAndBalance.plan.limits,
    models,
  };
}

export async function listModels(db: Database) {
  const mode = getGenerationProviderMode();
  if (!generationAvailable() || mode === "off") return [];
  const rows = await db.select().from(generationModelCatalog).where(and(
    eq(generationModelCatalog.active, true), eq(generationModelCatalog.enabled, true),
  ));
  const catalog = new Map(rows.map((row) => [row.code, row]));
  return modelCodes.flatMap((code) => {
    const version = catalog.get(code);
    if (!version || mode === "fal" && !configuredModelCost(code)) return [];
    return [{ code, provider: mode, ...generationModels[code], version: version.version, credits: version.credits,
      ...(generationModels[code].kind === "image" ? { width: imageSize, height: imageSize } : {}) }];
  });
}

async function requireGenerationProject(
  tx: Transaction, ownerId: string, universeId: string, referenceId: string | null,
) {
  const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
    eq(universes.id, universeId), eq(universes.ownerUserId, ownerId),
    isNull(universes.archivedAt), isNull(universes.deletedAt),
  )).for("update");
  if (!project) throw missing();

  if (referenceId) {
    const [image] = await tx.select({ id: storedImages.id }).from(storedImages).where(and(
      eq(storedImages.id, referenceId), eq(storedImages.ownerUserId, ownerId),
      eq(storedImages.universeId, universeId), eq(storedImages.assetType, "image"), isNotNull(storedImages.readyAt), isNotNull(storedImages.approvedAt), isNull(storedImages.archivedAt),
    ));
    if (!image) throw missing();
  }
  const [review] = await tx.select({ id: billingReviews.intentId }).from(billingReviews)
    .where(and(eq(billingReviews.ownerUserId, ownerId), isNull(billingReviews.resolvedAt))).limit(1);
  if (review) throw new ApiError(403, "BILLING_REVIEW", "errors.billingReview");
}

export async function createQuote(db: Database, ownerId: string, input: z.infer<typeof quoteInput>, now = new Date()) {
  ensureGeneration();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const referenceId = input.referenceVersionIds[0] ?? null;
    await requireGenerationProject(tx, ownerId, input.universeId, referenceId);
    const { limits } = await readEffectivePlan(tx, ownerId, now);
    await enforceAccountCapacity(tx, ownerId, limits);
    enforceGenerationFeature(limits, input.kind, input.modelCode, input.parameters.feature, input.shotId);
    const [{ recent }] = await tx.select({ recent: count() }).from(generationQuotes).where(and(
      eq(generationQuotes.ownerUserId, ownerId), gt(generationQuotes.createdAt, new Date(now.getTime() - 60_000)),
    ));
    if (recent >= 30) throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 60);

    const mode = getGenerationProviderMode();
    const model = generationModels[input.modelCode];
    const [catalogModel] = await tx.select().from(generationModelCatalog).where(and(
      eq(generationModelCatalog.code, input.modelCode), eq(generationModelCatalog.active, true),
      eq(generationModelCatalog.enabled, true),
    )).limit(1);
    if (!catalogModel) throw new ApiError(503, "MODEL_DISABLED", "errors.modelDisabled");
    if (mode === "fal" && input.providerProcessingAccepted !== true) {
      throw new ApiError(422, "PROVIDER_CONSENT_REQUIRED", "errors.providerConsentRequired");
    }
    if (input.shotId && !limits.individualShotRegeneration) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    const context = input.shotId ? await shotContinuity(tx, ownerId, input.universeId, input.shotId, limits.advancedContinuity) : null;
    const requestedPrompt = input.parameters.prompt ?? input.parameters.text;
    const prompt = input.kind === "audio" || !context ? requestedPrompt
      : (requestedPrompt && !context.prompt.startsWith(requestedPrompt + "\n") && requestedPrompt !== context.prompt
        ? requestedPrompt + "\n\n" + context.prompt : context.prompt).slice(0, 4000);
    if (!prompt) throw new ApiError(422, "VALIDATION_ERROR", "errors.validation");
    await welcomeCredit(tx, ownerId, 30);
    const balances = await expireAndReadCredit(tx, ownerId, now);
    const credits = generationCreditCost(input.modelCode, input.parameters.text, catalogModel.credits);
    const estimatedProviderCost = mode === "fal"
      ? budgetQuote(input.modelCode, credits, catalogModel.credits) : null;
    const purchasedOnly = input.kind === "video" && !limits.standardVideo;
    const available = purchasedOnly ? balances.grants.filter((grant) => grant.source === "TOPUP")
      .reduce((total, grant) => total + grant.available, 0) : balances.available;
    if (purchasedOnly && available < credits) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    const [quote] = await tx.insert(generationQuotes).values({
      shotId: input.shotId, contextDigest: context?.stamp,
      ownerUserId: ownerId, universeId: input.universeId, modelCode: input.modelCode,
      modelVersion: catalogModel.version, kind: model.kind, providerMode: mode,
      providerConsentVersion: mode === "fal" ? "fal-processing-v1" : null,
      parameters: { ...input.parameters, ...(input.kind === "audio" ? {} : { prompt }) }, prompt, referenceId,
      credits, estimatedProviderCost, estimatedStorageBytes: model.bytes, expiresAt: new Date(now.getTime() + 300_000),
      createdAt: now,
    }).returning({ id: generationQuotes.id, expiresAt: generationQuotes.expiresAt });
    return {
      quoteId: quote.id, expiresAt: quote.expiresAt, modelCode: input.modelCode, modelVersion: catalogModel.version,
      creditAmount: credits, estimatedStorageBytes: model.bytes, availableCredits: available,
      canGenerate: available >= credits, prompt, warnings: context?.warnings ?? [], provider: mode,
    };
  });
}

function jobAccepted(id: string, status: typeof generationJobs.$inferSelect.status, creditsReserved: number) {
  return { jobId: id, status, creditsReserved, statusUrl: `/api/v1/generation/jobs/${id}` };
}

export async function submitJob(
  db: Database, ownerId: string, input: z.infer<typeof jobInput>, key: string, now = new Date(),
) {
  ensureGeneration();
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [previous] = await tx.select({
      id: generationJobs.id, quoteId: generationJobs.quoteId, status: generationJobs.status,
      credits: generationQuotes.credits,
    }).from(generationJobs).innerJoin(generationQuotes, eq(generationJobs.quoteId, generationQuotes.id))
      .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.idempotencyKey, key)));
    if (previous) {
      if (previous.quoteId !== input.quoteId) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      return jobAccepted(previous.id, previous.status, terminalStatuses.has(previous.status) ? 0 : previous.credits);
    }
    const [quote] = await tx.select().from(generationQuotes).where(and(
      eq(generationQuotes.id, input.quoteId), eq(generationQuotes.ownerUserId, ownerId),
    ));
    if (!quote) throw missing();
    if (quote.expiresAt <= now) throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    const code = z.enum(modelCodes).safeParse(quote.modelCode);
    const [catalogModel] = code.success ? await tx.select().from(generationModelCatalog).where(and(
      eq(generationModelCatalog.code, code.data), eq(generationModelCatalog.version, quote.modelVersion),
      eq(generationModelCatalog.active, true), eq(generationModelCatalog.enabled, true),
    )).limit(1) : [];
    if (!code.success || !catalogModel
      || generationCreditCost(code.data, quote.parameters.text, catalogModel.credits) !== quote.credits
      || generationModels[code.data].kind !== quote.kind
      || quote.providerMode !== getGenerationProviderMode()) {
      throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    }
    const [usedQuote] = await tx.select({ id: generationJobs.id }).from(generationJobs)
      .where(eq(generationJobs.quoteId, quote.id));
    if (usedQuote) throw new ApiError(409, "QUOTE_USED", "errors.quoteUsed");

    await requireGenerationProject(tx, ownerId, quote.universeId, quote.referenceId);
    const { limits } = await readEffectivePlan(tx, ownerId, now);
    await enforceAccountCapacity(tx, ownerId, limits);
    enforceGenerationFeature(limits, quote.kind as "image" | "video" | "audio", code.data, quote.parameters.feature, quote.shotId);
    const [{ active }] = await tx.select({ active: count() }).from(generationJobs).where(and(
      eq(generationJobs.ownerUserId, ownerId), inArray(generationJobs.status, activeStatuses),
    ));
    if (active >= limits.jobs) throw new ApiError(429, "JOB_LIMIT_REACHED", "errors.jobLimit", 2);
    if (quote.shotId && !limits.individualShotRegeneration) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    await acknowledgeShotQuote(tx, quote, input.acknowledgedWarningIds, limits.advancedContinuity);
    const providerBudget = quote.providerMode === "fal" ? quote.estimatedProviderCost : null;
    if (quote.providerMode === "fal" && (!providerBudget || providerBudget <= 0)) {
      throw new ApiError(409, "QUOTE_EXPIRED", "errors.quoteExpired");
    }
    if (providerBudget !== null) await reserveProviderBudget(tx, providerBudget, now);
    const [job] = await tx.insert(generationJobs).values({
      providerBudget, priority: limits.priorityQueue ? 1 : 0, ownerUserId: ownerId, universeId: quote.universeId, quoteId: quote.id, idempotencyKey: key,
      createdAt: now, updatedAt: now,
    }).returning({ id: generationJobs.id, status: generationJobs.status });
    await reserveCredits(tx, ownerId, job.id, quote.credits, now, quote.kind === "video" && !limits.standardVideo);
    await reserveImageBytes(tx, ownerId, quote.universeId, quote.estimatedStorageBytes, limits,
      job.id, quote.kind as "image" | "audio" | "video", quote.providerMode);
    await tx.insert(generationOutbox).values({ jobId: job.id });
    return jobAccepted(job.id, job.status, quote.credits);
  });
}

const jobFields = {
  id: generationJobs.id, universeId: generationJobs.universeId, status: generationJobs.status,
  modelCode: generationQuotes.modelCode, providerMode: generationQuotes.providerMode, creditAmount: generationQuotes.credits,
  cancelRequestedAt: generationJobs.cancelRequestedAt, errorCode: generationJobs.errorCode,
  createdAt: generationJobs.createdAt, updatedAt: generationJobs.updatedAt,
  assetId: storedImages.id, reservationState: creditReservations.state,
};

type JobRow = { assetId: string | null; creditAmount: number; reservationState: string | null; providerMode: string };

function publicJob<T extends JobRow>(row: T) {
  const { reservationState, providerMode, ...publicFields } = row;
  return { ...publicFields, creditsReserved: reservationState === "RESERVED" ? row.creditAmount : 0,
    provider: z.enum(["mock", "fal"]).parse(providerMode) };
}

function selectJobs(db: Database) {
  return db.select(jobFields).from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .leftJoin(storedImages, and(eq(storedImages.generationJobId, generationJobs.id), isNotNull(storedImages.readyAt)))
    .leftJoin(creditReservations, eq(creditReservations.jobId, generationJobs.id));
}

export async function getJob(db: Database, ownerId: string, id: string) {
  const [job] = await selectJobs(db).where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.id, id))).limit(1);
  if (!job) throw missing();
  return publicJob(job);
}

export async function listJobs(db: Database, ownerId: string, page: z.infer<typeof pageInput>) {
  const items = await selectJobs(db).where(and(
    eq(generationJobs.ownerUserId, ownerId),
    page.cursor ? sql`(${generationJobs.createdAt}, ${generationJobs.id}) < (
      SELECT created_at, id FROM generation_jobs WHERE owner_user_id = ${ownerId} AND id = ${page.cursor}
    )` : undefined,
  )).orderBy(desc(generationJobs.createdAt), desc(generationJobs.id)).limit(page.limit + 1);
  return {
    items: items.slice(0, page.limit).map(publicJob),
    nextCursor: items.length > page.limit ? items[page.limit - 1].id : null,
  };
}

export async function releaseGeneration(
  tx: Transaction, ownerId: string, id: string, status: "FAILED" | "CANCELLED", now: Date, errorCode: string | null,
) {
  await settleCredits(tx, ownerId, id, "RELEASE", now);
  await tx.delete(storedImages).where(and(eq(storedImages.generationJobId, id), isNull(storedImages.readyAt)));
  await tx.update(generationJobs).set({
    status, leaseUntil: null, attemptToken: null, errorCode, updatedAt: now,
  }).where(eq(generationJobs.id, id));
}

export async function requestCancellation(db: Database, ownerId: string, id: string, now = new Date()) {
  await db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [job] = await tx.select({ status: generationJobs.status, providerState: generationJobs.providerState })
      .from(generationJobs).where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.id, id))).for("update");
    if (!job) throw missing();
    if (job.providerState !== "NOT_SUBMITTED") {
      throw new ApiError(409, "PROVIDER_JOB_CANNOT_CANCEL", "errors.providerCancelUnavailable");
    }
    if (job.status === "QUEUED") {
      await releaseGeneration(tx, ownerId, id, "CANCELLED", now, null);
    } else if (!terminalStatuses.has(job.status)) {
      await tx.update(generationJobs).set({ cancelRequestedAt: now, updatedAt: now }).where(eq(generationJobs.id, id));
    }
  });
  return getJob(db, ownerId, id);
}
