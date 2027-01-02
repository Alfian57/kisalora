import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rm, stat, writeFile } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { and, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { fromDrizzle, PgBoss } from "pg-boss";
import sharp from "sharp";
import { z } from "zod";
import type { Database, Transaction } from "@/db/connect";
import {
  assetDependencies,
  dialogueLines,
  generationJobs,
  generationModelCatalog,
  generationOutbox,
  generationQuotes,
  scenes,
  shots,
  stories,
  storedImages,
  universes,
  user,
  voiceProfiles,
  voiceProfileVersions,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { fetchSafePublicHttps } from "@/lib/net/ssrf";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { assetFiles, commitStagedAsset, createScratchFilePath, deleteAssetObject, materializeAsset } from "@/modules/asset/storage";
import { settleCredits } from "@/modules/credit/ledger";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import { configuredModelCost, settleProviderSpendForJob } from "./budget";
import { generationModels, terminalStatuses } from "./contracts";
import { extractAndPersistVideoTailFrame } from "./frame-extractor";
import { renderMockImage } from "./mock-image";
import { renderMockAdvancedAudio, renderMockLipSyncVideo, renderMockVideo } from "./mock-media";
import {
  activeAiProviders,
  getModelRegistryEntry,
  resolveEffectiveDurationSeconds,
  type ActiveAiProvider,
  type ModelCapabilities,
} from "./model-registry";
import { resolveElevenLabsOperation } from "./providers/elevenlabs";
import { getFreshProviderEnabled } from "./providers/config-store";
import { ProviderApiError } from "./providers/key-pool";
import { getMediaProviderAdapter, isActiveAiProvider } from "./providers/registry";
import type { ExtractedStemFile, ProviderExecutionTelemetry } from "./providers/types";
import { classifyProviderLogError, recordAiProviderLog } from "./providers/usage-logger";
import { releaseGeneration } from "./service";
import { moderateContent, ModerationError, CONTENT_POLICY_VERSION } from "./moderation";
import { assertRestrictedMediaInputs, assertPermittedVoiceIds, mediaHasSyntheticProvenance, LIVE_SYNTHETIC_POLICY, MOCK_SYNTHETIC_POLICY } from "./content-policy";
import { compositeFacePatchZeroDrift, compositeMaskInpaintZeroDrift } from "./face-patch-core";
import { sliceAndLinkSheetOutputs } from "./sheet-slicer";

export const generationQueue = "generation-media";
const maxAttempts = 3;
const leaseMs = 30 * 60_000;
const execFile = promisify(execFileCallback);

type MediaKind = "image" | "audio" | "video";
type OutputMetadata = {
  assetType: MediaKind;
  mime: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
};

export async function dispatchGeneration(db: Database, boss: PgBoss, now = new Date()) {
  return db.transaction(async (tx) => {
    const pending = await tx.select({ id: generationOutbox.jobId }).from(generationOutbox)
      .innerJoin(generationJobs, eq(generationJobs.id, generationOutbox.jobId))
      .where(and(isNull(generationOutbox.publishedAt), lte(generationOutbox.notBefore, now)))
      .orderBy(sql`${generationOutbox.createdAt} - ${generationJobs.priority} * interval '30 seconds'`).limit(25)
      .for("update", { of: generationOutbox, skipLocked: true });
    for (const { id } of pending) {
      const queued = await boss.send(generationQueue, { jobId: id }, { db: fromDrizzle(tx, sql) });
      if (!queued) throw new Error("Queue insert did not return an identifier.");
      await tx.update(generationOutbox).set({ publishedAt: now }).where(eq(generationOutbox.jobId, id));
    }
    return pending.length;
  });
}

async function lockJob(tx: Transaction, ownerId: string, id: string) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
  const [job] = await tx.select().from(generationJobs).where(eq(generationJobs.id, id)).for("update");
  return job;
}

async function claimJob(db: Database, id: string, now: Date) {
  const [entry] = await db.select({ ownerId: generationJobs.ownerUserId, providerMode: generationQuotes.providerMode })
    .from(generationJobs).innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(eq(generationJobs.id, id));
  if (!entry) return null;
  const isLiveProvider = entry.providerMode !== "mock";
  return db.transaction(async (tx) => {
    const job = await lockJob(tx, entry.ownerId, id);
    if (!job || terminalStatuses.has(job.status) || (job.leaseUntil && job.leaseUntil > now)) return null;
    if (job.providerState === "SUBMITTING" && !job.providerRequestId) {
      await tx.update(generationJobs).set({
        status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROVIDER_SUBMISSION_UNKNOWN",
        leaseUntil: null, attemptToken: null, updatedAt: now,
      }).where(eq(generationJobs.id, id));
      return null;
    }
    if (isLiveProvider && job.providerState === "SUCCEEDED") {
      await tx.update(generationJobs).set({
        status: "RECONCILIATION", providerState: "SUCCEEDED", errorCode: "PROVIDER_RESULT_REQUIRES_RECONCILIATION",
        leaseUntil: null, attemptToken: null, updatedAt: now,
      }).where(eq(generationJobs.id, id));
      return null;
    }
    if (isLiveProvider && job.attempts >= maxAttempts && job.providerRequestId) {
      await tx.update(generationJobs).set({
        status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROVIDER_RESULT_REQUIRES_RECONCILIATION",
        leaseUntil: null, attemptToken: null, updatedAt: now,
      }).where(eq(generationJobs.id, id));
      return null;
    }
    if ((job.cancelRequestedAt && !(isLiveProvider && job.providerRequestId)) || job.attempts >= maxAttempts) {
      await cleanupOutput(tx, job.ownerUserId, job.universeId, id, job.attemptToken);
      await releaseGeneration(
        tx,
        entry.ownerId,
        id,
        job.cancelRequestedAt ? "CANCELLED" : "FAILED",
        now,
        job.cancelRequestedAt ? null : "GENERATION_FAILED",
      );
      return null;
    }
    if (job.attemptToken) await cleanupOutput(tx, job.ownerUserId, job.universeId, id, job.attemptToken, false);
    const token = randomUUID();
    const [claim] = await tx.update(generationJobs).set({
      status: "PROCESSING", attemptToken: token, attempts: job.attempts + 1,
      leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now,
    }).where(eq(generationJobs.id, id)).returning();
    return { ...claim, attemptToken: token };
  });
}

async function cleanupOutput(
  tx: Transaction, ownerId: string, universeId: string, id: string, token: string | null, includeOriginal = true,
) {
  const [asset] = await tx.select({ id: storedImages.id, assetType: storedImages.assetType }).from(storedImages)
    .where(and(eq(storedImages.generationJobId, id), isNull(storedImages.readyAt)));
  if (!asset) return;
  try {
    const paths = await assetFiles(ownerId, universeId, asset.assetType, asset.id);
    if (token) await rm(`${paths.temporary}.${token}`, { force: true });
    if (includeOriginal) await deleteAssetObject(ownerId, universeId, asset.assetType, asset.id).catch(() => undefined);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

async function downloadProviderMediaFile(
  provider: ActiveAiProvider,
  url: string,
  outputPath: string,
  maximumBytes: number,
  authBearerToken?: string,
) {
  const adapter = getMediaProviderAdapter(provider);
  const headers: Record<string, string> = {};
  if (authBearerToken) {
    headers.Authorization = `Bearer ${authBearerToken}`;
  }
  const response = await fetchSafePublicHttps(url, adapter.allowedMediaHostSuffixes(), {
    headers,
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) throw new Error(`${provider} output download failed.`);
  const headerLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(headerLength) && headerLength > maximumBytes) {
    throw new Error(`${provider} output exceeds its storage reservation.`);
  }
  const hash = createHash("sha256");
  let bytes = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maximumBytes) return callback(new Error(`${provider} output exceeds its storage reservation.`));
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(
    Readable.from(response.body as unknown as AsyncIterable<Uint8Array>),
    meter,
    createWriteStream(outputPath, { flags: "wx", mode: 0o640 }),
  );
  if (!bytes) throw new Error(`${provider} returned an empty output file.`);
  return { bytes, sha256: hash.digest("hex") };
}

async function probeOutput(path: string, kind: MediaKind): Promise<OutputMetadata> {
  if (kind === "image") {
    const image = await sharp(path, { limitInputPixels: 24_000_000, failOn: "warning" }).metadata();
    if (!image.width || !image.height || !["png", "jpeg", "webp"].includes(image.format ?? "")) {
      throw new Error("Generated image failed media validation.");
    }
    return {
      assetType: "image",
      mime: image.format === "jpeg" ? "image/jpeg" : `image/${image.format}`,
      width: image.width,
      height: image.height,
      durationMs: null,
    };
  }
  const { stdout } = await execFile(
    "ffprobe",
    ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height", "-of", "json", path],
    { timeout: 30_000, maxBuffer: 256_000 },
  );
  const parsed = JSON.parse(stdout) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
  };
  const durationMs = Math.round(Number(parsed.format?.duration) * 1000);
  const streams = parsed.streams ?? [];
  if (!Number.isSafeInteger(durationMs) || durationMs < 100) throw new Error("Generated media has an invalid duration.");
  if (kind === "audio") {
    if (!streams.some((stream) => stream.codec_type === "audio" && ["mp3", "aac", "opus"].includes(stream.codec_name ?? ""))) {
      throw new Error("Generated audio failed codec validation.");
    }
    return { assetType: "audio", mime: "audio/mpeg", width: null, height: null, durationMs };
  }
  const video = streams.find((stream) => stream.codec_type === "video");
  const containers = parsed.format?.format_name?.split(",") ?? [];
  if (!video?.width || !video.height || !containers.some((container) => ["mov", "mp4"].includes(container))) {
    throw new Error("Generated video failed codec validation.");
  }
  return { assetType: "video", mime: "video/mp4", width: video.width, height: video.height, durationMs };
}

type GenerationInput = {
  prompt: string;
  negativePrompt: string;
  shotId: string | null;
  parameters: typeof generationQuotes.$inferSelect.parameters;
  kind: MediaKind;
  modelCode: string;
  modelVersion: number;
  endpoint: string;
  capabilities: ModelCapabilities;
  estimatedCostMicroUsd: number;
  providerMode: "mock" | ActiveAiProvider;
  referenceId: string | null;
  endReferenceId: string | null;
  audioReferenceId: string | null;
  videoReferenceId: string | null;
  durationSeconds: number | null;
  referenceIds: string[];
  referenceMime: string | null;
  imageId: string;
  limit: number;
};

async function readGenerationInput(
  db: Database,
  claim: Awaited<ReturnType<typeof claimJob>>,
): Promise<GenerationInput | null> {
  if (!claim) return null;
  const referenceAsset = alias(storedImages, "generation_reference_asset");
  const [row] = await db.select({
    prompt: generationQuotes.prompt,
    negativePrompt: generationQuotes.negativePrompt,
    shotId: generationQuotes.shotId,
    parameters: generationQuotes.parameters,
    kind: generationQuotes.kind,
    modelCode: generationQuotes.modelCode,
    modelVersion: generationQuotes.modelVersion,
    providerMode: generationQuotes.providerMode,
    referenceId: generationQuotes.referenceId,
    endReferenceId: generationQuotes.endReferenceId,
    audioReferenceId: generationQuotes.audioReferenceId,
    videoReferenceId: generationQuotes.videoReferenceId,
    durationSeconds: generationQuotes.durationSeconds,
    referenceIds: generationQuotes.referenceIds,
    imageId: storedImages.id,
    referenceMime: referenceAsset.mime,
    limit: storedImages.bytes,
  }).from(generationQuotes).innerJoin(storedImages, eq(storedImages.generationJobId, claim.id))
    .leftJoin(referenceAsset, eq(referenceAsset.id, generationQuotes.referenceId))
    .where(eq(generationQuotes.id, claim.quoteId));
  if (!row) return null;
  const entry = getModelRegistryEntry(row.modelCode);
  const kind = z.enum(["image", "audio", "video"]).safeParse(row.kind);
  const providerMode = z.enum(["mock", ...activeAiProviders]).safeParse(row.providerMode);
  if (!entry || !kind.success || !providerMode.success || entry.kind !== kind.data) return null;

  const [catalogRow] = await db
    .select({
      endpoint: generationModelCatalog.endpoint,
      capabilities: generationModelCatalog.capabilities,
      estimatedCostMicroUsd: generationModelCatalog.estimatedCostMicroUsd,
    })
    .from(generationModelCatalog)
    .where(and(eq(generationModelCatalog.code, row.modelCode), eq(generationModelCatalog.version, row.modelVersion)))
    .limit(1);

  const capabilities: ModelCapabilities = {
    ...entry.capabilities,
    ...(catalogRow?.capabilities ?? {}),
  };
  const endpoint = catalogRow?.endpoint?.trim() || entry.endpoint;
  const estimatedCostMicroUsd = catalogRow?.estimatedCostMicroUsd ?? entry.estimatedCostMicroUsd;
  const refIds = row.referenceIds?.length ? row.referenceIds : row.referenceId ? [row.referenceId] : [];
  return {
    ...row,
    modelCode: row.modelCode,
    modelVersion: row.modelVersion,
    endpoint,
    capabilities,
    estimatedCostMicroUsd,
    kind: kind.data,
    providerMode: providerMode.data,
    referenceIds: refIds,
  };
}

type LiveProviderMediaResult =
  | {
      kind: "url";
      url: string;
      authBearerToken?: string;
      additionalStems?: ExtractedStemFile[];
      providerRequestId: string | null;
      providerKeyId: string | null;
      telemetry?: ProviderExecutionTelemetry;
      asyncMode: boolean;
      submitLatencyMs: number | null;
      pollDurationMs: number | null;
      pollCount: number | null;
    }
  | {
      kind: "direct_file";
      bytes: number;
      sha256: string;
      additionalStems?: ExtractedStemFile[];
      providerRequestId: string | null;
      providerKeyId: string | null;
      telemetry?: ProviderExecutionTelemetry;
      asyncMode: boolean;
      submitLatencyMs: number | null;
      pollDurationMs: number | null;
      pollCount: number | null;
    };

async function executeLiveProviderMedia(
  db: Database,
  provider: ActiveAiProvider,
  claim: NonNullable<Awaited<ReturnType<typeof claimJob>>>,
  input: GenerationInput,
  references: Array<{ path: string; mime: string; role?: string; label?: string }>,
  endReference: { path: string; mime: string } | null,
  audioReference: { path: string; mime: string } | null,
  videoReference: { path: string; mime: string } | null,
  temporaryPath: string,
  extra?: {
    maskReference?: { path: string; mime: string } | null;
    extraVideoReferences?: Array<{ path: string; mime: string }>;
    extraAudioReferences?: Array<{ path: string; mime: string }>;
  },
): Promise<LiveProviderMediaResult> {
  const adapter = getMediaProviderAdapter(provider);
  const endpoint = input.endpoint;
  const operation = input.capabilities.operation ?? resolveElevenLabsOperation(input.modelCode, input.capabilities);
  let requestId = claim.providerRequestId;
  let activeKeyId = claim.providerKeyId ?? null;
  let submitTelemetry: ProviderExecutionTelemetry | undefined;
  let submitLatencyMs: number | null = null;

  const extendLease = async () => {
    await db.update(generationJobs)
      .set({ leaseUntil: new Date(Date.now() + leaseMs), updatedAt: new Date() })
      .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
  };

  if (!requestId) {
    const providerEnabled = await getFreshProviderEnabled(db, provider);
    if (!providerEnabled) {
      throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    }
    if (!(await adapter.isConfigured(db))) {
      throw new Error(`AI provider '${provider}' is disabled or not configured.`);
    }
    if (configuredModelCost(input.modelCode, input.estimatedCostMicroUsd) === null || claim.providerBudget === null) {
      throw new Error("The provider model or cost has not been approved.");
    }
    if (claim.providerState !== "NOT_SUBMITTED") throw new Error("The provider submission needs reconciliation.");

    const [submitting] = await db.update(generationJobs).set({
      providerState: "SUBMITTING",
      provider,
      modelCode: input.modelCode,
      modelVersion: input.modelVersion,
      providerEndpoint: endpoint,
      leaseUntil: new Date(Date.now() + leaseMs),
      updatedAt: new Date(),
    }).where(and(
      eq(generationJobs.id, claim.id),
      eq(generationJobs.attemptToken, claim.attemptToken),
      isNull(generationJobs.cancelRequestedAt),
      eq(generationJobs.providerState, "NOT_SUBMITTED"),
    )).returning({ id: generationJobs.id });
    if (!submitting) {
      throw new Error("Generation job was cancelled or already submitted before provider dispatch.");
    }

    const submitStartedAt = Date.now();
    const outcome = await adapter.submitOrExecute(
      db,
      {
        jobId: claim.id,
        modelCode: input.modelCode,
        endpointOverride: endpoint,
        capabilitiesOverride: input.capabilities,
        parameters: {
          ...input.parameters,
          prompt: input.prompt,
          negativePrompt: input.negativePrompt,
          durationSeconds: input.durationSeconds ?? input.parameters.durationSeconds,
        },
        references,
        endReference,
        audioReference,
        videoReference,
        maskReference: extra?.maskReference ?? null,
        extraVideoReferences: extra?.extraVideoReferences,
        extraAudioReferences: extra?.extraAudioReferences,
      },
      temporaryPath,
    );
    submitLatencyMs = Date.now() - submitStartedAt;
    submitTelemetry = outcome.telemetry;
    activeKeyId = outcome.keyId;

    if (outcome.kind === "direct_file") {
      const fileStat = await stat(/* turbopackIgnore: true */ temporaryPath);
      if (!fileStat.size || fileStat.size > input.limit) {
        throw new Error(`${provider} output exceeds its storage reservation.`);
      }
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(/* turbopackIgnore: true */ temporaryPath)) hash.update(chunk);
      await db.update(generationJobs).set({
        providerState: "SUCCEEDED",
        providerEndpoint: outcome.endpoint,
        providerKeyId: outcome.keyId,
        actualPriceMicroUsd: claim.providerBudget,
        ...(outcome.extraMeta ? { result: outcome.extraMeta } : {}),
        leaseUntil: new Date(Date.now() + leaseMs),
        updatedAt: new Date(),
      }).where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
      return {
        kind: "direct_file",
        bytes: fileStat.size,
        sha256: hash.digest("hex"),
        ...(outcome.additionalStems?.length ? { additionalStems: outcome.additionalStems } : {}),
        providerRequestId: submitTelemetry?.providerRequestId ?? null,
        providerKeyId: activeKeyId,
        telemetry: submitTelemetry,
        asyncMode: false,
        submitLatencyMs,
        pollDurationMs: null,
        pollCount: null,
      };
    }

    if (outcome.kind === "url") {
      await db.update(generationJobs).set({
        providerState: "SUCCEEDED",
        providerEndpoint: outcome.endpoint,
        providerKeyId: outcome.keyId,
        actualPriceMicroUsd: claim.providerBudget,
        ...(outcome.extraMeta ? { result: outcome.extraMeta } : {}),
        leaseUntil: new Date(Date.now() + leaseMs),
        updatedAt: new Date(),
      }).where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
      return {
        kind: "url",
        url: outcome.url,
        providerRequestId: submitTelemetry?.providerRequestId ?? null,
        providerKeyId: activeKeyId,
        telemetry: submitTelemetry,
        asyncMode: false,
        submitLatencyMs,
        pollDurationMs: null,
        pollCount: null,
      };
    }

    requestId = outcome.requestId;
    const [saved] = await db.update(generationJobs).set({
      providerState: "SUBMITTED",
      providerEndpoint: outcome.endpoint,
      providerRequestId: requestId,
      providerKeyId: outcome.keyId,
      leaseUntil: new Date(Date.now() + leaseMs),
      updatedAt: new Date(),
    }).where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)))
      .returning({ id: generationJobs.id });
    if (!saved) throw new Error(`Could not persist ${provider} request state.`);
  }

  if (!adapter.waitForAsyncResult) {
    throw new Error(`Provider '${provider}' does not support async polling for operation '${operation}'.`);
  }

  const pollStartedAt = Date.now();
  const asyncResult = await adapter.waitForAsyncResult(db, operation, requestId, {
    modelCode: input.modelCode,
    capabilities: input.capabilities,
    keyId: activeKeyId,
    targetLanguage: input.parameters.targetLanguage ?? input.parameters.language,
    directOutputPath: temporaryPath,
    extendLease,
  });
  const pollDurationMs = Date.now() - pollStartedAt;

  await db.update(generationJobs).set({
    providerState: "SUCCEEDED",
    actualPriceMicroUsd: claim.providerBudget,
    leaseUntil: new Date(Date.now() + leaseMs),
    updatedAt: new Date(),
  }).where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));

  if (asyncResult.kind === "direct_file") {
    const fileStat = await stat(/* turbopackIgnore: true */ temporaryPath);
    if (!fileStat.size || fileStat.size > input.limit) {
      throw new Error(`${provider} output exceeds its storage reservation.`);
    }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(/* turbopackIgnore: true */ temporaryPath)) hash.update(chunk);
    return {
      kind: "direct_file",
      bytes: fileStat.size,
      sha256: hash.digest("hex"),
      providerRequestId: requestId,
      providerKeyId: activeKeyId,
      telemetry: submitTelemetry,
      asyncMode: true,
      submitLatencyMs,
      pollDurationMs,
      pollCount: asyncResult.pollCount ?? null,
    };
  }
  return {
    kind: "url",
    url: asyncResult.url,
    authBearerToken: asyncResult.authBearerToken,
    providerRequestId: requestId,
    providerKeyId: activeKeyId,
    telemetry: submitTelemetry,
    asyncMode: true,
    submitLatencyMs,
    pollDurationMs,
    pollCount: asyncResult.pollCount ?? null,
  };
}

