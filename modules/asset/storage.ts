import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { getScratchDir, getStorageBackend, getStorageRoot } from "@/lib/config";
import {
  getAssetStorage,
  templateAssetObjectKey,
  userMediaObjectKey,
  type MaterializedFile,
} from "./storage-adapter";

const key = z.uuid();
function normalizeKey(value: string) {
  return key.parse(value).toLowerCase();
}
export type StoredAssetType = "image" | "audio" | "video";

function assetDirectory(type: StoredAssetType) {
  return type === "image" ? "images" : type === "audio" ? "audio" : "videos";
}

async function ensureDirectoryPath(rootPath: string, segments: string[], create: boolean) {
  if (create) {
    await mkdir(rootPath, { recursive: true, mode: 0o750 });
  }
  const root = await realpath(rootPath);
  let current = root;
  for (const segment of segments) {
    current = join(/*turbopackIgnore: true*/ current, segment);
    if (create) {
      try {
        await mkdir(current, { mode: 0o750 });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
    }
    if (await realpath(/*turbopackIgnore: true*/ current) !== current) {
      throw new Error("Unexpected storage directory.");
    }
  }
  return current;
}

export async function createScratchFilePath(filename: string): Promise<string> {
  const scratch = getScratchDir();
  await mkdir(scratch, { recursive: true, mode: 0o750 });
  const resolved = await realpath(scratch);
  return join(/*turbopackIgnore: true*/ resolved, filename);
}

export async function createScratchSubdir(prefix: string): Promise<string> {
  const scratch = getScratchDir();
  await mkdir(scratch, { recursive: true, mode: 0o750 });
  const resolved = await realpath(scratch);
  return mkdtemp(join(/*turbopackIgnore: true*/ resolved, prefix));
}

export async function imageFiles(ownerId: string, universeId: string, id: string, create = false) {
  return assetFiles(ownerId, universeId, "image", id, create);
}

/**
 * Returns ephemeral staging path (`temporary`) plus canonical storage `objectKey`.
 * In `local` mode, `original` resolves to the persistent path under STORAGE_ROOT/users/...
 * In `s3` mode, NO persistent directory under STORAGE_ROOT/users/... is ever created or touched;
 * callers must commit staged files via `commitStagedAsset` (or `getAssetStorage().putFile`).
 */
export async function assetFiles(ownerId: string, universeId: string, type: StoredAssetType, id: string, create = false) {
  const assetId = normalizeKey(id);
  const objectKey = userMediaObjectKey(ownerId, universeId, type, assetId);
  const scratch = getScratchDir();
  if (create) {
    await mkdir(scratch, { recursive: true, mode: 0o750 });
  }
  const temporary = join(/*turbopackIgnore: true*/ scratch, assetId);

  if (getStorageBackend() === "s3") {
    return { temporary, original: temporary, objectKey };
  }

  const parts = [normalizeKey(ownerId), normalizeKey(universeId), assetDirectory(type), assetId];
  const images = await ensureDirectoryPath(getStorageRoot(), ["users", ...parts.slice(0, -1)], create);
  return { temporary, original: join(/*turbopackIgnore: true*/ images, assetId), objectKey };
}

export async function commitStagedAsset(
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  id: string,
  stagedPath: string,
  size: number,
  sha256: string,
  contentType?: string,
): Promise<string> {
  const objectKey = userMediaObjectKey(ownerId, universeId, type, id);
  await getAssetStorage().putFile(objectKey, stagedPath, size, sha256, contentType);
  return objectKey;
}

export async function commitAssetBuffer(
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  id: string,
  buffer: Buffer,
  contentType?: string,
): Promise<{ objectKey: string; size: number; sha256: string }> {
  const objectKey = userMediaObjectKey(ownerId, universeId, type, id);
  const res = await getAssetStorage().putBuffer(objectKey, buffer, contentType);
  return { objectKey, ...res };
}

export async function deleteStoredObject(objectKey: string): Promise<void> {
  await getAssetStorage().delete(objectKey);
}

export async function deleteAssetObject(ownerId: string, universeId: string, type: StoredAssetType, id: string): Promise<void> {
  await getAssetStorage().delete(userMediaObjectKey(ownerId, universeId, type, id));
}

export async function materializeAsset(
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  id: string,
  targetDir?: string,
): Promise<MaterializedFile> {
  return getAssetStorage().materializeToPath(userMediaObjectKey(ownerId, universeId, type, id), targetDir);
}

export async function removeUniverseStorage(ownerId: string, universeId: string) {
  await getAssetStorage().deletePrefix(`users/${normalizeKey(ownerId)}/${normalizeKey(universeId)}/`);
}

export async function removeUserAllStorage(ownerId: string) {
  const normalized = normalizeKey(ownerId);
  const storage = getAssetStorage();
  await storage.deletePrefix(`users/${normalized}/`);
  await storage.deletePrefix(`exports/${normalized}/`);
}

export async function copyUniverseAssetToTemplate(
  ownerId: string,
  universeId: string,
  templateId: string,
  type: StoredAssetType,
  assetId: string,
) {
  const srcKey = userMediaObjectKey(ownerId, universeId, type, assetId);
  const dstKey = templateAssetObjectKey(templateId, type, assetId);
  await getAssetStorage().copy(srcKey, dstKey);
  return dstKey;
}

export async function copyTemplateAssetToUniverse(
  templateId: string,
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  templateAssetId: string,
  newAssetId: string,
) {
  const srcKey = templateAssetObjectKey(templateId, type, templateAssetId);
  const dstKey = userMediaObjectKey(ownerId, universeId, type, newAssetId);
  await getAssetStorage().copy(srcKey, dstKey);
  return dstKey;
}

export async function removeTemplateStorage(templateId: string) {
  await getAssetStorage().deletePrefix(`templates/${normalizeKey(templateId)}/`);
}

export function internalAssetKey(ownerId: string, universeId: string, type: StoredAssetType, id: string) {
  return [normalizeKey(ownerId), normalizeKey(universeId), assetDirectory(type), normalizeKey(id)].join("/");
}

export async function openDevelopmentAsset(
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  id: string,
  range?: { start: number; end: number },
) {
  return getAssetStorage().getWebStream(userMediaObjectKey(ownerId, universeId, type, id), range);
}
