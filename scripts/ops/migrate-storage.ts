import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { connectDatabase } from "@/db/connect";
import { generationJobs, projectTemplates, renderJobs, storedImages, universes, user } from "@/db/schema";
import { getStorageBackend, getStorageRoot } from "@/lib/config";
import { parseAvatarId } from "@/modules/asset/avatar";
import {
  assetStorageKey,
  copyLocalAssetToS3,
  getAssetStorage,
  templateAssetObjectKey,
  userAvatarObjectKey,
  verifyStoredAsset,
} from "@/modules/asset/storage-adapter";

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

async function hashLocalFile(path: string): Promise<{ bytes: number; sha256: string }> {
  if (await realpath(path) !== path) throw new Error(`Source ${path} is not a regular local path.`);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Source ${path} is not a regular file.`);
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return { bytes: info.size, sha256: digest.digest("hex") };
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

  const localRoot = await realpath(getStorageRoot());
  const storage = getAssetStorage();

  // 1. User universe media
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

  let copiedMedia = 0;
  for (const file of files) {
    if (!file.sha256 || !Number.isSafeInteger(file.bytes) || file.bytes < 1) {
      throw new Error(`Asset ${file.id} has incomplete storage metadata.`);
    }
    const key = assetStorageKey(file.ownerUserId, file.universeId, file.assetType, file.id);
    if (phase === "copy") {
      const dirName = file.assetType === "image" ? "images" : file.assetType === "audio" ? "audio" : "videos";
      const localPath = join(localRoot, "users", file.ownerUserId.toLowerCase(), file.universeId.toLowerCase(), dirName, file.id.toLowerCase());
      const checked = await hashLocalFile(localPath);
      if (checked.bytes !== file.bytes || checked.sha256 !== file.sha256) {
        throw new Error(`Asset ${file.id} failed local integrity check.`);
      }
      if (!await storage.exists(key)) await copyLocalAssetToS3(localPath, key, file.bytes, file.sha256);
    }
    await verifyStoredAsset(key, file.bytes, file.sha256);
    copiedMedia += 1;
  }

  // 2. User avatars
  const usersWithAvatars = await db.select({ id: user.id, image: user.image }).from(user).where(isNotNull(user.image));
  let copiedAvatars = 0;
  for (const account of usersWithAvatars) {
    const avatarId = parseAvatarId(account.image);
    if (!avatarId) continue;
    const key = userAvatarObjectKey(account.id, avatarId);
    const localPath = join(localRoot, "users", account.id.toLowerCase(), "avatars", `${avatarId}.webp`);
    if (phase === "copy") {
      const checked = await hashLocalFile(localPath);
      if (!await storage.exists(key)) await copyLocalAssetToS3(localPath, key, checked.bytes, checked.sha256);
      await verifyStoredAsset(key, checked.bytes, checked.sha256);
    } else if (!(await storage.exists(key))) {
      throw new Error(`Missing avatar object in S3: ${key}`);
    }
    copiedAvatars += 1;
  }

  // 3. Project template media
  const templates = await db.select({ id: projectTemplates.id, snapshot: projectTemplates.snapshot }).from(projectTemplates);
  let copiedTemplates = 0;
  for (const tpl of templates) {
    for (const asset of tpl.snapshot.assets ?? []) {
      const key = templateAssetObjectKey(tpl.id, asset.assetType, asset.id);
      const dirName = asset.assetType === "image" ? "images" : asset.assetType === "audio" ? "audio" : "videos";
      const localPath = join(localRoot, "templates", tpl.id.toLowerCase(), dirName, asset.id.toLowerCase());
      if (phase === "copy") {
        const checked = await hashLocalFile(localPath);
        if (!await storage.exists(key)) await copyLocalAssetToS3(localPath, key, checked.bytes, checked.sha256);
        await verifyStoredAsset(key, checked.bytes, checked.sha256);
      } else if (!(await storage.exists(key))) {
        throw new Error(`Missing template asset object in S3: ${key}`);
      }
      copiedTemplates += 1;
    }
  }

  console.log(
    `Object storage ${phase} verified ${copiedMedia} media objects, ${copiedAvatars} avatars, and ${copiedTemplates} template assets.`,
  );
} finally {
  await pool.end();
}