function extension(kind: MediaKind) {
  return kind === "image" ? "png" : kind === "audio" ? "mp3" : "mp4";
}

function safeWorkerError(error: unknown): { code?: string; message: string } {
  if (error instanceof Error) {
    const record = error as Error & { code?: unknown; cause?: unknown };
    const code =
      typeof record.code === "string"
        ? record.code
        : record.cause &&
            typeof record.cause === "object" &&
            "code" in record.cause &&
            typeof (record.cause as { code?: unknown }).code === "string"
          ? (record.cause as { code: string }).code
          : undefined;
    return { code, message: error.message.slice(0, 300) };
  }
  return { message: String(error).slice(0, 300) };
}

function isMissingSchemaError(error: unknown): boolean {
  const { code, message } = safeWorkerError(error);
  if (code === "42P01" || code === "3F000") return true;
  return /pgboss/i.test(message) && /does not exist/i.test(message);
}

async function processStructuredTask(
  db: Database,
  claim: NonNullable<Awaited<ReturnType<typeof claimJob>>>,
  quote: typeof generationQuotes.$inferSelect,
) {
  let providerDispatchStarted = false;
  try {
    if (!quote.parameters.storyId) throw new Error("The target story is unavailable.");
    const [activeStory] = await db.select({ id: stories.id }).from(stories)
      .innerJoin(universes, eq(stories.universeId, universes.id))
      .where(and(eq(stories.id, quote.parameters.storyId), eq(stories.universeId, quote.universeId),
        isNull(stories.deletedAt), isNull(universes.deletedAt), isNull(universes.archivedAt)));
    if (!activeStory) throw new Error("The target story is unavailable.");
    if (quote.providerMode !== "mock" && !claim.providerRequestId && !claim.providerBudget) {
      throw new Error("Provider processing is unavailable.");
    }
    if (!claim.providerRequestId) {
      const taskRegistry = getModelRegistryEntry(quote.modelCode);
      const taskProvider = isActiveAiProvider(quote.providerMode)
        ? quote.providerMode
        : taskRegistry?.provider;
      if (taskProvider) {
        const providerEnabled = await getFreshProviderEnabled(db, taskProvider);
        if (!providerEnabled) {
          throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
        }
      }
    }
    const markSubmitting = async () => {
      if (quote.providerMode === "mock" || claim.providerRequestId || providerDispatchStarted) return;
      const [started] = await db.update(generationJobs).set({ providerState: "SUBMITTING", updatedAt: new Date() })
        .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken), isNull(generationJobs.cancelRequestedAt)))
        .returning({ id: generationJobs.id });
      if (!started) throw new Error("Generation job was cancelled before provider dispatch.");
      providerDispatchStarted = true;
    };
    await moderateContent({ live: quote.providerMode !== "mock", stage: "input", texts: [quote.compiledPrompt, quote.negativePrompt, quote.parameters.prompt, quote.parameters.text] });
    await db.update(generationJobs).set({ moderationPolicyVersion: CONTENT_POLICY_VERSION }).where(eq(generationJobs.id, claim.id));
    let result: Record<string, unknown>;
    if (quote.kind === "llm") {
      await markSubmitting();
      result = await (await import("./scene-task")).executeSceneTask(db, quote, {
        jobId: claim.id,
        ownerUserId: claim.ownerUserId,
        estimatedCostMicroUsd: claim.providerBudget ?? claim.estimatedPriceMicroUsd,
      });
    } else {
      result = await (await import("./caption-task")).executeCaptionTask(db, quote, {
        requestId: claim.providerRequestId, endpoint: claim.providerEndpoint,
        jobId: claim.id,
        estimatedCostMicroUsd: claim.providerBudget ?? claim.estimatedPriceMicroUsd,
        onSubmitted: async (requestId, endpoint) => {
          const [saved] = await db.update(generationJobs).set({
            providerRequestId: requestId, providerEndpoint: endpoint,
            providerState: "SUBMITTED", updatedAt: new Date(),
          })
            .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)))
            .returning({ id: generationJobs.id });
          if (!saved) throw new Error("Could not persist transcription request.");
          providerDispatchStarted = true;
        },
      });
    }
    await moderateContent({ live: quote.providerMode !== "mock", stage: "output", texts: [JSON.stringify(result)] });
    await db.transaction(async (tx) => {
      const current = await lockJob(tx, claim.ownerUserId, claim.id);
      if (current?.attemptToken !== claim.attemptToken) return;
      const now = new Date();
      if (!await settleCredits(tx, claim.ownerUserId, claim.id, "COMMIT", now)) {
        throw new Error("Credit reservation already settled.");
      }
      await settleProviderSpendForJob(tx, claim.id, "COMMITTED", {
        actualMicroUsd: current.providerBudget ?? undefined,
        now,
      });
      await tx.update(generationJobs).set({
        status: "COMPLETED",
        providerState: "SUCCEEDED",
        actualPriceMicroUsd: current.providerBudget ?? current.estimatedPriceMicroUsd,
        result,
        attemptToken: null,
        leaseUntil: null,
        updatedAt: now,
      }).where(eq(generationJobs.id, claim.id));
    });
  } catch (error) {
    console.error("[generation] Structured task error.", { jobId: claim.id, ...safeWorkerError(error) });
    const statusProp = (error as { status?: unknown } | null)?.status;
    const errorCodeProp = (error as { code?: unknown } | null)?.code;
    const isProviderDisabledError =
      errorCodeProp === "PROVIDER_DISABLED" || errorCodeProp === "MODEL_DISABLED";
    const isDefinitiveClientError =
      (typeof statusProp === "number" && statusProp >= 400 && statusProp < 500)
      || (isProviderDisabledError && !claim.providerRequestId);
    await db.transaction(async (tx) => {
      const current = await lockJob(tx, claim.ownerUserId, claim.id);
      if (current?.attemptToken !== claim.attemptToken) return;
      const now = new Date();
      const isLive = quote.providerMode !== "mock";
      if (error instanceof ModerationError && (error.stage === "output" || error.status === 422)) {
        if (error.stage === "output" && providerDispatchStarted) await settleProviderSpendForJob(tx, claim.id, "COMMITTED", { actualMicroUsd: current.providerBudget ?? undefined, now });
        await releaseGeneration(tx, claim.ownerUserId, claim.id, "FAILED", now, error.code);
      } else if (isLive && current.providerState === "SUBMITTING" && !current.providerRequestId && !isDefinitiveClientError) {
        await tx.update(generationJobs).set({
          status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROVIDER_SUBMISSION_UNKNOWN",
          leaseUntil: null, attemptToken: null, updatedAt: now,
        }).where(eq(generationJobs.id, claim.id));
      } else if (isDefinitiveClientError || current.cancelRequestedAt || current.attempts >= maxAttempts) {
        const failureCode =
          error instanceof ModerationError
          || (isDefinitiveClientError && error instanceof ApiError)
            ? error.code
            : isProviderDisabledError && typeof errorCodeProp === "string"
              ? errorCodeProp
              : "GENERATION_FAILED";
        await releaseGeneration(
          tx,
          claim.ownerUserId,
          claim.id,
          current.cancelRequestedAt ? "CANCELLED" : "FAILED",
          now,
          current.cancelRequestedAt ? null : failureCode,
        );
      } else {
        await tx.update(generationJobs).set({ leaseUntil: now, updatedAt: now }).where(eq(generationJobs.id, claim.id));
        await tx.update(generationOutbox).set({
          publishedAt: null, notBefore: new Date(now.getTime() + 1000 * 2 ** current.attempts),
        }).where(eq(generationOutbox.jobId, claim.id));
      }
    });
  }
}

