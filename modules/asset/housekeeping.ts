import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { appSettings, exportJobs, storedImages, universes, user } from "@/db/schema";
import { getScratchDir, getStorageBackend } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { parseAvatarId } from "./avatar";
import { purgeArchivedAssetInternal } from "./purge";
import { getAssetStorage, userMediaObjectKey, type ListedStorageObject } from "./storage-adapter";

const log = createLogger("storage-housekeeping");

async function collectKeys(prefix: string, limit: number): Promise<ListedStorageObject[]> {
  const storage = getAssetStorage();
  const results: ListedStorageObject[] = [];
  try {
    for await (const item of storage.listKeys(prefix)) {
      results.push(item);
      if (results.length >= limit) break;
    }
  } catch {
    // Prefix may not exist yet on fresh installations.
  }
  return results;
}

export const STORAGE_HEALTH_SETTING_KEY = "storage_health_status";
const TEMP_MAX_AGE_MS = 2 * 3_600_000;
const ORPHAN_EXPORT_MAX_AGE_MS = 24 * 3_600_000;
const ARCHIVED_ASSET_PURGE_MS = 30 * 24 * 3_600_000;
const INTEGRITY_SAMPLE_LIMIT = 50;

export type StorageHousekeepingReport = {
  lastRunAt: string;
  backend: "local" | "s3";
  cleanedTempEntries: number;
  expiredExports: number;
  deletedOrphanExports: number;
  purgedArchivedAssets: number;
  checkedAssets: number;
  missingAssets: number;
  orphanKeysDetected: number;
};

