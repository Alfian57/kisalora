import { constants, createReadStream, createWriteStream } from "node:fs";
import { access, copyFile, link, lstat, mkdir, open, readdir, realpath, rm, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { getS3StorageConfig, getScratchDir, getStorageBackend, getStorageRoot } from "@/lib/config";
import type { StoredAssetType } from "./storage";

export type StorageBackendKind = "local" | "s3";

export type ListedStorageObject = {
  key: string;
  size: number;
  lastModified: Date | null;
};

export type MaterializedFile = {
  path: string;
  ephemeral: boolean;
  cleanup: () => Promise<void>;
};

export type AssetStorage = {
  readonly backend: StorageBackendKind;
  put(key: string, source: Readable, size: number, sha256: string, contentType?: string): Promise<void>;
  putFile(key: string, localPath: string, size: number, sha256: string, contentType?: string): Promise<void>;
  putBuffer(key: string, buffer: Buffer, contentType?: string): Promise<{ size: number; sha256: string }>;
  get(key: string, range?: { start: number; end: number }): Promise<Readable>;
  getWebStream(key: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
  stat(key: string): Promise<{ size: number; sha256: string | null }>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  copy(sourceKey: string, destKey: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  listKeys(prefix: string): AsyncGenerator<ListedStorageObject>;
  checkHealth(): Promise<void>;
  materializeToPath(key: string, targetDir?: string): Promise<MaterializedFile>;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bareUserAssetPattern = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/(images|audio|videos)\/([0-9a-f-]{36})$/i;
const fullUserAssetPattern = /^users\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/(images|audio|videos)\/([0-9a-f-]{36})$/i;
const userAvatarPattern = /^users\/([0-9a-f-]{36})\/avatars\/([0-9a-f-]{36})\.webp$/i;
const templateAssetPattern = /^templates\/([0-9a-f-]{36})\/(images|audio|videos)\/([0-9a-f-]{36})$/i;
const exportArchivePattern = /^exports\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.zip$/i;

const validPrefixes = [
  /^users\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/$/i,
  /^users\/([0-9a-f-]{36})\/$/i,
  /^users\/$/i,
  /^templates\/([0-9a-f-]{36})\/$/i,
  /^templates\/$/i,
  /^exports\/([0-9a-f-]{36})\/$/i,
  /^exports\/$/i,
];

function assertUuid(value: string): string {
  if (!uuidPattern.test(value)) throw new Error("Invalid private media key.");
  return value.toLowerCase();
}

/**
 * Normalizes and validates any canonical storage object key across all 4 namespaces.
 * Accepts legacy bare user-media keys (`owner/universe/type/id`) and canonicalizes them to `users/...`.
 */
export function canonicalObjectKey(rawKey: string): string {
  const bareMatch = bareUserAssetPattern.exec(rawKey);
  if (bareMatch) {
    return `users/${assertUuid(bareMatch[1]!)}/${assertUuid(bareMatch[2]!)}/${bareMatch[3]!.toLowerCase()}/${assertUuid(bareMatch[4]!)}`;
  }
  const userMatch = fullUserAssetPattern.exec(rawKey);
  if (userMatch) {
    return `users/${assertUuid(userMatch[1]!)}/${assertUuid(userMatch[2]!)}/${userMatch[3]!.toLowerCase()}/${assertUuid(userMatch[4]!)}`;
  }
  const avatarMatch = userAvatarPattern.exec(rawKey);
  if (avatarMatch) {
    return `users/${assertUuid(avatarMatch[1]!)}/avatars/${assertUuid(avatarMatch[2]!)}.webp`;
  }
  const tplMatch = templateAssetPattern.exec(rawKey);
  if (tplMatch) {
    return `templates/${assertUuid(tplMatch[1]!)}/${tplMatch[2]!.toLowerCase()}/${assertUuid(tplMatch[3]!)}`;
  }
  const expMatch = exportArchivePattern.exec(rawKey);
  if (expMatch) {
    return `exports/${assertUuid(expMatch[1]!)}/${assertUuid(expMatch[2]!)}.zip`;
  }
  throw new Error("Invalid private media key.");
}

export function validateStoragePrefix(prefix: string): string {
  for (const pattern of validPrefixes) {
    const match = pattern.exec(prefix);
    if (match) {
      if (match.slice(1).every((segment) => uuidPattern.test(segment))) {
        return prefix.toLowerCase();
      }
    }
  }
  throw new Error("Invalid private storage prefix.");
}

export function assetStorageKey(ownerId: string, universeId: string, type: StoredAssetType, id: string) {
  const directory = type === "image" ? "images" : type === "audio" ? "audio" : "videos";
  return `${assertUuid(ownerId)}/${assertUuid(universeId)}/${directory}/${assertUuid(id)}`;
}

export function userMediaObjectKey(ownerId: string, universeId: string, type: StoredAssetType, id: string) {
  return canonicalObjectKey(assetStorageKey(ownerId, universeId, type, id));
}

export function userAvatarObjectKey(userId: string, avatarId: string) {
  return canonicalObjectKey(`users/${assertUuid(userId)}/avatars/${assertUuid(avatarId)}.webp`);
}

export function templateAssetObjectKey(templateId: string, type: StoredAssetType, assetId: string) {
  const directory = type === "image" ? "images" : type === "audio" ? "audio" : "videos";
  return canonicalObjectKey(`templates/${assertUuid(templateId)}/${directory}/${assertUuid(assetId)}`);
}

export function exportArchiveObjectKey(ownerId: string, exportJobId: string) {
  return canonicalObjectKey(`exports/${assertUuid(ownerId)}/${assertUuid(exportJobId)}.zip`);
}

function readableToWebStream(
  readable: Readable,
  onClose?: () => Promise<void>,
): ReadableStream<Uint8Array> {
  const iterator = readable[Symbol.asyncIterator]();
  let closed = false;
  const finish = async () => {
    if (closed) return;
    closed = true;
    await onClose?.().catch(() => undefined);
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) {
          await finish();
          controller.close();
          return;
        }
        const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value as Uint8Array);
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      } catch (error) {
        await finish();
        controller.error(error);
      }
    },
    async cancel() {
      readable.destroy();
      await finish();
    },
  });
}