export async function processGeneration(db: Database, id: string) {
  const claim = await claimJob(db, id, new Date());
  if (!claim) return;
  let temporary: string | null = null;
  let extraStemTemps: ExtractedStemFile[] = [];
  let maskAssetIdToClean: string | undefined;
  const materializedCleanups: Array<() => Promise<void>> = [];
  try {
    const [quoteRow] = await db.select().from(generationQuotes).where(eq(generationQuotes.id, claim.quoteId));
    if (quoteRow?.taskInput) {
      await processStructuredTask(db, claim, quoteRow);
      return;
    }
    const input = await readGenerationInput(db, claim);
    if (!input) throw new Error("Generation input or file reservation is missing.");
    maskAssetIdToClean = input.parameters.inpaintMaskAssetId;
    const output = await assetFiles(claim.ownerUserId, claim.universeId, input.kind, input.imageId, true);
    temporary = `${output.temporary}.${claim.attemptToken}`;
    const allLookupIds = [
      ...input.referenceIds,
      ...(input.endReferenceId ? [input.endReferenceId] : []),
      ...(input.audioReferenceId ? [input.audioReferenceId] : []),
      ...(input.videoReferenceId ? [input.videoReferenceId] : []),
      ...(input.parameters.inpaintMaskAssetId ? [input.parameters.inpaintMaskAssetId] : []),
      ...(input.parameters.videoReferenceIds ?? []),
      ...(input.parameters.audioReferenceIds ?? []),
    ];
    const refRows = allLookupIds.length
      ? await db.select({ id: storedImages.id, mime: storedImages.mime, assetType: storedImages.assetType }).from(storedImages)
          .where(inArray(storedImages.id, allLookupIds))
      : [];
    const mimeById = new Map(refRows.map((r) => [r.id, r.mime ?? "image/png"]));
    const assetTypeById = new Map(refRows.map((r) => [r.id, r.assetType]));
    const roleByAssetId = new Map(
      (input.parameters.referenceRoles ?? []).map((r) => [r.assetId, r]),
    );
    const resolvedRefs: Array<{ path: string; mime: string; role?: string; label?: string }> = [];
    for (const refId of input.referenceIds) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "image", refId);
      materializedCleanups.push(mat.cleanup);
      const binding = roleByAssetId.get(refId);
      resolvedRefs.push({
        path: mat.path,
        mime: mimeById.get(refId) ?? "image/png",
        role: binding?.role,
        label: binding?.label,
      });
    }
    let endReference: { path: string; mime: string } | null = null;
    if (input.endReferenceId) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "image", input.endReferenceId);
      materializedCleanups.push(mat.cleanup);
      endReference = { path: mat.path, mime: mimeById.get(input.endReferenceId) ?? "image/png" };
    }
    let audioReference: { path: string; mime: string } | null = null;
    if (input.audioReferenceId) {
      const refKind = assetTypeById.get(input.audioReferenceId) === "video" ? "video" : "audio";
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, refKind, input.audioReferenceId);
      materializedCleanups.push(mat.cleanup);
      if (refKind === "video") {
        // Extract embedded audio track from video clip for ElevenLabs Audio Isolation
        const extractedAudioPath = await createScratchFilePath(`kisalora-extract-${randomUUID()}.mp3`);
        await execFile(
          "ffmpeg",
          [
            "-nostdin", "-y", "-protocol_whitelist", "file,pipe",
            "-i", mat.path, "-vn", "-acodec", "libmp3lame", "-q:a", "3", extractedAudioPath,
          ],
          { timeout: 30_000, maxBuffer: 512_000 },
        );
        materializedCleanups.push(async () => {
          await rm(extractedAudioPath, { force: true }).catch(() => undefined);
        });
        audioReference = { path: extractedAudioPath, mime: "audio/mpeg" };
      } else {
        audioReference = { path: mat.path, mime: mimeById.get(input.audioReferenceId) ?? "audio/mpeg" };
      }
    }
    let videoReference: { path: string; mime: string } | null = null;
    if (input.videoReferenceId) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "video", input.videoReferenceId);
      materializedCleanups.push(mat.cleanup);
      videoReference = { path: mat.path, mime: mimeById.get(input.videoReferenceId) ?? "video/mp4" };
    }
    let maskReference: { path: string; mime: string } | null = null;
    if (input.parameters.inpaintMaskAssetId) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "image", input.parameters.inpaintMaskAssetId);
      materializedCleanups.push(mat.cleanup);
      maskReference = { path: mat.path, mime: mimeById.get(input.parameters.inpaintMaskAssetId) ?? "image/png" };
    }
    const extraVideoReferences: Array<{ path: string; mime: string }> = [];
    for (const vId of input.parameters.videoReferenceIds ?? []) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "video", vId);
      materializedCleanups.push(mat.cleanup);
      extraVideoReferences.push({ path: mat.path, mime: mimeById.get(vId) ?? "video/mp4" });
    }
    const extraAudioReferences: Array<{ path: string; mime: string }> = [];
    for (const aId of input.parameters.audioReferenceIds ?? []) {
      const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "audio", aId);
      materializedCleanups.push(mat.cleanup);
      extraAudioReferences.push({ path: mat.path, mime: mimeById.get(aId) ?? "audio/mpeg" });
    }
    const primaryRefPath = resolvedRefs[0]?.path;
    const live = isActiveAiProvider(input.providerMode);
    const provenanceCheckIds = [
      ...input.referenceIds,
      ...(input.endReferenceId ? [input.endReferenceId] : []),
      ...(input.audioReferenceId ? [input.audioReferenceId] : []),
      ...(input.videoReferenceId ? [input.videoReferenceId] : []),
      ...(input.parameters.videoReferenceIds ?? []),
      ...(input.parameters.audioReferenceIds ?? []),
    ];
    if (!claim.providerRequestId) {
      await assertRestrictedMediaInputs(db, claim.ownerUserId, claim.universeId, input.modelCode, provenanceCheckIds, live, input.kind === "video" && Boolean(audioReference || videoReference || extraAudioReferences.length || extraVideoReferences.length));
      await assertPermittedVoiceIds(db, claim.universeId, [input.parameters.voiceProfileCode,
        ...(input.parameters.dialogueInputs?.map((line) => line.voiceId) ?? [])], live);
      await moderateContent({ live, stage: "input", texts: [input.prompt, input.negativePrompt, input.parameters.text,
        input.parameters.voiceDescription, input.parameters.sampleText, input.parameters.lyricsText,
        ...(input.parameters.dialogueInputs?.map((line) => line.text) ?? [])],
        media: [...resolvedRefs, endReference, videoReference, maskReference, ...extraVideoReferences] });
      await db.update(generationJobs).set({ moderationPolicyVersion: CONTENT_POLICY_VERSION })
        .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
    }

    const applyZeroDriftPostComposite = async (
      stagedPath: string,
      currentData: { bytes: number; sha256: string },
      currentMeta: OutputMetadata,
    ): Promise<{ bytes: number; sha256: string; metadata: OutputMetadata }> => {
      if (input.kind !== "image") return { ...currentData, metadata: currentMeta };
      if (input.parameters.facePatchBox && input.parameters.zeroDriftComposite) {
        const origMat = await materializeAsset(
          claim.ownerUserId,
          claim.universeId,
          "image",
          input.parameters.facePatchBox.sourceAssetId,
        );
        try {
          const composited = await compositeFacePatchZeroDrift(
            origMat.path,
            stagedPath,
            {
              x: input.parameters.facePatchBox.x,
              y: input.parameters.facePatchBox.y,
              size: input.parameters.facePatchBox.size,
              featherPx: input.parameters.facePatchBox.featherPx,
            },
          );
          if (composited.bytes <= input.limit) {
            await writeFile(stagedPath, composited.buffer, { mode: 0o640 });
            return {
              bytes: composited.bytes,
              sha256: composited.sha256,
              metadata: {
                assetType: "image",
                mime: composited.mime,
                width: composited.width,
                height: composited.height,
                durationMs: null,
              },
            };
          }
        } finally {
          await origMat.cleanup();
        }
      } else if (input.parameters.inpaintMaskAssetId && maskReference && primaryRefPath) {
        const composited = await compositeMaskInpaintZeroDrift(
          primaryRefPath,
          stagedPath,
          maskReference.path,
        );
        if (composited.bytes <= input.limit) {
          await writeFile(stagedPath, composited.buffer, { mode: 0o640 });
          return {
            bytes: composited.bytes,
            sha256: composited.sha256,
            metadata: {
              assetType: "image",
              mime: composited.mime,
              width: composited.width,
              height: composited.height,
              durationMs: null,
            },
          };
        }
      }
      return { ...currentData, metadata: currentMeta };
    };

    const mediaOperation = input.capabilities.operation ?? resolveElevenLabsOperation(input.modelCode, input.capabilities);
    const mediaFeature = input.parameters.feature ?? input.kind;
    const providerModelId = input.capabilities.providerModelId ?? null;
    const sharedMediaMeta = {
      attemptNumber: claim.attempts,
      referenceCount: resolvedRefs.length + (endReference ? 1 : 0) + (audioReference ? 1 : 0) + (videoReference ? 1 : 0),
      ...(input.parameters.resolution ?? input.capabilities.resolution
        ? { resolution: input.parameters.resolution ?? input.capabilities.resolution }
        : {}),
      ...(input.parameters.aspectRatio ? { aspectRatio: input.parameters.aspectRatio } : {}),
      ...(input.durationSeconds ?? input.parameters.durationSeconds
        ? { durationSeconds: input.durationSeconds ?? input.parameters.durationSeconds }
        : {}),
      processSource: "worker" as const,
    };

    if (isActiveAiProvider(input.providerMode)) {
      const providerStartedAt = new Date();
      let liveOutcome: LiveProviderMediaResult | null = null;
      let downloadLatencyMs: number | null = null;
      try {
        const outcome = await executeLiveProviderMedia(
          db,
          input.providerMode,
          claim,
          input,
          resolvedRefs,
          endReference,
          audioReference,
          videoReference,
          temporary,
          { maskReference, extraVideoReferences, extraAudioReferences },
        );
        liveOutcome = outcome;
        if (outcome.additionalStems?.length) {
          extraStemTemps = outcome.additionalStems;
        }
        let rawFileData: { bytes: number; sha256: string };
        if (outcome.kind === "url") {
          const dlStart = Date.now();
          rawFileData = await downloadProviderMediaFile(
            input.providerMode,
            outcome.url,
            temporary,
            input.limit,
            outcome.authBearerToken,
          );
          downloadLatencyMs = Date.now() - dlStart;
        } else {
          rawFileData = { bytes: outcome.bytes, sha256: outcome.sha256 };
        }
        const rawMetadata = await probeOutput(temporary, input.kind);
        await recordAiProviderLog(db, {
          provider: input.providerMode,
          providerMode: "live",
          category: "media",
          operation: mediaOperation,
          feature: mediaFeature,
          modelCode: input.modelCode,
          providerModelId: outcome.telemetry?.providerModelId ?? providerModelId,
          endpoint: input.endpoint,
          status: "SUCCESS",
          httpStatus: outcome.telemetry?.httpStatus ?? 200,
          startedAt: providerStartedAt,
          providerKeyId: outcome.providerKeyId ?? outcome.telemetry?.keyId ?? null,
          keyLabelSnapshot: outcome.telemetry?.keyLabel ?? null,
          keyPrefixSnapshot: outcome.telemetry?.keyPrefix ?? null,
          failoverAttempts: outcome.telemetry?.failoverAttempts ?? 0,
          jobId: claim.id,
          ownerUserId: claim.ownerUserId,
          providerRequestId: outcome.providerRequestId ?? outcome.telemetry?.providerRequestId ?? null,
          estimatedCostMicroUsd: claim.estimatedPriceMicroUsd ?? input.estimatedCostMicroUsd,
          actualCostMicroUsd: claim.providerBudget ?? claim.estimatedPriceMicroUsd ?? input.estimatedCostMicroUsd,
          metadata: {
            ...sharedMediaMeta,
            asyncMode: outcome.asyncMode,
            ...(outcome.submitLatencyMs !== null ? { submitLatencyMs: outcome.submitLatencyMs } : {}),
            ...(outcome.pollDurationMs !== null ? { pollDurationMs: outcome.pollDurationMs } : {}),
            ...(outcome.pollCount !== null ? { pollCount: outcome.pollCount } : {}),
            ...(downloadLatencyMs !== null ? { downloadLatencyMs } : {}),
            outputBytes: rawFileData.bytes,
            outputMime: rawMetadata.mime,
            outputKind: outcome.kind,
            ...(outcome.telemetry?.region ? { region: outcome.telemetry.region } : {}),
            ...(outcome.telemetry?.authSource ? { authSource: outcome.telemetry.authSource } : {}),
            ...(outcome.telemetry?.failoverErrors?.length
              ? { failoverErrors: outcome.telemetry.failoverErrors }
              : {}),
          },
        });
        const finalized = await applyZeroDriftPostComposite(temporary, rawFileData, rawMetadata);
        await moderateContent({ live: true, stage: "output", media: [{ path: temporary, mime: finalized.metadata.mime }] });
        await saveOutput(db, claim, input, output, temporary, finalized.bytes, finalized.sha256, finalized.metadata, extraStemTemps);
      } catch (providerErr) {
        const classified = classifyProviderLogError(providerErr);
        await recordAiProviderLog(db, {
          provider: input.providerMode,
          providerMode: "live",
          category: "media",
          operation: mediaOperation,
          feature: mediaFeature,
          modelCode: input.modelCode,
          providerModelId,
          endpoint: input.endpoint,
          status: classified.status,
          httpStatus: classified.httpStatus,
          startedAt: providerStartedAt,
          providerKeyId: liveOutcome?.providerKeyId ?? classified.telemetry?.keyId ?? claim.providerKeyId ?? null,
          keyLabelSnapshot: liveOutcome?.telemetry?.keyLabel ?? classified.telemetry?.keyLabel ?? null,
          keyPrefixSnapshot: liveOutcome?.telemetry?.keyPrefix ?? classified.telemetry?.keyPrefix ?? null,
          failoverAttempts: liveOutcome?.telemetry?.failoverAttempts ?? classified.telemetry?.failoverAttempts ?? 0,
          jobId: claim.id,
          ownerUserId: claim.ownerUserId,
          providerRequestId: liveOutcome?.providerRequestId ?? claim.providerRequestId ?? null,
          estimatedCostMicroUsd: claim.estimatedPriceMicroUsd ?? input.estimatedCostMicroUsd,
          errorCode: classified.errorCode,
          errorCategory: classified.errorCategory,
          errorMessage: classified.errorMessage,
          metadata: {
            ...sharedMediaMeta,
            ...(liveOutcome ? { asyncMode: liveOutcome.asyncMode } : {}),
            ...(liveOutcome?.submitLatencyMs != null ? { submitLatencyMs: liveOutcome.submitLatencyMs } : {}),
            ...(liveOutcome?.pollDurationMs != null ? { pollDurationMs: liveOutcome.pollDurationMs } : {}),
            ...(liveOutcome?.pollCount != null ? { pollCount: liveOutcome.pollCount } : {}),
            ...(downloadLatencyMs !== null ? { downloadLatencyMs } : {}),
            ...(classified.telemetry?.region ? { region: classified.telemetry.region } : {}),
            ...(classified.telemetry?.authSource ? { authSource: classified.telemetry.authSource } : {}),
            ...(classified.telemetry?.failoverErrors?.length
              ? { failoverErrors: classified.telemetry.failoverErrors }
              : {}),
          },
        });
        throw providerErr;
      }
    } else {
      const mockStartedAt = new Date();
      const mockRegistry = getModelRegistryEntry(input.modelCode);
      const mockProvider = mockRegistry?.provider ?? "mock";
      try {
        if (mockRegistry) {
          const providerEnabled = await getFreshProviderEnabled(db, mockRegistry.provider);
          if (!providerEnabled) {
            throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
          }
        }
        let metadata: OutputMetadata;
        if (input.kind === "image") {
          const bytes = await renderMockImage(input.prompt, primaryRefPath, input.parameters.sheetLayout);
          await writeFile(temporary, bytes, { flag: "wx", mode: 0o640 });
          metadata = await probeOutput(temporary, "image");
        } else if (input.kind === "video") {
          if (input.capabilities.requiresVideoInput && input.capabilities.requiresAudioInput) {
            if (!videoReference || !audioReference) {
              throw new Error("Both source video and source audio references are required for mock lip sync.");
            }
            await renderMockLipSyncVideo(videoReference.path, audioReference.path, temporary);
          } else {
            if (!primaryRefPath && input.capabilities.minReferences && input.capabilities.minReferences > 0) {
              throw new Error("Approved reference image is required for mock video generation.");
            }
            const model = generationModels[input.modelCode];
            if (!model || model.kind !== "video") throw new Error("Generation model does not support video output.");
            const videoDuration = resolveEffectiveDurationSeconds(
              input.capabilities,
              input.durationSeconds ?? input.parameters.durationSeconds,
            );
            let refForMock = primaryRefPath;
            let syntheticRefPath: string | null = null;
            if (!refForMock) {
              syntheticRefPath = `${temporary}.ref.png`;
              await writeFile(syntheticRefPath, await renderMockImage(input.prompt));
              refForMock = syntheticRefPath;
            }
            try {
              await renderMockVideo(
                refForMock,
                videoDuration,
                temporary,
                input.parameters.generateAudio === true,
                input.capabilities.supportsDrivingAudio ? audioReference?.path : undefined,
              );
            } finally {
              if (syntheticRefPath) await rm(syntheticRefPath, { force: true }).catch(() => undefined);
            }
          }
          metadata = await probeOutput(temporary, "video");
        } else {
          const op = resolveElevenLabsOperation(input.modelCode, input.capabilities);
          const mockDur = input.durationSeconds ?? input.parameters.durationSeconds ?? (op === "music" ? 8 : 3);
          await renderMockAdvancedAudio(op, mockDur, temporary);
          metadata = await probeOutput(temporary, "audio");
          if (op === "voice_design") {
            const mockVoiceId = `mockvoice${claim.id.replace(/-/g, "").slice(0, 16)}`;
            await db
              .update(generationJobs)
              .set({ result: { generatedVoiceId: mockVoiceId, previewCount: 1 }, updatedAt: new Date() })
              .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
          }
        }
        const file = await stat(/* turbopackIgnore: true */ temporary);
        if (!file.size || file.size > input.limit) throw new Error("Generated media exceeds the storage reservation.");
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(/* turbopackIgnore: true */ temporary)) hash.update(chunk);
        await recordAiProviderLog(db, {
          provider: mockProvider,
          providerMode: "mock",
          category: "media",
          operation: mediaOperation,
          feature: mediaFeature,
          modelCode: input.modelCode,
          providerModelId,
          endpoint: input.endpoint,
          status: "SUCCESS",
          httpStatus: 200,
          startedAt: mockStartedAt,
          jobId: claim.id,
          ownerUserId: claim.ownerUserId,
          estimatedCostMicroUsd: 0,
          actualCostMicroUsd: 0,
          metadata: {
            ...sharedMediaMeta,
            authSource: "mock",
            asyncMode: false,
            outputBytes: file.size,
            outputMime: metadata.mime,
            outputKind: "direct_file",
          },
        });
        const finalizedMock = await applyZeroDriftPostComposite(
          temporary,
          { bytes: file.size, sha256: hash.digest("hex") },
          metadata,
        );
        await saveOutput(db, claim, input, output, temporary, finalizedMock.bytes, finalizedMock.sha256, finalizedMock.metadata);
      } catch (mockErr) {
        const classified = classifyProviderLogError(mockErr);
        await recordAiProviderLog(db, {
          provider: mockProvider,
          providerMode: "mock",
          category: "media",
          operation: mediaOperation,
          feature: mediaFeature,
          modelCode: input.modelCode,
          providerModelId,
          endpoint: input.endpoint,
          status: classified.status,
          httpStatus: classified.httpStatus,
          startedAt: mockStartedAt,
          jobId: claim.id,
          ownerUserId: claim.ownerUserId,
          estimatedCostMicroUsd: 0,
          errorCode: classified.errorCode,
          errorCategory: classified.errorCategory,
          errorMessage: classified.errorMessage,
          metadata: {
            ...sharedMediaMeta,
            authSource: "mock",
          },
        });
        throw mockErr;
      }
    }
  } catch (error) {
    console.error("[generation] Job processing error.", { jobId: id, ...safeWorkerError(error) });
    await db.transaction(async (tx) => {
      const current = await lockJob(tx, claim.ownerUserId, id);
      if (current?.attemptToken !== claim.attemptToken) return;
      const now = new Date();
      const [quoteMeta] = await tx
        .select({ providerMode: generationQuotes.providerMode })
        .from(generationQuotes)
        .where(eq(generationQuotes.id, current.quoteId))
        .limit(1);
      const isNonMockProvider = Boolean(quoteMeta && quoteMeta.providerMode !== "mock");
      const errorCodeProp = (error as { code?: unknown } | null)?.code;
      const isProviderDisabledError =
        errorCodeProp === "PROVIDER_DISABLED" || errorCodeProp === "MODEL_DISABLED";
      // Provider explicitly confirmed request rejection (4xx BAD_REQUEST) or terminal async task failure
      // (VERTEX_VEO_FAILED / ALIBABA_TASK_FAILED / ELEVENLABS_*_FAILED / NEXABOT_JOB_FAILED).
      const isDefinitiveProviderRejection =
        error instanceof ProviderApiError
        && error.category === "BAD_REQUEST"
        && error.status >= 400
        && error.status < 500
        && !error.shouldFailover
        && current.providerState !== "SUCCEEDED";
      // Pre-submit local validation/policy 4xx ApiError or disabled provider before providerRequestId exists
      // (covers errors thrown inside adapter.submitOrExecute before HTTP dispatch even after providerState="SUBMITTING").
      const isDefinitivePreSubmitClientError =
        !current.providerRequestId
        && current.providerState !== "SUCCEEDED"
        && ((error instanceof ApiError && error.status >= 400 && error.status < 500) || isProviderDisabledError);
      if (error instanceof ModerationError && (error.stage === "output" || error.status === 422)) {
        await cleanupOutput(tx, claim.ownerUserId, claim.universeId, id, claim.attemptToken).catch(() => undefined);
        if (current.providerState === "SUCCEEDED") await settleProviderSpendForJob(tx, id, "COMMITTED", { actualMicroUsd: current.providerBudget ?? undefined, now });
        await releaseGeneration(tx, claim.ownerUserId, id, "FAILED", now, error.code);
      } else if (isDefinitiveProviderRejection || isDefinitivePreSubmitClientError) {
        await cleanupOutput(tx, claim.ownerUserId, claim.universeId, id, claim.attemptToken).catch(() => undefined);
        const failCode = error instanceof ProviderApiError
          ? error.code
          : error instanceof ApiError
            ? error.code
            : typeof errorCodeProp === "string"
              ? errorCodeProp
              : "GENERATION_FAILED";
        await releaseGeneration(tx, claim.ownerUserId, id, "FAILED", now, failCode);
      } else if (isNonMockProvider && current.providerState === "SUCCEEDED") {
        await tx.update(generationJobs).set({
          status: "RECONCILIATION", providerState: "SUCCEEDED", errorCode: "PROVIDER_RESULT_REQUIRES_RECONCILIATION",
          leaseUntil: null, attemptToken: null, updatedAt: now,
        }).where(eq(generationJobs.id, id));
      } else if (current.providerState === "SUBMITTING" && !current.providerRequestId) {
        await tx.update(generationJobs).set({
          status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROVIDER_SUBMISSION_UNKNOWN",
          leaseUntil: null, attemptToken: null, updatedAt: now,
        }).where(eq(generationJobs.id, id));
      } else if (
        isNonMockProvider
        && (current.providerRequestId || current.providerState === "SUBMITTING")
        && (current.cancelRequestedAt || current.attempts >= maxAttempts)
      ) {
        await tx.update(generationJobs).set({
          status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROVIDER_RESULT_REQUIRES_RECONCILIATION",
          leaseUntil: null, attemptToken: null, updatedAt: now,
        }).where(eq(generationJobs.id, id));
      } else if (current.cancelRequestedAt || current.attempts >= maxAttempts) {
        await cleanupOutput(tx, claim.ownerUserId, claim.universeId, id, claim.attemptToken).catch(() => {
          console.error("[generation] Private output needs storage reconciliation.", { jobId: id });
        });
        const failureCode = error instanceof ModerationError
          ? error.code
          : "GENERATION_FAILED";
        await releaseGeneration(
          tx,
          claim.ownerUserId,
          id,
          current.cancelRequestedAt ? "CANCELLED" : "FAILED",
          now,
          current.cancelRequestedAt ? null : failureCode,
        );
      } else {
        await tx.update(generationJobs).set({ leaseUntil: now, updatedAt: now }).where(eq(generationJobs.id, id));
        await tx.update(generationOutbox).set({
          publishedAt: null, notBefore: new Date(now.getTime() + 1000 * 2 ** current.attempts),
        }).where(eq(generationOutbox.jobId, id));
      }
    });
  } finally {
    await Promise.allSettled(materializedCleanups.map((fn) => fn()));
    for (const stem of extraStemTemps) {
      await rm(stem.tempPath, { force: true }).catch(() => undefined);
    }
    if (temporary) await rm(temporary, { force: true }).catch(() => {
      console.error("[generation] Temporary media needs storage reconciliation.", { jobId: id });
    });
    if (maskAssetIdToClean) {
      await cleanupInternalInpaintMask(db, claim.ownerUserId, claim.universeId, maskAssetIdToClean, claim.id).catch(
        () => undefined,
      );
    }
    await invalidateCacheTags([CacheTag.universeAnalytics(claim.universeId)]).catch(() => undefined);
  }
}

