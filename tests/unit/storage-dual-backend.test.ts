import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertObjectKey,
  exportArchiveObjectKey,
  getAssetStorage,
  resetAssetStorageCache,
  templateAssetObjectKey,
  userAvatarObjectKey,
  userMediaObjectKey,
} from "@/modules/asset/storage-adapter";
import { readZipArchive, sanitizeZipEntryPath } from "@/modules/export/zip-reader";

async function buildZipBuffer(entries: Array<{ name: string; content: Buffer; compress?: boolean }>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new ZipFile();
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
    for (const entry of entries) {
      zip.addBuffer(entry.content, entry.name, { compress: entry.compress ?? true });
    }
    zip.end();
  });
}

describe("Dual Storage Adapter (strict local/S3 key safety & local backend isolation)", () => {
  let localRoot: string;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    localRoot = await mkdtemp(join(tmpdir(), "kisalora-unit-storage-"));
    process.env.STORAGE_BACKEND = "local";
    process.env.STORAGE_ROOT = localRoot;
    delete process.env.S3_BUCKET;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_ENDPOINT;
    resetAssetStorageCache();
  });

  afterEach(async () => {
    process.env = { ...savedEnv };
    resetAssetStorageCache();
    await rm(localRoot, { recursive: true, force: true });
  });

  it("operates in local mode without ANY S3 env vars configured", async () => {
    const storage = getAssetStorage();
    expect(storage.backend).toBe("local");

    const owner = "11111111-1111-4111-8111-111111111111";
    const universe = "22222222-2222-4222-8222-222222222222";
    const assetId = "33333333-3333-4333-8333-333333333333";
    const key = userMediaObjectKey(owner, universe, "image", assetId);

    await storage.putBuffer(key, Buffer.from("hello-local-storage"), "image/png");
    expect(await storage.exists(key)).toBe(true);
    const info = await storage.stat(key);
    expect(info?.size).toBe(19);

    const stream = await storage.get(key, { start: 0, end: 4 });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
    expect(Buffer.concat(chunks).toString("utf8")).toBe("hello");

    const tplKey = templateAssetObjectKey("44444444-4444-4444-8444-444444444444", "image", assetId);
    await storage.copy(key, tplKey);
    expect(await storage.exists(tplKey)).toBe(true);

    const listed: string[] = [];
    for await (const item of storage.listKeys(`users/${owner}/`)) {
      listed.push(item.key);
    }
    expect(listed).toEqual([key]);

    const mat = await storage.materializeToPath(key);
    expect((await stat(mat.path)).size).toBe(19);
    await mat.cleanup();
    // Cleanup in local mode must NEVER delete the original file!
    expect(await storage.exists(key)).toBe(true);

    const deleted = await storage.deletePrefix(`users/${owner}/`);
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await storage.exists(key)).toBe(false);
  });

  it("validates canonical object keys and rejects path traversal", () => {
    const uid = "11111111-1111-4111-8111-111111111111";
    const univ = "22222222-2222-4222-8222-222222222222";
    const aid = "33333333-3333-4333-8333-333333333333";
    expect(assertObjectKey(userMediaObjectKey(uid, univ, "video", aid))).toContain(`users/${uid}/${univ}/videos/${aid}`);
    expect(assertObjectKey(userAvatarObjectKey(uid, aid))).toBe(`users/${uid}/avatars/${aid}.webp`);
    expect(assertObjectKey(exportArchiveObjectKey(uid, aid))).toBe(`exports/${uid}/${aid}.zip`);

    expect(() => assertObjectKey("../etc/passwd")).toThrow();
    expect(() => assertObjectKey("users/../secret")).toThrow();
    expect(() => assertObjectKey("/absolute/path")).toThrow();
    expect(() => assertObjectKey("unknown-namespace/file.txt")).toThrow();
  });

  it("refuses to create S3 client without required S3 credentials when STORAGE_BACKEND=s3", async () => {
    process.env.STORAGE_BACKEND = "s3";
    delete process.env.S3_BUCKET;
    resetAssetStorageCache();
    expect(() => getAssetStorage()).toThrow(/S3_BUCKET/i);
    // Verify localRoot was never written to
    expect(await readdir(localRoot)).toEqual([]);
  });
});

describe("Zero-dependency ZIP reader security guards", () => {
  it("extracts stored and deflated ZIP entries cleanly", async () => {
    const buf = await buildZipBuffer([
      { name: "manifest.json", content: Buffer.from(JSON.stringify({ schemaVersion: 1 })), compress: true },
      { name: "media/sample.bin", content: Buffer.from("raw-bytes-123"), compress: false },
    ]);
    const entries = readZipArchive(buf);
    expect(entries.size).toBe(2);
    expect(entries.get("manifest.json")?.data.toString("utf8")).toBe('{"schemaVersion":1}');
    expect(entries.get("media/sample.bin")?.data.toString("utf8")).toBe("raw-bytes-123");
  });

  it("blocks zip-slip traversal paths, absolute paths, drive letters, and null bytes", () => {
    expect(() => sanitizeZipEntryPath("../evil.txt")).toThrow();
    expect(() => sanitizeZipEntryPath("media/../../etc/passwd")).toThrow();
    expect(() => sanitizeZipEntryPath("/etc/passwd")).toThrow();
    expect(() => sanitizeZipEntryPath("C:\\Windows\\system.ini")).toThrow();
    expect(() => sanitizeZipEntryPath("good\0evil.txt")).toThrow();
    expect(sanitizeZipEntryPath("media/hero.png")).toBe("media/hero.png");
  });

  it("rejects zip-bomb archives exceeding max compression ratio", async () => {
    // 2 MB of zeroes compresses to ~2 KB (> 500:1 ratio)
    const bombPayload = Buffer.alloc(2 * 1024 * 1024, 0);
    const buf = await buildZipBuffer([{ name: "bomb.bin", content: bombPayload, compress: true }]);
    expect(() => readZipArchive(buf)).toThrow(/zip-bomb|compression ratio/i);
  });
});
