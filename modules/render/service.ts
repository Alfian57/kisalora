import { and, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { renderJobs, storedImages, stories, universes } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { lockVerifiedOwner } from "@/modules/credit/ledger";
import { resolveCurrentMonthlyWindow } from "@/modules/plans/catalog";
import { enforceAccountCapacity, readEffectivePlan } from "@/modules/plans/entitlements";
import type { RenderRequest } from "./contracts";
import { matchesRequest, snapshotManifest, validateRenderAssets } from "./manifest";

const notFound = () => new ApiError(404, "NOT_FOUND", "errors.notFound");

function estimateBytes(durationMs: number, qualityHeight: number) {
  const bitsPerSecond = qualityHeight <= 720 ? 3_500_000 : 8_000_000;
  return Math.ceil(Math.max(1, durationMs / 1000) * bitsPerSecond / 8 * 1.25);
}

function concurrentRenderLimit(planCode: string): number {
  if (planCode === "studio") return 5;
  if (planCode === "creator") return 3;
  if (planCode === "starter") return 2;
  return 1;
}

// Don't return the rendered script, project media references or edit history in job listings.
const publicFields = {
  id: renderJobs.id, universeId: renderJobs.universeId, status: renderJobs.status, errorCode: renderJobs.errorCode,
  outputAssetId: renderJobs.outputAssetId, createdAt: renderJobs.createdAt, updatedAt: renderJobs.updatedAt,
  storyId: sql<string | null>`${renderJobs.manifest}->>'storyId'`.as("story_id"),
  revision: sql<number | null>`(${renderJobs.manifest}->>'revision')::integer`.as("revision"),
  height: sql<number>`coalesce((${renderJobs.manifest}->>'qualityHeight')::integer, least((${renderJobs.manifest}->>'width')::integer, (${renderJobs.manifest}->>'height')::integer), (${renderJobs.manifest}->>'height')::integer)`.as("height"),
  watermark: sql<boolean>`coalesce((${renderJobs.manifest}->>'watermark')::boolean, false)`.as("watermark"),
  range: sql<{ startMs: number; endMs: number } | null>`${renderJobs.manifest}->'range'`.as("range"),
  retryJobId: sql<string | null>`${renderJobs.manifest}->>'retryJobId'`.as("retry_job_id"),
};

async function retrySource(tx: Transaction, ownerId: string, retryJobId: string) {
  const [source] = await tx.select().from(renderJobs).where(and(
    eq(renderJobs.id, retryJobId), eq(renderJobs.ownerUserId, ownerId),
  ));
  if (!source) throw notFound();
  if (source.status !== "FAILED") throw new ApiError(409, "INVALID_JOB_STATE", "errors.validation");
  const [story] = await tx.select({ id: stories.id }).from(stories).where(and(
    eq(stories.id, source.manifest.storyId), eq(stories.universeId, source.universeId), isNull(stories.deletedAt),
  ));
  if (!story) throw notFound();
  return source;
}

export async function createRenderJob(
  db: Database, ownerId: string, input: RenderRequest, idempotencyKey: string, now = new Date(),
) {
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [previous] = await tx.select({ ...publicFields, manifest: renderJobs.manifest }).from(renderJobs).where(and(
      eq(renderJobs.ownerUserId, ownerId), eq(renderJobs.idempotencyKey, idempotencyKey),
    ));
    if (previous) {
      const { manifest, ...job } = previous;
      if (!matchesRequest({ universeId: job.universeId, manifest }, input)) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "errors.idempotencyConflict");
      }
      return job;
    }

    const retry = "retryJobId" in input ? await retrySource(tx, ownerId, input.retryJobId) : null;
    const universeId = "universeId" in input ? input.universeId : retry!.universeId;
    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, universeId), eq(universes.ownerUserId, ownerId),
      isNull(universes.archivedAt), isNull(universes.deletedAt),
    )).for("update");
    if (!project) throw notFound();
    if (retry) {
      // One successor per failed attempt, even if two tabs used different request keys.
      const [existing] = await tx.select(publicFields).from(renderJobs).where(and(
        eq(renderJobs.ownerUserId, ownerId), sql`${renderJobs.manifest}->>'retryJobId' = ${retry.id}`,
      ));
      if (existing) return existing;
    }
    const { code: planCode, limits, periodStart } = await readEffectivePlan(tx, ownerId, now);
    if (!limits.sequencer || limits.renders === 0) throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    const watermark = Boolean(limits.renderWatermark);
    const baseManifest = "retryJobId" in input
      ? { ...retry!.manifest, retryJobId: input.retryJobId }
      : await snapshotManifest(tx, input);
    const manifest = { ...baseManifest, watermark };
    const qualityHeight = manifest.qualityHeight ?? Math.min(manifest.width, manifest.height);
    if (qualityHeight > limits.maxRenderHeight) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    if (limits.maxRenderSeconds !== null && manifest.durationMs > limits.maxRenderSeconds * 1000) {
      throw new ApiError(403, "PLAN_LIMIT_REACHED", "errors.planLimit");
    }
    if (limits.renders !== null) {
      const periodStartDate = resolveCurrentMonthlyWindow(periodStart, now).start;
      const [{ used }] = await tx.select({ used: count() }).from(renderJobs).where(and(
        eq(renderJobs.ownerUserId, ownerId), gte(renderJobs.createdAt, periodStartDate), sql`${renderJobs.status} <> 'FAILED'`,
      ));
      if (used >= limits.renders) throw new ApiError(403, "RENDER_LIMIT_REACHED", "errors.planLimit");
    }
    // Fair-use concurrency & burst rate guard so unlimited duration/monthly exports never starve the render queue
    const [{ activeRenders }] = await tx.select({ activeRenders: count() }).from(renderJobs).where(and(
      eq(renderJobs.ownerUserId, ownerId),
      sql`${renderJobs.status} IN ('QUEUED', 'PROCESSING')`,
    ));
    if (activeRenders >= concurrentRenderLimit(planCode)) {
      throw new ApiError(429, "TOO_MANY_ACTIVE_RENDERS", "errors.rateLimited", 30);
    }
    const [{ hourlyRenders }] = await tx.select({ hourlyRenders: count() }).from(renderJobs).where(and(
      eq(renderJobs.ownerUserId, ownerId),
      gte(renderJobs.createdAt, new Date(now.getTime() - 3_600_000)),
    ));
    if (hourlyRenders >= 20) {
      throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 120);
    }
    await validateRenderAssets(tx, ownerId, universeId, manifest);
    await enforceAccountCapacity(tx, ownerId, limits);
    const outputBytes = estimateBytes(manifest.durationMs, qualityHeight);
    const outputAssetId = await reserveImageBytes(tx, ownerId, universeId, outputBytes, limits, undefined, "video", "render");
    const [job] = await tx.insert(renderJobs).values({
      ownerUserId: ownerId, universeId, outputAssetId, idempotencyKey,
      status: "QUEUED", manifest, createdAt: now, updatedAt: now,
    }).returning(publicFields);
    return job;
  });
}