async function cleanupInternalInpaintMask(
  db: Database,
  ownerUserId: string,
  universeId: string,
  maskAssetId: string,
  jobId: string,
) {
  const [jobRow] = await db
    .select({ status: generationJobs.status })
    .from(generationJobs)
    .where(eq(generationJobs.id, jobId))
    .limit(1);
  if (!jobRow || !["COMPLETED", "FAILED", "CANCELLED"].includes(jobRow.status)) return;

  const [otherActive] = await db
    .select({ id: generationJobs.id })
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(
      and(
        ne(generationJobs.id, jobId),
        inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING"]),
        sql`${generationQuotes.parameters}->>'inpaintMaskAssetId' = ${maskAssetId}`,
      ),
    )
    .limit(1);
  if (otherActive) return;

  const deleted = await db
    .delete(storedImages)
    .where(
      and(
        eq(storedImages.id, maskAssetId),
        eq(storedImages.ownerUserId, ownerUserId),
        eq(storedImages.universeId, universeId),
        sql`${storedImages.tags} @> '["inpaint-mask"]'::jsonb`,
      ),
    )
    .returning({ id: storedImages.id });
  if (deleted.length > 0) {
    await deleteAssetObject(ownerUserId, universeId, "image", maskAssetId).catch(() => undefined);
  }
}

