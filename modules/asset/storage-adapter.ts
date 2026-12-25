import { constants, createReadStream, createWriteStream } from "node:fs";
import { link, lstat, mkdir, open, realpath, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { pipeline } from "node:stream/promises";
import { Transform, type Readable } from "node:stream";
import { getS3StorageConfig, getStorageBackend, getStorageRoot } from "@/lib/config";
import type { StoredAssetType } from "./storage";

export type AssetStorage = {
  put(key: string, source: Readable, size: number, sha256: string): Promise<void>;
  get(key: string, range?: { start: number; end: number }): Promise<Readable>;
  stat(key: string): Promise<{ size: number; sha256: string | null }>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const assetPath = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/(images|audio|videos)\/([0-9a-f-]{36})$/i;

function validateKey(key: string) {
  const match = assetPath.exec(key);
  if (!match || !match.slice(1).every((part) => part === "images" || part === "audio" || part === "videos" || uuid.test(part))) {
    throw new Error("Invalid private media key.");
  }
  return key;
}

function safeObjectKey(key: string) {
  return `users/${validateKey(key)}`;
}

async function safeDirectory(path: string, create: boolean) {
  const root = await realpath(getStorageRoot());
  const target = resolve(path);
  const subpath = relative(root, target);
  if (!subpath || subpath.startsWith(`..${sep}`) || subpath === ".." || resolve(root, subpath) !== target) {
    throw new Error("Private media path escaped the configured storage root.");
  }
  let current = root;
  for (const segment of subpath.split(sep)) {
    current = join(current, segment);
    if (create) await mkdir(current, { recursive: false, mode: 0o750 }).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    });
    if (await realpath(current) !== current) throw new Error("Unexpected media directory.");
  }
  return current;
}

function localStorage(): AssetStorage {
  return {
    async put(key, source, size, sha256) {
      const parts = validateKey(key).split("/");
      const folder = await safeDirectory(join(getStorageRoot(), "users", ...parts.slice(0, -1)), true);
      const target = join(folder, parts.at(-1)!);
      const temporary = join(folder, `.${parts.at(-1)!}.${randomUUID()}.partial`);
      let bytes = 0;
      const digest = createHash("sha256");
      const meter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > size) {
          callback(new Error("Private media exceeded declared size."));
          return;
        }
        digest.update(chunk);
        callback(null, chunk);
      } });
      try {
        await pipeline(source, meter, createWriteStream(temporary, { flags: "wx", mode: 0o640 }));
        if (bytes !== size || digest.digest("hex") !== sha256) throw new Error("Private media checksum did not match.");
        await link(temporary, target);
        await rm(temporary, { force: true });
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async get(key, range) {
      const { handle } = await openLocalFile(key);
      try {
        return handle.createReadStream(range);
      } catch (error) {
        await handle.close().catch(() => undefined);
        throw error;
      }
    },
    async stat(key) {
      const { handle, info } = await openLocalFile(key);
      try {
        const hash = createHash("sha256");
        for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
        return { size: info.size, sha256: hash.digest("hex") };
      } finally {
        await handle.close().catch(() => undefined);
      }
    },
    async delete(key) {
      const path = await localPath(key).catch((error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (path) await rm(path, { force: true });
    },
    async exists(key) {
      try {
        const path = await localPath(key);
        const info = await lstat(path);
        return info.isFile() && !info.isSymbolicLink();
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
        throw error;
      }
    },
  };
}

async function openLocalFile(key: string) {
  const parts = validateKey(key).split("/");
  const folder = await safeDirectory(join(getStorageRoot(), "users", ...parts.slice(0, -1)), false);
  const path = join(folder, parts.at(-1)!);
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ELOOP") {
      throw new Error("Private media is not a regular file.");
    }
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new Error("Private media is not a regular file.");
    }
    return { handle, info };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function localPath(key: string) {
  const parts = validateKey(key).split("/");
  const folder = await safeDirectory(join(getStorageRoot(), "users", ...parts.slice(0, -1)), false);
  const path = join(folder, parts.at(-1)!);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || await realpath(path) !== path) {
    throw new Error("Private media is not a regular file.");
  }
  return path;
}

let s3Client: S3Client | undefined;
function client() {
  if (!s3Client) {
    const config = getS3StorageConfig();
    s3Client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      maxAttempts: 3,
    });
  }
  return s3Client;
}

function isMissingObject(error: unknown) {
  return Boolean(error && typeof error === "object" &&
    ("name" in error && ["NotFound", "NoSuchKey", "NotFoundException"].includes(String(error.name)) ||
      "$metadata" in error && Boolean(error.$metadata && typeof error.$metadata === "object" &&
        "httpStatusCode" in error.$metadata && error.$metadata.httpStatusCode === 404)));
}

function s3Storage(): AssetStorage {
  const { bucket } = getS3StorageConfig();
  return {
    async put(key, source, size, sha256) {
      await client().send(new PutObjectCommand({
        Bucket: bucket, Key: safeObjectKey(key), Body: source, ContentLength: size,
        Metadata: { sha256 },
      }));
    },
    async get(key, range) {
      const result = await client().send(new GetObjectCommand({
        Bucket: bucket, Key: safeObjectKey(key),
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }));
      if (!result.Body) throw new Error("Object storage returned an empty media body.");
      return result.Body as Readable;
    },
    async stat(key) {
      const result = await client().send(new HeadObjectCommand({ Bucket: bucket, Key: safeObjectKey(key) }));
      if (typeof result.ContentLength !== "number") throw new Error("Object storage did not return the object size.");
      return { size: result.ContentLength, sha256: result.Metadata?.sha256 ?? null };
    },
    async delete(key) {
      await client().send(new DeleteObjectCommand({ Bucket: bucket, Key: safeObjectKey(key) }));
    },
    async exists(key) {
      try {
        await client().send(new HeadObjectCommand({ Bucket: bucket, Key: safeObjectKey(key) }));
        return true;
      } catch (error) {
        if (isMissingObject(error)) return false;
        throw error;
      }
    },
  };
}

let selected: AssetStorage | undefined;
export function getAssetStorage() {
  if (!selected) selected = getStorageBackend() === "s3" ? s3Storage() : localStorage();
  return selected;
}

export function assetStorageKey(ownerId: string, universeId: string, type: StoredAssetType, id: string) {
  const directory = type === "image" ? "images" : type === "audio" ? "audio" : "videos";
  return validateKey(`${ownerId}/${universeId}/${directory}/${id}`);
}

export async function copyLocalAssetToS3(
  sourcePath: string, key: string, expectedBytes: number, expectedSha256: string,
) {
  const source = resolve(sourcePath);
  if (await realpath(source) !== source) throw new Error("Local migration source is not a regular path.");
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== expectedBytes) throw new Error("Local migration source does not match metadata.");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(source)) hash.update(chunk);
  if (hash.digest("hex") !== expectedSha256) throw new Error("Local migration source checksum did not match.");
  await getAssetStorage().put(key, createReadStream(source), expectedBytes, expectedSha256);
}

export async function verifyStoredAsset(key: string, expectedBytes: number, expectedSha256: string) {
  const metadata = await getAssetStorage().stat(key);
  if (metadata.size !== expectedBytes || (metadata.sha256 && metadata.sha256 !== expectedSha256)) {
    throw new Error("Object storage metadata does not match the local asset.");
  }
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of await getAssetStorage().get(key)) {
    size += chunk.length;
    hash.update(chunk);
  }
  if (size !== expectedBytes || hash.digest("hex") !== expectedSha256) throw new Error("Object storage checksum failed.");
}
