import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { assetDependencies, renderJobs, storedImages, universes } from "@/db/schema";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { renderSourceIds } from "./manifest";
import { renderComposition } from "./render-composition";
import { assetFiles, commitStagedAsset, deleteAssetObject } from "@/modules/asset/storage";

const execFile = promisify(execFileCallback);
const renderTimeoutMs = 30 * 60_000;
const maxRenderAttempts = 3;

type RenderClaim = typeof renderJobs.$inferSelect;

async function claimRender(db: Database) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - renderTimeoutMs - 5 * 60_000);
    const [pending] = await tx.select().from(renderJobs).where(or(eq(renderJobs.status, "QUEUED"),
      and(eq(renderJobs.status, "PROCESSING"), lt(renderJobs.updatedAt, cutoff))))
      .orderBy(asc(renderJobs.createdAt), asc(renderJobs.id)).limit(1).for("update", { skipLocked: true });
    if (!pending) return null;
    if (pending.status === "PROCESSING" && pending.attempts >= maxRenderAttempts) {
      await tx.update(renderJobs).set({ status: "FAILED", errorCode: "RENDER_FAILED", updatedAt: now })
        .where(eq(renderJobs.id, pending.id));
      await tx.update(storedImages).set({ bytes: 1 }).where(and(
        eq(storedImages.id, pending.outputAssetId), isNull(storedImages.readyAt),
      ));
      return { ...pending, previousAttempt: pending.attempt, recovered: true, exhausted: true };
    }
    const [claim] = await tx.update(renderJobs).set({
      status: "PROCESSING",
      attempt: randomUUID(),
      attempts: sql`${renderJobs.attempts} + 1`,
      updatedAt: now,
    }).where(eq(renderJobs.id, pending.id)).returning();
    return claim ? { ...claim, previousAttempt: pending.attempt, recovered: pending.status === "PROCESSING", exhausted: false } : null;
  });
}

async function probe(path: string) {
  const { stdout } = await execFile("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path], {
    timeout: 30_000, maxBuffer: 256_000,
  });
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const video = parsed.streams?.find((stream) => stream.codec_type === "video");
  const audio = parsed.streams?.some((stream) => stream.codec_type === "audio");
  const duration = Number(parsed.format?.duration);
  if (!video?.width || !video.height || !audio || !Number.isFinite(duration)) throw new Error("Rendered media failed validation.");
  return { width: video.width, height: video.height, durationMs: Math.round(duration * 1000) };
}

async function finalize(db: Database, claim: RenderClaim, paths: Awaited<ReturnType<typeof assetFiles>>, metadata: Awaited<ReturnType<typeof probe>>, outputBytes: number, digest: string) {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [owned] = await tx.select({ id: renderJobs.id }).from(renderJobs).where(and(
      eq(renderJobs.id, claim.id), eq(renderJobs.status, "PROCESSING"), eq(renderJobs.attempt, claim.attempt!),
    )).for("update");
    if (!owned) return;
    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, claim.universeId), eq(universes.ownerUserId, claim.ownerUserId),
      isNull(universes.deletedAt),
    ));
    if (!project) throw new Error("Render project was removed.");
    await deleteAssetObject(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId).catch(() => undefined);
    await commitStagedAsset(
      claim.ownerUserId, claim.universeId, "video", claim.outputAssetId,
      paths.temporary, outputBytes, digest, "video/mp4",
    );
    const [asset] = await tx.update(storedImages).set({
      assetType: "video", renderSource: "render", originalName: `render-${claim.id}.mp4`,
      mime: "video/mp4", bytes: outputBytes, sha256: digest,
      width: metadata.width, height: metadata.height, durationMs: metadata.durationMs, readyAt: now,
    }).where(and(eq(storedImages.id, claim.outputAssetId), isNull(storedImages.readyAt))).returning({ id: storedImages.id });
    if (!asset) throw new Error("Render reservation was already finalized.");
    const sourceIds = renderSourceIds(claim.manifest).filter((id) => id !== claim.outputAssetId);
    if (sourceIds.length > 0) {
      await tx
        .insert(assetDependencies)
        .values(
          sourceIds.map((sourceAssetId) => ({
            universeId: claim.universeId,
            sourceAssetId,
            targetAssetId: claim.outputAssetId,
            relation: "clip_to_render" as const,
          })),
        )
        .onConflictDoNothing();
    }
    await tx.update(renderJobs).set({ status: "COMPLETED", errorCode: null, updatedAt: now })
      .where(eq(renderJobs.id, claim.id));
  });
}

