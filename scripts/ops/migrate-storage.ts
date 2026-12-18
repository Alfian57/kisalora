import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath, readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { connectDatabase } from "@/db/connect";
import { generationJobs, renderJobs, storedImages, universes } from "@/db/schema";
import { getStorageBackend } from "@/lib/config";
import { assetFiles } from "@/modules/asset/storage";
import { assetStorageKey, copyLocalAssetToS3, getAssetStorage, verifyStoredAsset } from "@/modules/asset/storage-adapter";

const phase = process.argv[2];
if (phase !== "copy" && phase !== "verify") {
  throw new Error("Usage: bun scripts/ops/migrate-storage.ts <copy|verify>");
}
if (getStorageBackend() !== "s3") throw new Error("Set STORAGE_BACKEND=s3 and complete the connection settings first.");
if (process.env.KISALORA_STORAGE_MIGRATION_QUIESCED !== "YES") {
  throw new Error("Set KISALORA_STORAGE_MIGRATION_QUIESCED=YES after pausing media writes and workers.");
}
const gateFile = process.env.MAINTENANCE_GATE_FILE?.trim();
if (!gateFile || !isAbsolute(gateFile) || (await readFile(gateFile, "utf8").catch(() => "")).trim() !== "CLOSED") {
  throw new Error("Close the configured MAINTENANCE_GATE_FILE before migrating media.");
}

const { db, pool } = connectDatabase(2);
try {
  const [activeGenerations, activeRenders] = await Promise.all([
    db.select({ id: generationJobs.id }).from(generationJobs)
      .where(inArray(generationJobs.status, ["QUEUED", "PROCESSING", "SAVING", "RECONCILIATION"])),
    db.select({ id: renderJobs.id }).from(renderJobs)
      .where(inArray(renderJobs.status, ["QUEUED", "PROCESSING"])),
  ]);
  if (activeGenerations.length > 0 || activeRenders.length > 0) {
    throw new Error("Drain generation and render jobs before copying media.");
  }
  const files = await db.select({
    id: storedImages.id,
    ownerUserId: storedImages.ownerUserId,
    universeId: storedImages.universeId,
    assetType: storedImages.assetType,
    bytes: storedImages.bytes,
    sha256: storedImages.sha256,
  }).from(storedImages).innerJoin(universes, eq(universes.id, storedImages.universeId)).where(and(
    eq(universes.ownerUserId, storedImages.ownerUserId),
    isNull(universes.deletedAt),
    isNotNull(storedImages.readyAt),
    isNotNull(storedImages.sha256),
    isNotNull(storedImages.originalName),
  ));

  let copied = 0;
  for (const file of files) {
    if (!file.sha256 || !Number.isSafeInteger(file.bytes) || file.bytes < 1) {
      throw new Error(`Asset ${file.id} has incomplete storage metadata.`);
    }
    const key = assetStorageKey(file.ownerUserId, file.universeId, file.assetType, file.id);
    if (phase === "copy") {
      const paths = await assetFiles(file.ownerUserId, file.universeId, file.assetType, file.id);
      const path = paths.original;
      if (await realpath(path) !== path) throw new Error(`Asset ${file.id} is not stored at a regular local path.`);
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size !== file.bytes) {
        throw new Error(`Asset ${file.id} does not match its stored metadata.`);
      }
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(path)) digest.update(chunk);
      if (digest.digest("hex") !== file.sha256) throw new Error(`Asset ${file.id} failed its local checksum.`);
      if (!await getAssetStorage().exists(key)) await copyLocalAssetToS3(path, key, file.bytes, file.sha256);
    }
    await verifyStoredAsset(key, file.bytes, file.sha256);
    copied += 1;
  }
  console.log(`Object storage ${phase} verified ${copied} ready media objects.`);
} finally {
  await pool.end();
}
