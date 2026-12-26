import { mkdir, statfs } from "node:fs/promises";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { renderJobs, storedImages, universes } from "@/db/schema";
import type { StoredAssetType } from "./storage";
import { ApiError } from "@/lib/api-error";
import { getScratchDir, getStorageBackend, getStorageDiskThresholds, getStorageRoot } from "@/lib/config";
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
  const [{ reserved, totalStored }] = await tx.select({
    reserved: sql<number>`coalesce(sum(${storedImages.bytes}) FILTER (WHERE ${storedImages.readyAt} IS NULL), 0)`.mapWith(Number),
    totalStored: sql<number>`coalesce(sum(${storedImages.bytes}), 0)`.mapWith(Number),
  }).from(storedImages)
    .innerJoin(universes, eq(universes.id, storedImages.universeId))
    .where(isNull(universes.deletedAt));

  const { maxDiskBytes, minFreeBytes } = getStorageDiskThresholds();
  if (maxDiskBytes !== null && totalStored + bytes > maxDiskBytes) {
    throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
  }

  const backend = getStorageBackend();
  const checkPath = backend === "s3" ? getScratchDir() : getStorageRoot();
  if (backend === "s3") {
    await mkdir(checkPath, { recursive: true, mode: 0o750 }).catch(() => undefined);
  }
  const disk = await statfs(checkPath, { bigint: true }).catch(() => null);
  if (!disk) throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
  const available = disk.bavail * disk.bsize;
  const requiredHeadroom = backend === "s3"
    ? BigInt(bytes + Math.min(minFreeBytes, 256_000_000))
    : BigInt(reserved + bytes + minFreeBytes);
  const lowPercent = backend === "local" && available * BigInt(100) < disk.blocks * disk.bsize * BigInt(15);
  if (available < requiredHeadroom || lowPercent) {
    throw new ApiError(503, "STORAGE_UNAVAILABLE", "errors.storageUnavailable");
  }
  const [reservation] = await tx.insert(storedImages).values({
    ownerUserId, universeId, bytes, generationJobId, assetType, renderSource,
  }).returning({ id: storedImages.id });
  return reservation.id;
}