async function safeLocalDirectory(targetPath: string, create: boolean) {
  const rootPath = getStorageRoot();
  if (create) {
    await mkdir(rootPath, { recursive: true, mode: 0o750 });
  }
  const root = await realpath(rootPath);
  const target = resolve(targetPath);
  const subpath = relative(root, target);
  if (subpath === "") return root;
  if (subpath.startsWith(`..${sep}`) || subpath === ".." || resolve(root, subpath) !== target) {
    throw new Error("Private media path escaped the configured storage root.");
  }
  let current = root;
  for (const segment of subpath.split(sep)) {
    current = join(/*turbopackIgnore: true*/ current, segment);
    if (create) {
      await mkdir(current, { recursive: false, mode: 0o750 }).catch((error: unknown) => {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      });
    }
    if (await realpath(/*turbopackIgnore: true*/ current) !== current) {
      throw new Error("Unexpected media directory.");
    }
  }
  return current;
}

async function localFilePath(canonicalKey: string, createParent = false): Promise<string> {
  const segments = canonicalKey.split("/");
  const folder = await safeLocalDirectory(join(getStorageRoot(), ...segments.slice(0, -1)), createParent);
  const filePath = join(/*turbopackIgnore: true*/ folder, segments.at(-1)!);
  if (!createParent) {
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink() || await realpath(filePath) !== filePath) {
      throw new Error("Private media is not a regular file.");
    }
  }
  return filePath;
}