async function fail(db: Database, claim: RenderClaim) {
  await db.transaction(async (tx) => {
    const [owned] = await tx.update(renderJobs).set({ status: "FAILED", errorCode: "RENDER_FAILED", updatedAt: new Date() })
      .where(and(eq(renderJobs.id, claim.id), eq(renderJobs.status, "PROCESSING"), eq(renderJobs.attempt, claim.attempt!)))
      .returning({ id: renderJobs.id });
    if (!owned) return;
    await deleteAssetObject(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId).catch(() => undefined);
    await tx.update(storedImages).set({ bytes: 1 }).where(and(
      eq(storedImages.id, claim.outputAssetId), isNull(storedImages.readyAt),
    ));
  });
}

export async function processNextRender(db: Database) {
  const claim = await claimRender(db);
  if (!claim) return false;
  if (claim.exhausted) {
    try {
      const destination = await assetFiles(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId, true);
      const previous = claim.previousAttempt ? `${destination.temporary}.${claim.previousAttempt}` : destination.temporary;
      await rm(previous, { force: true });
      await rm(`${previous}.srt`, { force: true });
      await rm(`${previous}.parts`, { recursive: true, force: true });
      await deleteAssetObject(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId).catch(() => undefined);
    } catch {
      // Best-effort cleanup of exhausted poison-pill artifacts
    }
    await invalidateCacheTags([CacheTag.universeAnalytics(claim.universeId)]).catch(() => undefined);
    return true;
  }
  let paths: Awaited<ReturnType<typeof assetFiles>> | undefined;
  try {
    const manifest = claim.manifest;
    const destination = await assetFiles(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId, true);
    paths = { ...destination, temporary: `${destination.temporary}.${claim.attempt}` };
    if (claim.recovered) {
      const previous = claim.previousAttempt ? `${destination.temporary}.${claim.previousAttempt}` : destination.temporary;
      await rm(previous, { force: true });
      await rm(`${previous}.srt`, { force: true });
      await rm(`${previous}.parts`, { recursive: true, force: true });
    }
    const ids = renderSourceIds(manifest);
    const sourceRows = await db.select({
      id: storedImages.id, ownerUserId: storedImages.ownerUserId, universeId: storedImages.universeId,
      assetType: storedImages.assetType, mime: storedImages.mime, durationMs: storedImages.durationMs,
      readyAt: storedImages.readyAt, width: storedImages.width, height: storedImages.height,
    }).from(storedImages).where(and(
      inArray(storedImages.id, ids), eq(storedImages.ownerUserId, claim.ownerUserId),
      eq(storedImages.universeId, claim.universeId), isNotNull(storedImages.readyAt),
    ));
    if (sourceRows.length !== ids.length) throw new Error("Render sources changed before processing.");
    const assets = new Map(sourceRows.map((asset) => [asset.id, asset]));
    const jobTimeoutMs = Math.max(renderTimeoutMs, Math.min(2 * 60 * 60_000, manifest.durationMs * 4));
    const leaseHeartbeat = setInterval(() => {
      void db
        .update(renderJobs)
        .set({ updatedAt: new Date() })
        .where(
          and(
            eq(renderJobs.id, claim.id),
            eq(renderJobs.status, "PROCESSING"),
            eq(renderJobs.attempt, claim.attempt!),
          ),
        )
        .catch(() => undefined);
    }, 5 * 60_000);
    leaseHeartbeat.unref?.();
    try {
      await renderComposition(manifest, assets, paths.temporary, jobTimeoutMs);
    } finally {
      clearInterval(leaseHeartbeat);
    }
    const metadata = await probe(paths.temporary);
    if (metadata.width !== manifest.width || metadata.height !== manifest.height
      || Math.abs(metadata.durationMs - manifest.durationMs) > 1500) throw new Error("Rendered output does not match its timeline.");
    const fileStats = await stat(paths.temporary);
    if (!fileStats.size || fileStats.size > 4_000_000_000) throw new Error("Rendered output exceeds the file limit.");
    const reservation = await db.select({ bytes: storedImages.bytes }).from(storedImages)
      .where(eq(storedImages.id, claim.outputAssetId)).limit(1);
    if (!reservation[0] || fileStats.size > reservation[0].bytes) throw new Error("Rendered output exceeded its reserved storage.");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(paths.temporary)) hash.update(chunk);
    const digest = hash.digest("hex");
    await finalize(db, claim, paths, metadata, fileStats.size, digest);
  } catch (error) {
    console.error("[render] Render job failed.", {
      jobId: claim.id,
      message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
    });
    await fail(db, claim).catch(() => console.error("[render] Failed render needs storage reconciliation.", { jobId: claim.id }));
  } finally {
    if (paths) await rm(paths.temporary, { force: true }).catch(() => undefined);
    await invalidateCacheTags([CacheTag.universeAnalytics(claim.universeId)]).catch(() => undefined);
  }
  return true;
}
