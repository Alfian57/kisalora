import { statfs } from "node:fs/promises";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { renderJobs, storedImages, universes } from "@/db/schema";
import type { StoredAssetType } from "./storage";
import { ApiError } from "@/lib/api-error";
import { getStorageRoot } from "@/lib/config";
import type { PlanLimits } from "@/modules/plans/catalog";

export async function reserveImageBytes(
  tx: Transaction, ownerUserId: string, universeId: string, bytes: number, limits: PlanLimits,
  generationJobId?: string, assetType: StoredAssetType = "image", renderSource = "upload",
) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(382414034)`);
  const [{ usage, active }] = await tx.select({
    usage: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
    active: sql<number>`count(*) FILTER (WHERE ${storedImages.readyAt} IS NULL AND NOT EXISTS (
      SELECT 1 FROM ${renderJobs} WHERE output_asset_id = ${storedImages.id} AND status = 'FAILED'
    ))`.mapWith(Number),
  }).from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(and(eq(storedImages.ownerUserId, ownerUserId), isNull(universes.deletedAt)));
  if (usage + bytes > limits.storageBytes) {
    throw new ApiError(403, "STORAGE_QUOTA_EXCEEDED", "errors.storageQuota");
  }
  if (active >= limits.jobs) {
    throw new ApiError(429, "JOB_LIMIT_REACHED", "errors.jobLimit", 2);
  }
  const [{ reserved }] = await tx.select({
    reserved: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
  }).from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(and(isNull(storedImages.readyAt), isNull(universes.deletedAt)));
  const disk = await statfs(getStorageRoot(), { bigint: true }).catch(() => null);
  if (!disk) throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
  const available = disk.bavail * disk.bsize;
  if (
    available < BigInt(reserved + bytes + 512_000_000) ||
    available * BigInt(100) < disk.blocks * disk.bsize * BigInt(15)
  ) {
    throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
  }
  const [reservation] = await tx.insert(storedImages).values({
    ownerUserId, universeId, bytes, generationJobId, assetType, renderSource,
  }).returning({ id: storedImages.id });
  return reservation.id;
}