async function openLocalRegularFile(canonicalKey: string) {
  const segments = canonicalKey.split("/");
  const folder = await safeLocalDirectory(join(getStorageRoot(), ...segments.slice(0, -1)), false);
  const filePath = join(/*turbopackIgnore: true*/ folder, segments.at(-1)!);
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ELOOP") {
      throw new Error("Private media is not a regular file.");
    }
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error("Private media is not a regular file.");
    return { handle, info, filePath };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function* walkLocalDir(rootDir: string, prefixDir: string): AsyncGenerator<ListedStorageObject> {
  let entries;
  try {
    entries = await readdir(prefixDir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = join(/*turbopackIgnore: true*/ prefixDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      yield* walkLocalDir(rootDir, fullPath);
    } else if (entry.isFile()) {
      const info = await stat(fullPath).catch(() => null);
      if (!info) continue;
      const rel = relative(rootDir, fullPath).split(sep).join("/");
      yield { key: rel, size: info.size, lastModified: info.mtime };
    }
  }
}

function localStorageBackend(): AssetStorage {
  return {
    backend: "local",
    async put(key, source, size, sha256) {
      const canonical = canonicalObjectKey(key);
      const segments = canonical.split("/");
      const folder = await safeLocalDirectory(join(getStorageRoot(), ...segments.slice(0, -1)), true);
      const target = join(/*turbopackIgnore: true*/ folder, segments.at(-1)!);
      const temporary = join(/*turbopackIgnore: true*/ folder, `.${segments.at(-1)!}.${randomUUID()}.partial`);
      let bytes = 0;
      const digest = createHash("sha256");
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > size) {
            callback(new Error("Private media exceeded declared size."));
            return;
          }
          digest.update(chunk);
          callback(null, chunk);
        },
      });
      try {
        await pipeline(source, meter, createWriteStream(temporary, { flags: "wx", mode: 0o640 }));
        if (bytes !== size || digest.digest("hex") !== sha256) {
          throw new Error("Private media checksum did not match.");
        }
        await link(temporary, target);
        await rm(temporary, { force: true });
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    },
    async putFile(key, localPath, size, sha256) {
      const canonical = canonicalObjectKey(key);
      const target = await localFilePath(canonical, true);
      try {
        await link(localPath, target);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EEXIST") {
          const existing = await this.stat(canonical);
          if (existing.size === size && existing.sha256 === sha256) return;
          throw new Error("Recovered output does not match the expected media file.");
        }
        if (error instanceof Error && "code" in error && error.code === "EXDEV") {
          await this.put(canonical, createReadStream(localPath), size, sha256);
          return;
        }
        throw error;
      }
    },
    async putBuffer(key, buffer) {
      const sha256 = createHash("sha256").update(buffer).digest("hex");
      await this.put(key, Readable.from([buffer]), buffer.byteLength, sha256);
      return { size: buffer.byteLength, sha256 };
    },
    async get(key, range) {
      const { handle } = await openLocalRegularFile(canonicalObjectKey(key));
      try {
        return handle.createReadStream(range);
      } catch (error) {
        await handle.close().catch(() => undefined);
        throw error;
      }
    },
    async getWebStream(key, range) {
      const { handle } = await openLocalRegularFile(canonicalObjectKey(key));
      try {
        const readable = handle.createReadStream({ ...range, autoClose: false });
        return readableToWebStream(readable, () => handle.close().catch(() => undefined));
      } catch (error) {
        await handle.close().catch(() => undefined);
        throw error;
      }
    },
    async stat(key) {
      const { handle, info } = await openLocalRegularFile(canonicalObjectKey(key));
      try {
        const hash = createHash("sha256");
        for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
        return { size: info.size, sha256: hash.digest("hex") };
      } finally {
        await handle.close().catch(() => undefined);
      }
    },
    async delete(key) {
      const canonical = canonicalObjectKey(key);
      const path = await localFilePath(canonical, false).catch((error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (path) await rm(path, { force: true });
    },
    async deletePrefix(prefix) {
      const valid = validateStoragePrefix(prefix);
      const segments = valid.replace(/\/$/, "").split("/");
      let dir: string;
      try {
        dir = await safeLocalDirectory(join(getStorageRoot(), ...segments), false);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return 0;
        throw error;
      }
      let removed = 0;
      const root = await realpath(getStorageRoot());
      for await (const item of walkLocalDir(root, dir)) {
        if (item.key) removed += 1;
      }
      await rm(dir, { recursive: true, force: true });
      return removed;
    },
    async copy(sourceKey, destKey) {
      const srcPath = await localFilePath(canonicalObjectKey(sourceKey), false);
      const dstPath = await localFilePath(canonicalObjectKey(destKey), true);
      await copyFile(srcPath, dstPath, constants.COPYFILE_EXCL);
    },
    async exists(key) {
      try {
        await localFilePath(canonicalObjectKey(key), false);
        return true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
        throw error;
      }
    },
    async *listKeys(prefix) {
      const valid = validateStoragePrefix(prefix);
      const segments = valid.replace(/\/$/, "").split("/");
      let root: string;
      let dir: string;
      try {
        root = await realpath(getStorageRoot());
        dir = await safeLocalDirectory(join(getStorageRoot(), ...segments), false);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
        throw error;
      }
      yield* walkLocalDir(root, dir);
    },
    async checkHealth() {
      await access(getStorageRoot(), constants.R_OK | constants.W_OK | constants.X_OK);
    },
    async materializeToPath(key) {
      const filePath = await localFilePath(canonicalObjectKey(key), false);
      return {
        path: filePath,
        ephemeral: false,
        cleanup: async () => undefined,
      };
    },
  };
}

let cachedS3: { signature: string; client: S3Client; singleAttemptClient: S3Client } | undefined;