export async function readRenderJob(db: Database, ownerId: string, id: string) {
  const [job] = await db.select({ ...publicFields, outputReadyAt: storedImages.readyAt })
    .from(renderJobs).leftJoin(storedImages, eq(storedImages.id, renderJobs.outputAssetId)).where(and(
      eq(renderJobs.id, id), eq(renderJobs.ownerUserId, ownerId),
    ));
  if (!job) throw notFound();
  return job;
}

export async function cancelRenderJob(db: Database, ownerId: string, id: string, now = new Date()) {
  return db.transaction(async (tx) => {
    await lockVerifiedOwner(tx, ownerId);
    const [locked] = await tx
      .select({
        id: renderJobs.id,
        status: renderJobs.status,
        outputAssetId: renderJobs.outputAssetId,
      })
      .from(renderJobs)
      .where(and(eq(renderJobs.id, id), eq(renderJobs.ownerUserId, ownerId)))
      .for("update");
    if (!locked) throw notFound();
    if (locked.status === "COMPLETED") {
      throw new ApiError(409, "INVALID_JOB_STATE", "errors.conflict");
    }
    if (locked.status === "QUEUED" || locked.status === "PROCESSING") {
      await tx
        .update(renderJobs)
        .set({
          status: "FAILED",
          errorCode: "CANCELLED",
          attempt: null,
          updatedAt: now,
        })
        .where(and(eq(renderJobs.id, id), inArray(renderJobs.status, ["QUEUED", "PROCESSING"])));
      // Release reserved storage placeholder while keeping the NOT NULL outputAssetId FK valid.
      await tx
        .update(storedImages)
        .set({ bytes: 1 })
        .where(and(eq(storedImages.id, locked.outputAssetId), isNull(storedImages.readyAt)));
    }
    const [updated] = await tx
      .select({ ...publicFields, outputReadyAt: storedImages.readyAt })
      .from(renderJobs)
      .leftJoin(storedImages, eq(storedImages.id, renderJobs.outputAssetId))
      .where(and(eq(renderJobs.id, id), eq(renderJobs.ownerUserId, ownerId)))
      .limit(1);
    return updated!;
  });
}