async function saveOutput(
  db: Database,
  claim: NonNullable<Awaited<ReturnType<typeof claimJob>>>,
  input: GenerationInput,
  paths: Awaited<ReturnType<typeof assetFiles>>,
  stagedFile: string,
  bytes: number,
  hash: string,
  metadata: OutputMetadata,
  extraStems: ExtractedStemFile[] = [],
) {
  if (metadata.assetType !== input.kind || bytes > input.limit) {
    throw new Error("Generated output does not match its reservation.");
  }
  await db.update(generationJobs).set({ status: "SAVING", updatedAt: new Date() })
    .where(and(eq(generationJobs.id, claim.id), eq(generationJobs.attemptToken, claim.attemptToken)));
  const committedInfo = await db.transaction(async (tx) => {
    const current = await lockJob(tx, claim.ownerUserId, claim.id);
    if (current?.attemptToken !== claim.attemptToken) return null;
    const [project] = await tx.select({ id: universes.id, projectLanguage: universes.projectLanguage })
      .from(universes).where(and(eq(universes.id, claim.universeId), isNull(universes.deletedAt))).for("update");
    const now = new Date();
    if (!project) {
      if (input.providerMode !== "mock" && current.providerState !== "NOT_SUBMITTED") {
        await cleanupOutput(tx, claim.ownerUserId, claim.universeId, claim.id, claim.attemptToken).catch(() => undefined);
        await tx.update(generationJobs).set({
          status: "RECONCILIATION", providerState: "UNKNOWN", errorCode: "PROJECT_DELETED_AFTER_SUBMIT",
          attemptToken: null, leaseUntil: null, updatedAt: now,
        }).where(eq(generationJobs.id, claim.id));
        return null;
      }
      await cleanupOutput(tx, claim.ownerUserId, claim.universeId, claim.id, claim.attemptToken);
      await releaseGeneration(tx, claim.ownerUserId, claim.id, "CANCELLED", now, null);
      return null;
    }
    if (current.cancelRequestedAt && input.providerMode === "mock") {
      await cleanupOutput(tx, claim.ownerUserId, claim.universeId, claim.id, claim.attemptToken);
      await releaseGeneration(tx, claim.ownerUserId, claim.id, "CANCELLED", now, null);
      return null;
    }
    await commitStagedAsset(
      claim.ownerUserId, claim.universeId, input.kind, input.imageId,
      stagedFile, bytes, hash, metadata.mime,
    );
    const isIndoProject = project.projectLanguage.toLowerCase().startsWith("id");
    const defaultFolder = input.parameters.folder?.trim()
      || (input.parameters.feature === "character" ? (isIndoProject ? "Karakter AI" : "AI Characters")
        : input.parameters.feature === "place" ? (isIndoProject ? "Tempat AI" : "AI Locations")
          : input.parameters.feature === "world" ? (isIndoProject ? "Dunia AI" : "AI World")
            : input.parameters.feature === "shot" || input.parameters.feature === "scene" ? (isIndoProject ? "Scene AI" : "AI Scenes")
              : "AI Studio");
    const derivedTitle = input.parameters.title?.trim()
      || input.prompt.replace(/\s+/g, " ").trim().slice(0, 72)
      || `AI ${input.kind}`;
    const provenanceIds = [...input.referenceIds,
      ...[input.endReferenceId, input.audioReferenceId, input.videoReferenceId].filter((id): id is string => Boolean(id)),
      ...(input.parameters.videoReferenceIds ?? []), ...(input.parameters.audioReferenceIds ?? [])];
    const synthetic = current.moderationPolicyVersion === CONTENT_POLICY_VERSION && await mediaHasSyntheticProvenance(tx, claim.ownerUserId, claim.universeId, provenanceIds, input.providerMode !== "mock");
    const syntheticPolicyVersion = synthetic
      ? (input.providerMode === "mock" ? MOCK_SYNTHETIC_POLICY : LIVE_SYNTHETIC_POLICY)
      : null;
    await tx.update(storedImages).set({
      syntheticPolicyVersion,
      originalName: `kisalora-${input.providerMode}-${claim.id}.${extension(input.kind)}`,
      title: derivedTitle.slice(0, 120),
      folder: defaultFolder.slice(0, 80),
      originPrompt: input.prompt.slice(0, 4000),
      originProvider: input.providerMode === "mock" ? "mock" : input.endpoint,
      assetType: input.kind,
      audioCategory: input.kind === "audio" ? (input.parameters.audioCategory ?? input.capabilities.audioCategory ?? "voice") : null,
      renderSource: input.providerMode,
      mime: metadata.mime,
      bytes,
      sha256: hash,
      width: metadata.width,
      height: metadata.height,
      durationMs: metadata.durationMs,
      readyAt: now,
    }).where(and(eq(storedImages.id, input.imageId), isNull(storedImages.readyAt)));

    const depEdges: Array<{
      universeId: string;
      sourceAssetId: string;
      targetAssetId: string;
      relation: "reference_to_output" | "video_to_lipsync" | "audio_to_lipsync";
    }> = [];
    for (const refId of input.referenceIds) {
      if (refId !== input.imageId) {
        depEdges.push({
          universeId: claim.universeId,
          sourceAssetId: refId,
          targetAssetId: input.imageId,
          relation: "reference_to_output",
        });
      }
    }
    if (input.endReferenceId && input.endReferenceId !== input.imageId) {
      depEdges.push({
        universeId: claim.universeId,
        sourceAssetId: input.endReferenceId,
        targetAssetId: input.imageId,
        relation: "reference_to_output",
      });
    }
    if (input.videoReferenceId && input.videoReferenceId !== input.imageId) {
      depEdges.push({
        universeId: claim.universeId,
        sourceAssetId: input.videoReferenceId,
        targetAssetId: input.imageId,
        relation: "video_to_lipsync",
      });
    }
    if (input.audioReferenceId && input.audioReferenceId !== input.imageId) {
      depEdges.push({
        universeId: claim.universeId,
        sourceAssetId: input.audioReferenceId,
        targetAssetId: input.imageId,
        relation: (input.capabilities.avatarMode || input.capabilities.requiresVideoInput) ? "audio_to_lipsync" : "reference_to_output",
      });
    }
    if (depEdges.length > 0) {
      await tx.insert(assetDependencies).values(depEdges).onConflictDoNothing();
    }

    if (input.kind === "audio" && input.parameters.dialogueId && input.parameters.dialogueRevision !== undefined) {
      const [line] = await tx.select({ id: dialogueLines.id, storyId: dialogueLines.storyId })
        .from(dialogueLines).innerJoin(stories, eq(stories.id, dialogueLines.storyId))
        .where(and(eq(dialogueLines.id, input.parameters.dialogueId), eq(stories.universeId, claim.universeId),
          isNull(stories.deletedAt)));
      if (line) {
        await tx.select({ id: stories.id }).from(stories).where(eq(stories.id, line.storyId)).for("update");
        const [pinned] = input.parameters.voiceProfileVersionId
          ? await tx.select({
              id: voiceProfileVersions.id, code: voiceProfiles.code, version: voiceProfileVersions.version,
            }).from(voiceProfileVersions).innerJoin(voiceProfiles, eq(voiceProfiles.id, voiceProfileVersions.profileId))
              .where(and(eq(voiceProfileVersions.id, input.parameters.voiceProfileVersionId),
                eq(voiceProfiles.universeId, claim.universeId)))
          : [];
        const [updated] = await tx.update(dialogueLines)
          .set({
            audioId: input.imageId,
            ...(pinned ? { voiceProfileCode: pinned.code, voiceProfileVersion: pinned.version, voiceProfileVersionId: pinned.id } : {}),
            revision: sql`${dialogueLines.revision} + 1`,
            updatedAt: now,
          })
          .where(and(eq(dialogueLines.id, line.id), eq(dialogueLines.revision, input.parameters.dialogueRevision),
            eq(dialogueLines.text, input.parameters.dialogueSourceText ?? input.parameters.text ?? "")))
          .returning({ id: dialogueLines.id });
        if (updated) {
          await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
            .where(eq(stories.id, line.storyId));
        }
      }
    }

    if (input.kind === "video" && input.parameters.previewMode === "draft_motion" && input.shotId) {
      const [shotRow] = await tx
        .select({ id: shots.id, storyId: scenes.storyId, production: shots.production })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(
          and(
            eq(shots.id, input.shotId),
            eq(stories.universeId, claim.universeId),
            isNull(shots.deletedAt),
            isNull(scenes.deletedAt),
            isNull(stories.deletedAt),
          ),
        )
        .limit(1);
      if (shotRow) {
        await tx
          .update(shots)
          .set({ production: { ...(shotRow.production ?? {}), previewVideoId: input.imageId, previewSource: "draft_video" } })
          .where(eq(shots.id, shotRow.id));
        await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
          .where(eq(stories.id, shotRow.storyId));
      }
    }

    if ((input.kind === "video" || input.kind === "image") && input.shotId && (input.parameters.multiTakeBatchId || input.parameters.autoChunkPlan)) {
      const [shotRow] = await tx
        .select({ id: shots.id, storyId: scenes.storyId, production: shots.production })
        .from(shots)
        .innerJoin(scenes, eq(scenes.id, shots.sceneId))
        .innerJoin(stories, eq(stories.id, scenes.storyId))
        .where(and(eq(shots.id, input.shotId), eq(stories.universeId, claim.universeId), isNull(shots.deletedAt)))
        .limit(1);
      if (shotRow) {
        const existingTakes = shotRow.production?.takeIds ?? [];
        const nextTakes = existingTakes.includes(input.imageId)
          ? existingTakes
          : [...existingTakes, input.imageId].slice(0, 16);
        await tx
          .update(shots)
          .set({ production: { ...(shotRow.production ?? {}), takeIds: nextTakes } })
          .where(eq(shots.id, shotRow.id));
        await tx.update(stories).set({ revision: sql`${stories.revision} + 1`, updatedAt: now })
          .where(eq(stories.id, shotRow.storyId));
      }
    }

    if (!await settleCredits(tx, claim.ownerUserId, claim.id, "COMMIT", now)) {
      throw new Error("Credit reservation already settled.");
    }
    await settleProviderSpendForJob(tx, claim.id, "COMMITTED", {
      actualMicroUsd: current.actualPriceMicroUsd ?? current.providerBudget ?? undefined,
      now,
    });
    await tx.update(generationJobs).set({
      status: "COMPLETED",
      providerState: "SUCCEEDED",
      actualPriceMicroUsd: current.actualPriceMicroUsd ?? current.providerBudget ?? current.estimatedPriceMicroUsd,
      attemptToken: null,
      leaseUntil: null,
      updatedAt: now,
    }).where(eq(generationJobs.id, claim.id));
    return { derivedTitle, defaultFolder, now, existingResult: current.result ?? null, syntheticPolicyVersion };
  });

  if (!committedInfo) return;

  // Post-commit derived assets run OUTSIDE the primary FOR UPDATE user lock
  // so heavy Sharp/FFmpeg/S3 work never stalls or rolls back the committed primary output.
  if (input.kind === "image" && input.parameters.sheetLayout) {
    const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "image", input.imageId).catch(() => null);
    if (mat) {
      try {
        await db.transaction(async (tx) => {
          await sliceAndLinkSheetOutputs(tx, {
            ownerUserId: claim.ownerUserId,
            universeId: claim.universeId,
            sheetAssetId: input.imageId,
            sheetFilePath: mat.path,
            sheetTitle: committedInfo.derivedTitle,
            folder: committedInfo.defaultFolder,
            characterVersionId: input.parameters.characterVersionId,
            variantShotId: input.shotId && !input.parameters.sheetLayout?.shotIds?.length ? input.shotId : undefined,
            syntheticPolicyVersion: committedInfo.syntheticPolicyVersion,
            sheetLayout: input.parameters.sheetLayout!,
            now: committedInfo.now,
          });
        });
      } catch (err) {
        console.error("[generation] Sheet panel slicing skipped.", { jobId: claim.id, ...safeWorkerError(err) });
      } finally {
        await mat.cleanup();
      }
    }
  }

  let extractedTailFrameId: string | null = null;
  if (input.kind === "video") {
    const mat = await materializeAsset(claim.ownerUserId, claim.universeId, "video", input.imageId).catch(() => null);
    if (mat) {
      try {
        extractedTailFrameId = await db.transaction(async (tx) =>
          extractAndPersistVideoTailFrame(tx, {
            ownerUserId: claim.ownerUserId,
            universeId: claim.universeId,
            videoAssetId: input.imageId,
            videoPath: mat.path,
            videoTitle: committedInfo.derivedTitle,
            folder: committedInfo.defaultFolder,
            syntheticPolicyVersion: committedInfo.syntheticPolicyVersion,
            now: committedInfo.now,
          }),
        );
        if (extractedTailFrameId && input.parameters.autoChunkPlan) {
          await db.update(storedImages).set({ approvedAt: committedInfo.now }).where(eq(storedImages.id, extractedTailFrameId));
        }
      } catch {
        extractedTailFrameId = null;
      } finally {
        await mat.cleanup();
      }
    }
  }

  // Persist additional separated ElevenLabs audio stems as child storedImages rows.
  if (input.kind === "audio" && extraStems.length > 0) {
    const savedStems: Array<{ assetId: string; label: string; bytes: number; durationMs: number | null }> = [];
    for (const stem of extraStems) {
      let stemAssetId: string | null = null;
      try {
        const stemMeta = await probeOutput(stem.tempPath, "audio");
        const stemStat = await stat(/* turbopackIgnore: true */ stem.tempPath);
        if (!stemStat.size) continue;
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(/* turbopackIgnore: true */ stem.tempPath)) hash.update(chunk);
        const stemSha = hash.digest("hex");

        const committed = await db.transaction(async (tx) => {
          const { limits } = await readEffectivePlan(tx, claim.ownerUserId, committedInfo.now);
          const [{ usedBytes }] = await tx
            .select({ usedBytes: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number) })
            .from(storedImages)
            .innerJoin(universes, eq(universes.id, storedImages.universeId))
            .where(and(eq(storedImages.ownerUserId, claim.ownerUserId), isNull(universes.deletedAt)));
          if (usedBytes + stemStat.size > limits.storageBytes) {
            return null;
          }
          const [inserted] = await tx
            .insert(storedImages)
            .values({
              ownerUserId: claim.ownerUserId,
              universeId: claim.universeId,
              assetType: "audio",
              audioCategory: "stems",
              renderSource: input.providerMode,
              originalName: `stem-${claim.id}-${stem.label.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase()}.${stem.ext}`,
              title: `${committedInfo.derivedTitle.slice(0, 88)} · ${stem.label}`.slice(0, 120),
              folder: committedInfo.defaultFolder.slice(0, 80),
              tags: ["stem-separation", stem.label.toLowerCase()],
              parentAssetId: input.imageId,
              syntheticPolicyVersion: committedInfo.syntheticPolicyVersion,
              mime: stemMeta.mime,
              bytes: stemStat.size,
              sha256: stemSha,
              durationMs: stemMeta.durationMs,
              readyAt: committedInfo.now,
            })
            .returning({ id: storedImages.id });
          if (!inserted) return null;
          stemAssetId = inserted.id;
          await enforceAccountCapacity(tx, claim.ownerUserId, limits);
          await commitStagedAsset(
            claim.ownerUserId,
            claim.universeId,
            "audio",
            inserted.id,
            stem.tempPath,
            stemStat.size,
            stemSha,
            stemMeta.mime,
          );
          await tx
            .insert(assetDependencies)
            .values({
              universeId: claim.universeId,
              sourceAssetId: input.imageId,
              targetAssetId: inserted.id,
              relation: "reference_to_output",
            })
            .onConflictDoNothing();
          return { assetId: inserted.id, durationMs: stemMeta.durationMs, bytes: stemStat.size };
        });
        if (committed) {
          savedStems.push({
            assetId: committed.assetId,
            label: stem.label,
            bytes: committed.bytes,
            durationMs: committed.durationMs,
          });
        }
      } catch (stemErr) {
        if (stemAssetId) {
          await deleteAssetObject(claim.ownerUserId, claim.universeId, "audio", stemAssetId).catch(() => undefined);
        }
        console.error("[generation] Extra audio stem skipped.", {
          jobId: claim.id,
          label: stem.label,
          ...safeWorkerError(stemErr),
        });
      }
    }
    if (savedStems.length > 0) {
      const mergedResult = {
        ...(typeof committedInfo.existingResult === "object" && committedInfo.existingResult !== null
          ? (committedInfo.existingResult as Record<string, unknown>)
          : {}),
        stems: [
          { assetId: input.imageId, bytes, durationMs: metadata.durationMs, primary: true },
          ...savedStems,
        ],
      };
      await db
        .update(generationJobs)
        .set({ result: mergedResult, updatedAt: new Date() })
        .where(eq(generationJobs.id, claim.id))
        .catch(() => undefined);
    }
  }

  const chunkPlan = input.parameters.autoChunkPlan;
  if (input.kind === "video" && chunkPlan && chunkPlan.currentIndex + 1 < chunkPlan.segmentsSeconds.length) {
    const nextIdx = chunkPlan.currentIndex + 1;
    const nextDur = chunkPlan.segmentsSeconds[nextIdx]!;
    const [tail] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(and(eq(storedImages.parentAssetId, input.imageId), eq(storedImages.renderSource, "extract")))
      .limit(1);
    if (tail?.id) {
      const { createQuote, submitJob } = await import("./service");
      try {
        const nextQuote = await createQuote(db, claim.ownerUserId, {
          universeId: claim.universeId,
          shotId: chunkPlan.shotId,
          modelCode: input.modelCode,
          kind: "video",
          referenceSelection: "manual",
          referenceVersionIds: [tail.id],
          providerProcessingAccepted: input.providerMode !== "mock" ? true : undefined,
          parameters: {
            feature: "shot",
            storyId: input.parameters.storyId,
            sceneId: input.parameters.sceneId,
            aspectRatio: input.parameters.aspectRatio ?? "16:9",
            durationSeconds: nextDur,
            generateAudio: input.parameters.generateAudio,
            contactShotLead: false,
            ...(input.parameters.videoReferenceIds?.length ? { videoReferenceIds: input.parameters.videoReferenceIds } : {}),
            autoChunkPlan: { ...chunkPlan, currentIndex: nextIdx },
            prompt: input.prompt
              .replace(/\[Beat \d+\/\d+[^\]]*\]/i, `[Beat ${nextIdx + 1}/${chunkPlan.segmentsSeconds.length}, ${nextDur}s]`)
              .slice(0, 2000),
            title: `${(input.parameters.title?.trim() || "Auto-Chunk Shot").replace(/ · Beat \d+\/\d+$/, "")} · Beat ${nextIdx + 1}/${chunkPlan.segmentsSeconds.length}`.slice(0, 120),
            folder: input.parameters.folder ?? "AI Scenes",
          },
        });
        await submitJob(
          db,
          claim.ownerUserId,
          { quoteId: nextQuote.quoteId, acknowledgedWarningIds: nextQuote.warnings.map((w) => w.id) },
          `autochunk-relay:${claim.id}:${nextIdx}`,
        );
      } catch (err) {
        console.error("[generation] Auto-chunk relay skipped.", { jobId: claim.id, nextIdx, ...safeWorkerError(err) });
      }
    }
  }
}