function getS3Clients(config: ReturnType<typeof getS3StorageConfig>): { client: S3Client; singleAttemptClient: S3Client } {
  const signature = JSON.stringify([
    config.endpoint ?? "",
    config.region,
    config.bucket,
    config.accessKeyId,
    config.secretAccessKey,
    config.forcePathStyle,
  ]);
  if (!cachedS3 || cachedS3.signature !== signature) {
    const sharedOptions = {
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED" as const,
      responseChecksumValidation: "WHEN_REQUIRED" as const,
      requestHandler: {
        connectionTimeout: 10_000,
        socketTimeout: 60_000,
        requestTimeout: 120_000,
        throwOnRequestTimeout: true,
      },
    };
    cachedS3 = {
      signature,
      client: new S3Client({ ...sharedOptions, maxAttempts: 3 }),
      // Non-rewindable streams must never be blindly retried by the SDK.
      singleAttemptClient: new S3Client({ ...sharedOptions, maxAttempts: 1 }),
    };
  }
  return { client: cachedS3.client, singleAttemptClient: cachedS3.singleAttemptClient };
}

function isMissingObject(error: unknown) {
  return Boolean(
    error && typeof error === "object"
    && (
      ("name" in error && ["NotFound", "NoSuchKey", "NotFoundException"].includes(String(error.name)))
      || (
        "$metadata" in error
        && Boolean(error.$metadata && typeof error.$metadata === "object"
          && "httpStatusCode" in error.$metadata && error.$metadata.httpStatusCode === 404)
      )
    ),
  );
}

function s3StorageBackend(): AssetStorage {
  const config = getS3StorageConfig();
  const { client: s3, singleAttemptClient: s3Single } = getS3Clients(config);
  const { bucket } = config;

  return {
    backend: "s3",
    async put(key, source, size, sha256, contentType) {
      const canonical = canonicalObjectKey(key);
      await s3Single.send(new PutObjectCommand({
        Bucket: bucket,
        Key: canonical,
        Body: source,
        ContentLength: size,
        ...(contentType ? { ContentType: contentType } : {}),
        Metadata: { sha256 },
      }));
    },
    async putFile(key, localPath, size, sha256, contentType) {
      const canonical = canonicalObjectKey(key);
      let lastError: unknown;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const stream = createReadStream(localPath);
        try {
          await s3Single.send(new PutObjectCommand({
            Bucket: bucket,
            Key: canonical,
            Body: stream,
            ContentLength: size,
            ...(contentType ? { ContentType: contentType } : {}),
            Metadata: { sha256 },
          }));
          return;
        } catch (error) {
          stream.destroy();
          lastError = error;
          if (attempt < 3) {
            await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 150));
          }
        }
      }
      throw lastError;
    },
    async putBuffer(key, buffer, contentType) {
      const sha256 = createHash("sha256").update(buffer).digest("hex");
      const canonical = canonicalObjectKey(key);
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: canonical,
        Body: buffer,
        ContentLength: buffer.byteLength,
        ...(contentType ? { ContentType: contentType } : {}),
        Metadata: { sha256 },
      }));
      return { size: buffer.byteLength, sha256 };
    },
    async get(key, range) {
      const canonical = canonicalObjectKey(key);
      const result = await s3.send(new GetObjectCommand({
        Bucket: bucket,
        Key: canonical,
        ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
      }));
      if (!result.Body) throw new Error("Object storage returned an empty media body.");
      if (result.Body instanceof Readable) return result.Body;
      if (typeof (result.Body as { transformToWebStream?: unknown }).transformToWebStream === "function") {
        const webStream = (result.Body as { transformToWebStream: () => ReadableStream<Uint8Array> }).transformToWebStream();
        return Readable.fromWeb(webStream as unknown as Parameters<typeof Readable.fromWeb>[0]);
      }
      return result.Body as unknown as Readable;
    },
    async getWebStream(key, range) {
      return readableToWebStream(await this.get(key, range));
    },
    async stat(key) {
      const result = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: canonicalObjectKey(key) }));
      if (typeof result.ContentLength !== "number") throw new Error("Object storage did not return the object size.");
      return { size: result.ContentLength, sha256: result.Metadata?.sha256 ?? null };
    },
    async delete(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: canonicalObjectKey(key) }));
    },
    async deletePrefix(prefix) {
      const valid = validateStoragePrefix(prefix);
      let continuationToken: string | undefined;
      let deleted = 0;
      for (;;) {
        const page = await s3.send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: valid,
          ContinuationToken: continuationToken,
          MaxKeys: 1000,
        }));
        const keys = (page.Contents ?? [])
          .map((item) => item.Key)
          .filter((k): k is string => Boolean(k));
        if (keys.length > 0) {
          const delResult = await s3.send(new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
          }));
          const errors = delResult.Errors ?? [];
          deleted += keys.length - errors.length;
          if (errors.length > 0) {
            const sample = errors
              .slice(0, 5)
              .map((err) => `${err.Key ?? "?"}:${err.Code ?? "ERR"}`)
              .join(", ");
            throw new Error(`Object storage deletePrefix failed for ${errors.length} object(s): ${sample}`);
          }
        }
        if (!page.IsTruncated || !page.NextContinuationToken) break;
        continuationToken = page.NextContinuationToken;
      }
      return deleted;
    },
    async copy(sourceKey, destKey) {
      const src = canonicalObjectKey(sourceKey);
      const dst = canonicalObjectKey(destKey);
      const encodedCopySource = `${encodeURIComponent(bucket)}/${src.split("/").map(encodeURIComponent).join("/")}`;
      await s3.send(new CopyObjectCommand({
        Bucket: bucket,
        CopySource: encodedCopySource,
        Key: dst,
      }));
    },
    async exists(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: canonicalObjectKey(key) }));
        return true;
      } catch (error) {
        if (isMissingObject(error)) return false;
        throw error;
      }
    },
    async *listKeys(prefix) {
      const valid = validateStoragePrefix(prefix);
      let continuationToken: string | undefined;
      for (;;) {
        const page = await s3.send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: valid,
          ContinuationToken: continuationToken,
          MaxKeys: 1000,
        }));
        for (const item of page.Contents ?? []) {
          if (!item.Key) continue;
          yield {
            key: item.Key,
            size: item.Size ?? 0,
            lastModified: item.LastModified ?? null,
          };
        }
        if (!page.IsTruncated || !page.NextContinuationToken) break;
        continuationToken = page.NextContinuationToken;
      }
    },
    async checkHealth() {
      const scratch = getScratchDir();
      await mkdir(scratch, { recursive: true, mode: 0o750 });
      await access(scratch, constants.R_OK | constants.W_OK | constants.X_OK);
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    },
    async materializeToPath(key, targetDir) {
      const canonical = canonicalObjectKey(key);
      const dir = targetDir ?? getScratchDir();
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const filePath = join(/*turbopackIgnore: true*/ dir, `s3-mat-${randomUUID()}`);
      try {
        const source = await this.get(canonical);
        await pipeline(source, createWriteStream(filePath, { flags: "wx", mode: 0o600 }));
      } catch (error) {
        await rm(filePath, { force: true }).catch(() => undefined);
        throw error;
      }
      return {
        path: filePath,
        ephemeral: true,
        cleanup: async () => {
          await rm(filePath, { force: true }).catch(() => undefined);
        },
      };
    },
  };
}

