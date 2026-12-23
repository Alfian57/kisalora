import { constants } from "node:fs";
import { copyFile, mkdir, open, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { getStorageRoot } from "@/lib/config";

const key = z.uuid();
export type StoredAssetType = "image" | "audio" | "video";

function assetDirectory(type: StoredAssetType) {
  return type === "image" ? "images" : type === "audio" ? "audio" : "videos";
}

export function internalImageKey(ownerId: string, universeId: string, id: string) {
  return [key.parse(ownerId), key.parse(universeId), "images", key.parse(id)].join("/");
}

async function storageDirectory(segments: string[], create: boolean) {
  const root = await realpath(getStorageRoot());
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    if (create) {
      try {
        await mkdir(current, { mode: 0o750 });
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      }
    }
    if (await realpath(current) !== current) {
      throw new Error("Unexpected storage directory.");
    }
  }
  return current;
}

export async function imageFiles(ownerId: string, universeId: string, id: string, create = false) {
  return assetFiles(ownerId, universeId, "image", id, create);
}

export async function assetFiles(ownerId: string, universeId: string, type: StoredAssetType, id: string, create = false) {
  const parts = [key.parse(ownerId), key.parse(universeId), assetDirectory(type), key.parse(id)];
  const [temporary, images] = await Promise.all([
    storageDirectory(["temporary"], create),
    storageDirectory(["users", ...parts.slice(0, -1)], create),
  ]);
  return { temporary: join(temporary, id), original: join(images, id) };
}

export async function removeUniverseStorage(ownerId: string, universeId: string) {
  try {
    const dir = await storageDirectory(["users", key.parse(ownerId), key.parse(universeId)], false);
    await rm(dir, { recursive: true, force: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

export async function templateAssetFile(templateId: string, type: StoredAssetType, assetId: string, create = false) {
  const dir = await storageDirectory(["templates", key.parse(templateId), assetDirectory(type)], create);
  return join(dir, key.parse(assetId));
}

export async function copyUniverseAssetToTemplate(
  ownerId: string,
  universeId: string,
  templateId: string,
  type: StoredAssetType,
  assetId: string,
) {
  const { original } = await assetFiles(ownerId, universeId, type, assetId, false);
  const destination = await templateAssetFile(templateId, type, assetId, true);
  await copyFile(original, destination, constants.COPYFILE_EXCL);
  return destination;
}

export async function copyTemplateAssetToUniverse(
  templateId: string,
  ownerId: string,
  universeId: string,
  type: StoredAssetType,
  templateAssetId: string,
  newAssetId: string,
) {
  const source = await templateAssetFile(templateId, type, templateAssetId, false);
  const { original } = await assetFiles(ownerId, universeId, type, newAssetId, true);
  await copyFile(source, original, constants.COPYFILE_EXCL);
  return original;
}

export async function removeTemplateStorage(templateId: string) {
  try {
    const dir = await storageDirectory(["templates", key.parse(templateId)], false);
    await rm(dir, { recursive: true, force: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

export function internalAssetKey(ownerId: string, universeId: string, type: StoredAssetType, id: string) {
  return [key.parse(ownerId), key.parse(universeId), assetDirectory(type), key.parse(id)].join("/");
}

export async function openDevelopmentImage(ownerId: string, universeId: string, id: string) {
  return openDevelopmentAsset(ownerId, universeId, "image", id);
}

export async function openDevelopmentAsset(
  ownerId: string, universeId: string, type: StoredAssetType, id: string,
  range?: { start: number; end: number },
) {
  const filePaths = await assetFiles(ownerId, universeId, type, id);
  const file = filePaths.original;
  if (await realpath(file) !== file) throw new Error("Unexpected storage file.");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  const stream = range ? handle.createReadStream(range) : handle.createReadStream();
  const chunks = stream[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await chunks.next();
      if (chunk.done) {
        controller.close();
      } else if (Buffer.isBuffer(chunk.value)) {
        controller.enqueue(chunk.value);
      } else {
        stream.destroy();
        controller.error(new Error("Unexpected image stream data."));
      }
    },
    cancel() {
      stream.destroy();
    },
  });
}
