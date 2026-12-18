import { and, count, eq, gte, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { renderJobs, storedImages, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import type { renderInput } from "./contracts";
import type { z } from "zod";

type RenderRequest = z.infer<typeof renderInput>;

function notFound() {
  return new ApiError(404, "NOT_FOUND", "errors.notFound");
}

function dimensions(aspectRatio: RenderRequest["aspectRatio"], height: number) {
  const [widthUnits, heightUnits] = aspectRatio.split(":").map(Number);
  return { width: Math.round(height * widthUnits / heightUnits), height };
}

function estimateBytes(durationMs: number, height: number) {
  const bitsPerSecond = height === 720 ? 3_500_000 : 8_000_000;
  return Math.ceil(durationMs / 1000 * bitsPerSecond / 8 * 1.25);
}

function manifestFor(input: RenderRequest, durationMs: number) {
  return {
    schemaVersion: 1 as const, ...dimensions(input.aspectRatio, input.height), durationMs,
    clips: input.clips, audio: input.audio, subtitles: input.subtitles,
  };
}

function publicRenderJob(job: typeof renderJobs.$inferSelect) {
  return {
    id: job.id, status: job.status, errorCode: job.errorCode,
    outputAssetId: job.outputAssetId, createdAt: job.createdAt, updatedAt: job.updatedAt,
  };
}

export async function createRenderJob(
  db: Database, ownerId: string, input: RenderRequest, idempotencyKey: string, now = new Date(),
) {
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const durationMs = input.clips.reduce((total, clip) => total + clip.trimEndMs - clip.trimStartMs, 0);
    const manifest = manifestFor(input, durationMs);
    const [previous] = await tx.select().from(renderJobs).where(and(
      eq(renderJobs.ownerUserId, ownerId), eq(renderJobs.idempotencyKey, idempotencyKey),
    ));
    if (previous) {
      if (previous.universeId !== input.universeId || JSON.stringify(previous.manifest) !== JSON.stringify(manifest)) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return publicRenderJob(previous);
    }

    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, input.universeId), eq(universes.ownerUserId, ownerId),
      isNull(universes.archivedAt), isNull(universes.deletedAt),
    )).for("update");
    if (!project) throw notFound();

    const { limits, periodStart } = await readEffectivePlan(tx, ownerId, now);
    if (!limits.sequencer || !limits.renders) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    if (input.height > limits.maxRenderHeight) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    if (durationMs > limits.maxRenderSeconds * 1000) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    if (input.audio.some((track) => track.endMs > durationMs)
      || input.subtitles.some((line) => line.endMs > durationMs)) {
      throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
    }

    const periodStartDate = periodStart ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [{ used }] = await tx.select({ used: count() }).from(renderJobs).where(and(
      eq(renderJobs.ownerUserId, ownerId), gte(renderJobs.createdAt, periodStartDate),
      sql`${renderJobs.status} <> 'FAILED'`,
    ));
    if (used >= limits.renders) throw new ApiError(403, "RENDER_LIMIT_REACHED", "errors.planLimit");

    const assetIds = [...new Set([...input.clips.map((clip) => clip.assetId), ...input.audio.map((track) => track.assetId)])];
    const assets = await tx.select({
      id: storedImages.id, type: storedImages.assetType, durationMs: storedImages.durationMs,
    }).from(storedImages).where(and(
      inArray(storedImages.id, assetIds), eq(storedImages.ownerUserId, ownerId),
      eq(storedImages.universeId, input.universeId), isNotNull(storedImages.readyAt),
    ));
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    if (assets.length !== assetIds.length) throw notFound();
    for (const clip of input.clips) {
      const asset = byId.get(clip.assetId);
      if (!asset || (asset.type !== "image" && asset.type !== "video")
        || (asset.durationMs !== null && clip.trimEndMs > asset.durationMs)) {
        throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
      }
    }
    for (const track of input.audio) {
      const asset = byId.get(track.assetId);
      if (!asset || asset.type !== "audio" || (asset.durationMs !== null && track.endMs - track.startMs > asset.durationMs)) {
        throw new ApiError(422, "INVALID_TIMELINE", "errors.validation");
      }
    }

    await enforceAccountCapacity(tx, ownerId, limits);
    const outputBytes = estimateBytes(durationMs, input.height);
    const outputAssetId = await reserveImageBytes(tx, ownerId, input.universeId, outputBytes, limits, undefined, "video", "render");
    const [job] = await tx.insert(renderJobs).values({
      ownerUserId: ownerId, universeId: input.universeId, outputAssetId, idempotencyKey,
      status: "QUEUED", manifest, createdAt: now, updatedAt: now,
    }).returning();
    return publicRenderJob(job);
  });
}

export async function readRenderJob(db: Database, ownerId: string, id: string) {
  const [job] = await db.select({
    id: renderJobs.id, status: renderJobs.status, errorCode: renderJobs.errorCode,
    outputAssetId: renderJobs.outputAssetId, createdAt: renderJobs.createdAt,
    updatedAt: renderJobs.updatedAt, outputReadyAt: storedImages.readyAt,
  }).from(renderJobs).leftJoin(storedImages, eq(storedImages.id, renderJobs.outputAssetId)).where(and(
    eq(renderJobs.id, id), eq(renderJobs.ownerUserId, ownerId),
  ));
  if (!job) throw notFound();
  return job;
}

export async function listRenderJobs(db: Database, ownerId: string) {
  return db.select({
    id: renderJobs.id, universeId: renderJobs.universeId, status: renderJobs.status,
    errorCode: renderJobs.errorCode, outputAssetId: renderJobs.outputAssetId,
    createdAt: renderJobs.createdAt, updatedAt: renderJobs.updatedAt,
  }).from(renderJobs).where(eq(renderJobs.ownerUserId, ownerId))
    .orderBy(sql`${renderJobs.createdAt} DESC`, sql`${renderJobs.id} DESC`).limit(50);
}