/**
 * Returns the strictly active storage backend (`local` OR `s3`).
 * Strict mutual exclusivity: `local` never touches S3; `s3` never reads/writes persistent files in STORAGE_ROOT.
 */
export function getAssetStorage(): AssetStorage {
  return getStorageBackend() === "s3" ? s3StorageBackend() : localStorageBackend();
}

export function resetAssetStorageCache(): void {
  cachedS3 = undefined;
}

export const assertObjectKey = canonicalObjectKey;

export async function copyLocalAssetToS3(
  sourcePath: string, key: string, expectedBytes: number, expectedSha256: string,
) {
  const source = resolve(sourcePath);
  if (await realpath(source) !== source) throw new Error("Local migration source is not a regular path.");
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== expectedBytes) {
    throw new Error("Local migration source does not match metadata.");
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(source)) hash.update(chunk);
  if (hash.digest("hex") !== expectedSha256) throw new Error("Local migration source checksum did not match.");
  await getAssetStorage().putFile(key, source, expectedBytes, expectedSha256);
}

export async function verifyStoredAsset(key: string, expectedBytes: number, expectedSha256: string) {
  const storage = getAssetStorage();
  const metadata = await storage.stat(key);
  if (metadata.size !== expectedBytes || (metadata.sha256 && metadata.sha256 !== expectedSha256)) {
    throw new Error("Object storage metadata does not match the local asset.");
  }
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of await storage.get(key)) {
    size += chunk.length;
    hash.update(chunk);
  }
  if (size !== expectedBytes || hash.digest("hex") !== expectedSha256) {
    throw new Error("Object storage checksum failed.");
  }
}