async function cleanExpiredScratchDir(nowMs: number): Promise<number> {
  const scratchDir = getScratchDir();
  let removed = 0;
  let entries;
  try {
    entries = await readdir(scratchDir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return 0;
    throw error;
  }
  for (const entry of entries) {
    const fullPath = join(scratchDir, entry.name);
    try {
      const info = await stat(fullPath);
      if (nowMs - info.mtimeMs >= TEMP_MAX_AGE_MS) {
        await rm(fullPath, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // Entry may have been deleted concurrently by a finishing job.
    }
  }
  return removed;
}

export async function runStorageHousekeeping(
  db: Database,
  now = new Date(),
): Promise<StorageHousekeepingReport> {
  const backend = getStorageBackend();
  const storage = getAssetStorage();
  const nowMs = now.getTime();

  const cleanedTempEntries = await cleanExpiredScratchDir(nowMs);

  // 1. Expire completed export jobs past their retention window and remove archive from active backend only.
  const expiredRows = await db
    .select({ id: exportJobs.id, storageKey: exportJobs.storageKey })
    .from(exportJobs)
    .where(and(eq(exportJobs.status, "COMPLETED"), isNotNull(exportJobs.expiresAt), lte(exportJobs.expiresAt, now)))
    .limit(200);

  let expiredExports = 0;
  for (const row of expiredRows) {
    if (row.storageKey) {
      await storage.delete(row.storageKey).catch((err) => {
        log.warn("Failed deleting expired export object", {
          jobId: row.id,
          backend,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
    await db
      .update(exportJobs)
      .set({ status: "EXPIRED", storageKey: null, updatedAt: now })
      .where(and(eq(exportJobs.id, row.id), eq(exportJobs.status, "COMPLETED")));
    expiredExports += 1;
  }

  // 1b. Auto-purge unreferenced assets archived for more than 30 days.
  const archiveCutoff = new Date(nowMs - ARCHIVED_ASSET_PURGE_MS);
  const expiredArchived = await db
    .select({
      id: storedImages.id,
      ownerUserId: storedImages.ownerUserId,
      universeId: storedImages.universeId,
      assetType: storedImages.assetType,
    })
    .from(storedImages)
    .innerJoin(universes, and(eq(universes.id, storedImages.universeId), isNull(universes.deletedAt)))
    .where(and(isNotNull(storedImages.readyAt), isNotNull(storedImages.archivedAt), lte(storedImages.archivedAt, archiveCutoff)))
    .limit(100);

  let purgedArchivedAssets = 0;
  for (const archivedRow of expiredArchived) {
    try {
      if (await purgeArchivedAssetInternal(db, archivedRow)) {
        purgedArchivedAssets += 1;
      }
    } catch (err) {
      log.warn("Failed auto-purging expired archived asset", {
        assetId: archivedRow.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Sample recent READY stored_images (excluding tombstoned deleted universes) to verify existence in the active backend.
  const sampleAssets = await db
    .select({
      id: storedImages.id,
      ownerUserId: storedImages.ownerUserId,
      universeId: storedImages.universeId,
      assetType: storedImages.assetType,
    })
    .from(storedImages)
    .innerJoin(universes, and(eq(universes.id, storedImages.universeId), isNull(universes.deletedAt)))
    .where(isNotNull(storedImages.readyAt))
    .orderBy(desc(storedImages.readyAt))
    .limit(INTEGRITY_SAMPLE_LIMIT);

  let missingAssets = 0;
  for (const asset of sampleAssets) {
    const key = userMediaObjectKey(asset.ownerUserId, asset.universeId, asset.assetType, asset.id);
    const exists = await storage.exists(key).catch(() => false);
    if (!exists) missingAssets += 1;
  }

  // 3. Detect orphan keys in active backend (report-only for user assets, safe delete >24h orphan export ZIPs).
  let orphanKeysDetected = 0;
  let deletedOrphanExports = 0;

  const [exportObjects, activeExports, userAssetObjects] = await Promise.all([
    collectKeys("exports/", 250),
    db
      .select({ storageKey: exportJobs.storageKey })
      .from(exportJobs)
      .where(isNotNull(exportJobs.storageKey)),
    collectKeys("users/", 250),
  ]);

  const knownExportKeys = new Set(
    activeExports.map((row) => row.storageKey).filter((key): key is string => Boolean(key)),
  );
  for (const obj of exportObjects) {
    if (knownExportKeys.has(obj.key)) continue;
    orphanKeysDetected += 1;
    if (obj.lastModified && nowMs - obj.lastModified.getTime() >= ORPHAN_EXPORT_MAX_AGE_MS) {
      await storage.delete(obj.key).catch(() => undefined);
      deletedOrphanExports += 1;
    }
  }

  if (userAssetObjects.length > 0) {
    const candidateAssetIds: string[] = [];
    const candidateUserIds: string[] = [];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const obj of userAssetObjects) {
      const parts = obj.key.split("/");
      if (parts.length === 4 && parts[2] === "avatars" && uuidPattern.test(parts[1] ?? "")) {
        candidateUserIds.push(parts[1]!);
      } else if (parts.length === 5 && uuidPattern.test(parts[4] ?? "")) {
        candidateAssetIds.push(parts[4]!);
      }
    }
    const [dbAssets, dbAvatars] = await Promise.all([
      candidateAssetIds.length > 0
        ? db
            .select({ id: storedImages.id })
            .from(storedImages)
            .where(inArray(storedImages.id, [...new Set(candidateAssetIds)]))
        : Promise.resolve([]),
      candidateUserIds.length > 0
        ? db
            .select({ image: user.image })
            .from(user)
            .where(and(inArray(user.id, [...new Set(candidateUserIds)]), isNotNull(user.image)))
        : Promise.resolve([]),
    ]);
    const knownAssetIds = new Set(dbAssets.map((row) => row.id));
    const knownAvatarFiles = new Set(
      dbAvatars
        .map((row) => parseAvatarId(row.image))
        .filter((id): id is string => Boolean(id))
        .map((id) => `${id}.webp`),
    );
    for (const obj of userAssetObjects) {
      const parts = obj.key.split("/");
      if (parts.length === 4 && parts[2] === "avatars") {
        if (!knownAvatarFiles.has(parts[3]!.toLowerCase())) orphanKeysDetected += 1;
      } else if (parts.length === 5) {
        if (!knownAssetIds.has(parts[4]!)) orphanKeysDetected += 1;
      }
    }
  }

  const report: StorageHousekeepingReport = {
    lastRunAt: now.toISOString(),
    backend,
    cleanedTempEntries,
    expiredExports,
    deletedOrphanExports,
    purgedArchivedAssets,
    checkedAssets: sampleAssets.length,
    missingAssets,
    orphanKeysDetected,
  };

  await db
    .insert(appSettings)
    .values({ key: STORAGE_HEALTH_SETTING_KEY, value: report, updatedAt: now })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value: report, updatedAt: now },
    });

  log.info("Storage housekeeping complete", report);
  return report;
}
