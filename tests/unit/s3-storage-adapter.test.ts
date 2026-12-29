import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s3Mock = vi.hoisted(() => ({
  send: vi.fn(),
  configs: [] as Array<Record<string, unknown>>,
}));

vi.mock("@aws-sdk/client-s3", () => {
  class MockS3Client {
    constructor(config: Record<string, unknown>) {
      s3Mock.configs.push(config);
    }
    send(command: unknown) {
      return s3Mock.send(command);
    }
  }
  const makeCmd = (name: string) =>
    class {
      readonly __cmd = name;
      readonly input: Record<string, unknown>;
      constructor(input: Record<string, unknown>) {
        this.input = input;
      }
    };
  return {
    S3Client: MockS3Client,
    PutObjectCommand: makeCmd("PutObject"),
    GetObjectCommand: makeCmd("GetObject"),
    HeadObjectCommand: makeCmd("HeadObject"),
    DeleteObjectCommand: makeCmd("DeleteObject"),
    DeleteObjectsCommand: makeCmd("DeleteObjects"),
    ListObjectsV2Command: makeCmd("ListObjectsV2"),
    CopyObjectCommand: makeCmd("CopyObject"),
  };
});

import { resetAssetStorageCache, getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";

const UUID_USER = "11111111-1111-4111-8111-111111111111";
const UUID_UNI = "22222222-2222-4222-8222-222222222222";
const UUID_ASSET_1 = "33333333-3333-4333-8333-333333333333";
const UUID_ASSET_2 = "44444444-4444-4444-8444-444444444444";
const KEY_1 = userMediaObjectKey(UUID_USER, UUID_UNI, "image", UUID_ASSET_1);
const KEY_2 = userMediaObjectKey(UUID_USER, UUID_UNI, "image", UUID_ASSET_2);
const PREFIX = `users/${UUID_USER}/`;

describe("S3 storage adapter contract & resilience (TEST-P1-10, BUG-051b)", () => {
  const envBackup: Record<string, string | undefined> = {};
  const keys = [
    "STORAGE_BACKEND",
    "S3_BUCKET",
    "S3_REGION",
    "S3_ENDPOINT",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "SCRATCH_DIR",
  ];

  beforeEach(() => {
    for (const k of keys) envBackup[k] = process.env[k];
    process.env.STORAGE_BACKEND = "s3";
    process.env.S3_BUCKET = "kisalora-test-bucket";
    process.env.S3_REGION = "us-east-1";
    process.env.S3_ENDPOINT = "https://s3.example.test";
    process.env.S3_ACCESS_KEY_ID = "AKIAEXAMPLE";
    process.env.S3_SECRET_ACCESS_KEY = "SECRETEXAMPLE";
    s3Mock.send.mockReset();
    s3Mock.configs.length = 0;
    resetAssetStorageCache();
  });

  afterEach(() => {
    for (const k of keys) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
    resetAssetStorageCache();
  });

  it("configures a single-attempt client for streaming putFile retries and handles putBuffer/stat/exists/get", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-s3-unit-"));
    process.env.SCRATCH_DIR = dir;
    try {
      const adapter = getAssetStorage();
      // First client is default, second is single-attempt client for non-rewindable streams
      expect(s3Mock.configs.length).toBeGreaterThanOrEqual(2);
      expect(s3Mock.configs.some((c) => c.maxAttempts === 1)).toBe(true);

      // putBuffer computes sha256 and returns size
      s3Mock.send.mockResolvedValueOnce({});
      const putRes = await adapter.putBuffer(KEY_1, Buffer.from("hello"), "text/plain");
      expect(putRes.size).toBe(5);
      expect(putRes.sha256).toHaveLength(64);

      // putFile retries with a fresh Readable on transient failure
      const localPath = join(dir, "upload.bin");
      await writeFile(localPath, Buffer.from("stream-body"));
      s3Mock.send.mockRejectedValueOnce(new Error("reset")).mockResolvedValueOnce({});
      await adapter.putFile(KEY_2, localPath, 11, putRes.sha256, "application/octet-stream");
      expect(s3Mock.send).toHaveBeenCalledTimes(3);

      // stat
      s3Mock.send.mockResolvedValueOnce({ ContentLength: 42, Metadata: { sha256: "abc" } });
      expect(await adapter.stat(KEY_1)).toEqual({ size: 42, sha256: "abc" });

      // exists: 200 -> true, 404 -> false, 500 -> throws
      s3Mock.send.mockResolvedValueOnce({});
      expect(await adapter.exists(KEY_1)).toBe(true);
      s3Mock.send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 }, name: "NotFound" });
      expect(await adapter.exists(KEY_2)).toBe(false);
      s3Mock.send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 500 }, name: "InternalError" });
      await expect(adapter.exists(KEY_1)).rejects.toThrow();

      // get with byte range
      s3Mock.send.mockResolvedValueOnce({ Body: Readable.from([Buffer.from("hel")]) });
      const stream = await adapter.get(KEY_1, { start: 0, end: 2 });
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
      expect(Buffer.concat(chunks).toString("utf8")).toBe("hel");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("paginates listKeys, rejects traversal keys, and surfaces DeleteObjects Errors (BUG-051b)", async () => {
    const adapter = getAssetStorage();
    await expect(adapter.stat("../escape")).rejects.toThrow();
    await expect(adapter.deletePrefix("../escape/")).rejects.toThrow();

    // listKeys across 2 pages
    s3Mock.send
      .mockResolvedValueOnce({
        Contents: [{ Key: KEY_1, Size: 10 }],
        IsTruncated: true,
        NextContinuationToken: "tok-1",
      })
      .mockResolvedValueOnce({
        Contents: [{ Key: KEY_2, Size: 20 }],
        IsTruncated: false,
      });
    const listed: string[] = [];
    for await (const item of adapter.listKeys(PREFIX)) listed.push(item.key);
    expect(listed).toEqual([KEY_1, KEY_2]);

    // deletePrefix throws when DeleteObjects reports partial Errors
    s3Mock.send
      .mockResolvedValueOnce({ Contents: [{ Key: KEY_1 }, { Key: KEY_2 }], IsTruncated: false })
      .mockResolvedValueOnce({ Errors: [{ Key: KEY_2, Code: "AccessDenied" }] });
    await expect(adapter.deletePrefix(PREFIX)).rejects.toThrow(/deletePrefix failed for 1 object/i);
  });
});
