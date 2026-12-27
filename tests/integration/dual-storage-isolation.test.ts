import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { storedImages } from "@/db/schema";
import { uploadUserAvatar, serveUserAvatar } from "@/modules/asset/avatar";
import { runStorageHousekeeping } from "@/modules/asset/housekeeping";
import {
  commitAssetBuffer,
  materializeAsset,
  removeUniverseStorage,
} from "@/modules/asset/storage";
import {
  getAssetStorage,
  resetAssetStorageCache,
  userMediaObjectKey,
} from "@/modules/asset/storage-adapter";
import { enqueueExportJob, openExportJobDownload, processNextExportJob } from "@/modules/export/jobs";
import { fixture, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

function startMockS3Server() {
  const objects = new Map<string, { body: Buffer; contentType: string; lastModified: Date }>();
  let requestCount = 0;

  const readBody = (req: IncomingMessage) =>
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    requestCount += 1;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    // Path style: /<bucket>/<key...>
    const pathParts = url.pathname.replace(/^\/+/, "").split("/");
    const bucket = pathParts[0] ?? "";
    const key = pathParts.slice(1).map(decodeURIComponent).join("/");

    if (!bucket) {
      res.writeHead(404).end();
      return;
    }

    // HeadBucket
    if (req.method === "HEAD" && !key) {
      res.writeHead(200).end();
      return;
    }

    // ListObjectsV2
    if (req.method === "GET" && !key && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const matching = [...objects.entries()].filter(([k]) => k.startsWith(prefix));
      const xmlItems = matching
        .map(
          ([k, v]) =>
            `<Contents><Key>${k}</Key><Size>${v.body.length}</Size><LastModified>${v.lastModified.toISOString()}</LastModified></Contents>`,
        )
        .join("");
      const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><IsTruncated>false</IsTruncated>${xmlItems}</ListBucketResult>`;
      res.writeHead(200, { "content-type": "application/xml" }).end(xml);
      return;
    }

    // Batch DeleteObjects (POST /<bucket>?delete)
    if (req.method === "POST" && !key && url.searchParams.has("delete")) {
      const raw = (await readBody(req)).toString("utf8");
      const matches = [...raw.matchAll(/<Key>([^<]+)<\/Key>/g)];
      const deletedXml: string[] = [];
      for (const m of matches) {
        const targetKey = m[1]!;
        objects.delete(targetKey);
        deletedXml.push(`<Deleted><Key>${targetKey}</Key></Deleted>`);
      }
      res
        .writeHead(200, { "content-type": "application/xml" })
        .end(`<?xml version="1.0" encoding="UTF-8"?><DeleteResult>${deletedXml.join("")}</DeleteResult>`);
      return;
    }

    // CopyObject (PUT with x-amz-copy-source)
    if (req.method === "PUT" && key && req.headers["x-amz-copy-source"]) {
      const srcHeader = decodeURIComponent(String(req.headers["x-amz-copy-source"])).replace(/^\/+/, "");
      const srcKey = srcHeader.slice(srcHeader.indexOf("/") + 1);
      const src = objects.get(srcKey);
      if (!src) {
        res.writeHead(404).end();
        return;
      }
      objects.set(key, {
        body: Buffer.from(src.body),
        contentType: src.contentType,
        lastModified: new Date(),
      });
      res
        .writeHead(200, { "content-type": "application/xml" })
        .end(`<CopyObjectResult><LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`);
      return;
    }

    // PutObject
    if (req.method === "PUT" && key) {
      const body = await readBody(req);
      objects.set(key, {
        body,
        contentType: String(req.headers["content-type"] ?? "application/octet-stream"),
        lastModified: new Date(),
      });
      res.writeHead(200, { etag: '"mock-etag"' }).end();
      return;
    }

    // HeadObject
    if (req.method === "HEAD" && key) {
      const item = objects.get(key);
      if (!item) {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, {
          "content-length": String(item.body.length),
          "content-type": item.contentType,
          "last-modified": item.lastModified.toUTCString(),
        })
        .end();
      return;
    }

    // GetObject (supports Range)
    if (req.method === "GET" && key) {
      const item = objects.get(key);
      if (!item) {
        res.writeHead(404).end();
        return;
      }
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Number(m[2]) : item.body.length - 1;
          const slice = item.body.subarray(start, end + 1);
          res
            .writeHead(206, {
              "content-type": item.contentType,
              "content-length": String(slice.length),
              "content-range": `bytes ${start}-${end}/${item.body.length}`,
            })
            .end(slice);
          return;
        }
      }
      res
        .writeHead(200, {
          "content-type": item.contentType,
          "content-length": String(item.body.length),
        })
        .end(item.body);
      return;
    }

    // DeleteObject
    if (req.method === "DELETE" && key) {
      objects.delete(key);
      res.writeHead(204).end();
      return;
    }

    res.writeHead(404).end();
  });

  return {
    objects,
    getRequestCount: () => requestCount,
    resetRequestCount: () => {
      requestCount = 0;
    },
    listen: () =>
      new Promise<string>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          if (!addr || typeof addr === "string") throw new Error("Failed binding mock S3 port");
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

describe("Dual Local vs S3 Storage Strict Mutual Exclusivity Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let s3: ReturnType<typeof startMockS3Server>;
  let s3Endpoint: string;
  let samplePng: Buffer;
  let isolatedScratchDir: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    s3 = startMockS3Server();
    s3Endpoint = await s3.listen();
    isolatedScratchDir = await mkdtemp(join(tmpdir(), "kisalora-s3-scratch-"));
    samplePng = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 80, b: 50 } },
    })
      .png()
      .toBuffer();
  });

  afterAll(async () => {
    resetAssetStorageCache();
    await s3.close();
    await rm(isolatedScratchDir, { recursive: true, force: true });
    await setup.close();
  });

  it("STORAGE_BACKEND=local writes ONLY to STORAGE_ROOT and makes ZERO S3 calls", async () => {
    vi.stubEnv("STORAGE_BACKEND", "local");
    vi.stubEnv("S3_ENDPOINT", s3Endpoint);
    vi.stubEnv("S3_BUCKET", "kisalora-test");
    vi.stubEnv("S3_ACCESS_KEY_ID", "test-key");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "test-secret");
    vi.stubEnv("S3_FORCE_PATH_STYLE", "true");
    resetAssetStorageCache();
    s3.resetRequestCount();

    const { account, project } = await fixture(setup.db);
    const assetId = randomUUID();
    await setup.db.insert(storedImages).values({
      id: assetId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "local.png",
      mime: "image/png",
      bytes: samplePng.length,
      sha256: createHash("sha256").update(samplePng).digest("hex"),
      width: 32,
      height: 32,
      readyAt: new Date(),
      approvedAt: new Date(),
    });

    await commitAssetBuffer(account.id, project.id, "image", assetId, samplePng, "image/png");
    const key = userMediaObjectKey(account.id, project.id, "image", assetId);
    expect(await getAssetStorage().exists(key)).toBe(true);
    expect(await pathExists(join(setup.root, key))).toBe(true);

    // Export job & housekeeping under local
    const exportJob = await enqueueExportJob(setup.db, account.id, {
      kind: "portable_pack",
      universeId: project.id,
      idempotencyKey: `local-exp-${randomUUID()}`,
    });
    expect(await processNextExportJob(setup.db)).toBe(true);
    const downloadRes = await openExportJobDownload(setup.db, account.id, exportJob.id);
    expect(downloadRes.status).toBe(200);
    await downloadRes.arrayBuffer();

    const report = await runStorageHousekeeping(setup.db);
    expect(report.backend).toBe("local");
    expect(report.missingAssets).toBe(0);

    // Strict mutual exclusivity assertion: ZERO S3 HTTP calls occurred!
    expect(s3.getRequestCount()).toBe(0);
    expect(s3.objects.size).toBe(0);
  });

  it("STORAGE_BACKEND=s3 stores ALL assets, avatars & exports ONLY in S3 and writes ZERO permanent files in STORAGE_ROOT", async () => {
    const emptyLocalRoot = await mkdtemp(join(tmpdir(), "kisalora-must-stay-empty-"));
    try {
      vi.stubEnv("STORAGE_BACKEND", "s3");
      vi.stubEnv("STORAGE_ROOT", emptyLocalRoot);
      vi.stubEnv("STORAGE_SCRATCH_DIR", isolatedScratchDir);
      vi.stubEnv("S3_ENDPOINT", s3Endpoint);
      vi.stubEnv("S3_BUCKET", "kisalora-test");
      vi.stubEnv("S3_ACCESS_KEY_ID", "test-key");
      vi.stubEnv("S3_SECRET_ACCESS_KEY", "test-secret");
      vi.stubEnv("S3_FORCE_PATH_STYLE", "true");
      resetAssetStorageCache();
      s3.resetRequestCount();
      s3.objects.clear();

      expect(getAssetStorage().backend).toBe("s3");
      await getAssetStorage().checkHealth();

      const { account, project } = await fixture(setup.db);
      const assetId = randomUUID();
      await setup.db.insert(storedImages).values({
        id: assetId,
        ownerUserId: account.id,
        universeId: project.id,
        assetType: "image",
        originalName: "s3.png",
        mime: "image/png",
        bytes: samplePng.length,
        sha256: createHash("sha256").update(samplePng).digest("hex"),
        width: 32,
        height: 32,
        readyAt: new Date(),
        approvedAt: new Date(),
      });

      // Commit asset to S3
      await commitAssetBuffer(account.id, project.id, "image", assetId, samplePng, "image/png");
      const mediaKey = userMediaObjectKey(account.id, project.id, "image", assetId);
      expect(s3.objects.has(mediaKey)).toBe(true);

      // Materialize from S3 -> ephemeral scratch -> cleanup removes temp file
      const mat = await materializeAsset(account.id, project.id, "image", assetId);
      expect(mat.ephemeral).toBe(true);
      expect(await pathExists(mat.path)).toBe(true);
      await mat.cleanup();
      expect(await pathExists(mat.path)).toBe(false);

      // Upload & serve avatar via S3
      const avatarForm = new FormData();
      avatarForm.append("file", new File([new Uint8Array(samplePng)], "avatar.png", { type: "image/png" }));
      const avatarRequest = new Request("http://127.0.0.1/api/v1/me/avatar", {
        method: "POST",
        body: avatarForm,
      });
      const avatarResult = await uploadUserAvatar(setup.db, account.id, avatarRequest);
      expect(avatarResult.avatarUrl).toContain(account.id);
      const avatarRes = await serveUserAvatar(setup.db, { id: account.id, role: "user" }, account.id);
      expect(avatarRes.status).toBe(200);
      expect((await avatarRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

      // Async ZIP export stored in S3 & downloaded via S3 stream
      const exportJob = await enqueueExportJob(setup.db, account.id, {
        kind: "portable_pack",
        universeId: project.id,
        idempotencyKey: `s3-exp-${randomUUID()}`,
      });
      expect(await processNextExportJob(setup.db)).toBe(true);
      const downloadRes = await openExportJobDownload(setup.db, account.id, exportJob.id);
      expect(downloadRes.status).toBe(200);
      expect(downloadRes.headers.get("x-accel-redirect")).toBeNull();
      const zipBytes = Buffer.from(await downloadRes.arrayBuffer());
      expect(zipBytes.subarray(0, 2).toString("ascii")).toBe("PK");

      // Housekeeping runs cleanly against S3
      const report = await runStorageHousekeeping(setup.db);
      expect(report.backend).toBe("s3");

      // Delete universe storage deletes from S3
      await removeUniverseStorage(account.id, project.id);
      expect(s3.objects.has(mediaKey)).toBe(false);
      await setup.db.delete(storedImages).where(eq(storedImages.id, assetId));

      // STRICT MUTUAL EXCLUSIVITY ASSERTION:
      // ZERO permanent directories (`users/`, `templates/`, `exports/`) exist in STORAGE_ROOT!
      expect(await pathExists(join(emptyLocalRoot, "users"))).toBe(false);
      expect(await pathExists(join(emptyLocalRoot, "templates"))).toBe(false);
      expect(await pathExists(join(emptyLocalRoot, "exports"))).toBe(false);
      expect(s3.getRequestCount()).toBeGreaterThan(5);
    } finally {
      await rm(emptyLocalRoot, { recursive: true, force: true });
    }
  });
});