export async function listRenderJobs(db: Database, ownerId: string, storyId?: string | null) {
  return db.select(publicFields).from(renderJobs).where(and(
    eq(renderJobs.ownerUserId, ownerId), storyId ? sql`${renderJobs.manifest}->>'storyId' = ${storyId}` : undefined,
  )).orderBy(desc(renderJobs.createdAt), desc(renderJobs.id)).limit(50);
}

export async function listRenderHistory(db: Database, ownerId: string, page: { cursor?: string; page?: number; limit: number }) {
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: count() })
    .from(renderJobs)
    .where(eq(renderJobs.ownerUserId, ownerId));
  const totalPages = Math.max(1, Math.ceil(total / page.limit));
  const useCursor = Boolean(page.cursor && !page.page);
  const currentPage = useCursor ? 1 : Math.min(Math.max(1, page.page ?? 1), totalPages);
  const offset = useCursor ? 0 : (currentPage - 1) * page.limit;

  const rows = await db.select({
    ...publicFields,
    outputReadyAt: storedImages.readyAt,
    storyAvailable: sql<boolean>`${stories.id} is not null`,
    hasRetry: sql<boolean>`exists (
      select 1 from render_jobs successor where successor.owner_user_id = ${renderJobs.ownerUserId}
        and successor.manifest->>'retryJobId' = ${renderJobs.id}::text
    )`,
  }).from(renderJobs)
    .leftJoin(storedImages, eq(storedImages.id, renderJobs.outputAssetId))
    .leftJoin(stories, and(sql`${stories.id}::text = ${renderJobs.manifest}->>'storyId'`,
      eq(stories.universeId, renderJobs.universeId), isNull(stories.deletedAt)))
    .where(and(eq(renderJobs.ownerUserId, ownerId), useCursor && page.cursor ? sql`
      (${renderJobs.createdAt}, ${renderJobs.id}) < (
        select created_at, id from render_jobs where owner_user_id = ${ownerId} and id = ${page.cursor}
      )
    ` : undefined))
    .orderBy(desc(renderJobs.createdAt), desc(renderJobs.id)).limit(page.limit + 1).offset(offset);
  const items = rows.slice(0, page.limit);
  return {
    items,
    nextCursor: rows.length > page.limit ? items.at(-1)?.id ?? null : null,
    total,
    page: currentPage,
    totalPages,
    limit: page.limit,
  };
}