export async function recoverGeneration(db: Database, now = new Date()) {
  const delayed = new Date(now.getTime() - 90_000);
  await db.update(generationOutbox).set({ publishedAt: null, notBefore: now }).where(and(
    lt(generationOutbox.publishedAt, delayed),
    inArray(generationOutbox.jobId, db.select({ id: generationJobs.id }).from(generationJobs).where(or(
      eq(generationJobs.status, "QUEUED"),
      and(
        inArray(generationJobs.status, ["PROCESSING", "SAVING"]),
        lte(generationJobs.leaseUntil, now), gt(generationJobs.attempts, 0),
      ),
    ))),
  ));

  const staleLlmJobs = await db
    .select({ id: generationJobs.id, ownerUserId: generationJobs.ownerUserId })
    .from(generationJobs)
    .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
    .where(and(
      eq(generationQuotes.kind, "llm"),
      isNull(generationQuotes.taskInput),
      eq(generationJobs.status, "PROCESSING"),
      lte(generationJobs.leaseUntil, now),
    ))
    .limit(50);

  for (const stale of staleLlmJobs) {
    await db.transaction(async (tx) => {
      const current = await lockJob(tx, stale.ownerUserId, stale.id);
      if (!current || current.status !== "PROCESSING" || !current.leaseUntil || current.leaseUntil > now) return;
      await releaseGeneration(tx, stale.ownerUserId, stale.id, "FAILED", now, "LLM_GENERATION_TIMEOUT");
    });
  }
}

export async function startGenerationWorker(
  db: Database,
  connectionString: string,
  onFatalError?: (error: unknown) => void,
) {
  const boss = new PgBoss({ connectionString, max: 5, schedule: false });
  boss.on("error", (error) => {
    console.error("[generation] Queue operation failed.", safeWorkerError(error));
    if (isMissingSchemaError(error)) onFatalError?.(error);
  });
  await boss.start();
  try {
    const queueOptions = { retryLimit: 0, expireInSeconds: 1800 };
    await boss.createQueue(generationQueue, queueOptions);
    await boss.updateQueue(generationQueue, queueOptions);
    await boss.work<unknown, void>(generationQueue, async (jobs) => {
      for (const job of jobs) {
        const input = z.object({ jobId: z.uuid() }).parse(job.data);
        await processGeneration(db, input.jobId);
      }
    });
  } catch (error) {
    await boss.stop().catch(() => undefined);
    throw error;
  }
  return boss;
}
