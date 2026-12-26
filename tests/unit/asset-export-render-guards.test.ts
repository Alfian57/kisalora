import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { RenderManifest } from "@/db/schema";
import { assetStorageKey, getAssetStorage } from "@/modules/asset/storage-adapter";
import {
  atempoChain,
  audioFilter,
  captionFilters,
  seconds,
  titleFilters,
  visualFilters,
} from "@/modules/render/filters";
import { matchesRequest, renderSourceIds } from "@/modules/render/manifest";
import { mediaPath, type SourceAsset } from "@/modules/render/sources";
import { defaultColorAdjust } from "@/modules/timeline/color";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { upsertKeyframe } from "@/modules/timeline/motion";

const UUID_OWNER = "11111111-1111-4111-8111-111111111111";
const UUID_UNIVERSE = "22222222-2222-4222-8222-222222222222";
const UUID_ASSET = "33333333-3333-4333-8333-333333333333";
const UUID_STORY = "44444444-4444-4444-8444-444444444444";

async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "kisalora-unit-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function withTempStorage<T>(run: (root: string) => Promise<T>): Promise<T> {
  const prevRoot = process.env.STORAGE_ROOT;
  const prevBackend = process.env.STORAGE_BACKEND;
  return withTempDir(async (root) => {
    process.env.STORAGE_ROOT = root;
    process.env.STORAGE_BACKEND = "local";
    try {
      return await run(root);
    } finally {
      if (prevRoot === undefined) delete process.env.STORAGE_ROOT;
      else process.env.STORAGE_ROOT = prevRoot;
      if (prevBackend === undefined) delete process.env.STORAGE_BACKEND;
      else process.env.STORAGE_BACKEND = prevBackend;
    }
  });
}

function sha256Hex(data: Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

function makeManifest(overrides: Partial<RenderManifest> = {}): RenderManifest {
  const composition = emptyComposition();
  return {
    schemaVersion: 2,
    storyId: UUID_STORY,
    revision: 3,
    composition,
    range: { startMs: 0, endMs: 5000 },
    durationMs: 5000,
    width: 1280,
    height: 720,
    ...overrides,
  };
}

describe("assetStorageKey guards", () => {
  it("maps valid UUIDs across image, audio, and video to deterministic storage keys", () => {
    expect(assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET))
      .toBe(`${UUID_OWNER}/${UUID_UNIVERSE}/images/${UUID_ASSET}`);
    expect(assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "audio", UUID_ASSET))
      .toBe(`${UUID_OWNER}/${UUID_UNIVERSE}/audio/${UUID_ASSET}`);
    expect(assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "video", UUID_ASSET))
      .toBe(`${UUID_OWNER}/${UUID_UNIVERSE}/videos/${UUID_ASSET}`);
  });

  it("accepts uppercase RFC UUIDs because the key pattern is case-insensitive", () => {
    const upper = UUID_ASSET.toUpperCase();
    expect(assetStorageKey(UUID_OWNER.toUpperCase(), UUID_UNIVERSE, "image", upper))
      .toBe(`${UUID_OWNER.toUpperCase()}/${UUID_UNIVERSE}/images/${upper}`);
  });

  it("rejects path traversal, non-UUIDs, wrong version/variant, embedded slashes, and whitespace", () => {
    const badIds = [
      "../etc/passwd",
      "..\\windows\\system32",
      `${UUID_ASSET}/extra`,
      `${UUID_ASSET}/../${UUID_ASSET}`,
      ` ${UUID_ASSET}`,
      `${UUID_ASSET}\n`,
      `${UUID_ASSET}\0`,
      "not-a-uuid",
      "",
      "33333333-3333-0333-8333-333333333333", // version 0 invalid
      "33333333-3333-9333-8333-333333333333", // version 9 invalid
      "33333333-3333-4333-0333-333333333333", // variant 0 invalid
    ];
    for (const bad of badIds) {
      expect(() => assetStorageKey(bad, UUID_UNIVERSE, "image", UUID_ASSET)).toThrow("Invalid private media key.");
      expect(() => assetStorageKey(UUID_OWNER, bad, "audio", UUID_ASSET)).toThrow("Invalid private media key.");
      expect(() => assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "video", bad)).toThrow("Invalid private media key.");
    }
  });
});

describe("localStorage adapter guards", () => {
  it("stores, stats, reads full/range bytes, checks existence, and deletes a valid asset cleanly", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET);
      const payload = Buffer.from("kisalora-media-payload-0123456789");
      const hash = sha256Hex(payload);

      await storage.put(key, Readable.from([payload]), payload.length, hash);
      expect(await storage.exists(key)).toBe(true);
      expect(await storage.stat(key)).toEqual({ size: payload.length, sha256: hash });

      const chunks: Buffer[] = [];
      for await (const chunk of await storage.get(key, { start: 9, end: 13 })) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString("utf8")).toBe("media");

      // No leftover .partial staging files remain in the target directory.
      const dir = join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images");
      expect(await readdir(dir)).toEqual([UUID_ASSET]);

      await storage.delete(key);
      expect(await storage.exists(key)).toBe(false);
    });
  });

  it("rejects checksum mismatch without creating target or leaving .partial files", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET);
      const payload = Buffer.from("actual-bytes");
      const wrongHash = sha256Hex(Buffer.from("different-bytes"));

      await expect(storage.put(key, Readable.from([payload]), payload.length, wrongHash))
        .rejects.toThrow("Private media checksum did not match.");

      const dir = join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images");
      expect(await readdir(dir)).toEqual([]);
      expect(await storage.exists(key)).toBe(false);
    });
  });

  it("refuses to overwrite an existing asset key and cleans up the staging file", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET);
      const first = Buffer.from("first-version");
      const second = Buffer.from("second-version");

      await storage.put(key, Readable.from([first]), first.length, sha256Hex(first));
      await expect(storage.put(key, Readable.from([second]), second.length, sha256Hex(second)))
        .rejects.toThrow();

      expect(await storage.stat(key)).toEqual({ size: first.length, sha256: sha256Hex(first) });
      const dir = join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images");
      expect(await readdir(dir)).toEqual([UUID_ASSET]);
    });
  });

  it("rejects symlinks at the asset path and parent directory", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const target = join(root, "outside-target.bin");
      await writeFile(target, "secret");

      const dir = join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images");
      await mkdir(dir, { recursive: true });
      await symlink(target, join(dir, UUID_ASSET));

      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET);
      await expect(storage.exists(key)).rejects.toThrow("Private media is not a regular file.");
      await expect(storage.stat(key)).rejects.toThrow("Private media is not a regular file.");

      const linkedUniverse = randomUUID();
      await symlink(dir, join(root, "users", UUID_OWNER, linkedUniverse));
      const escapedKey = assetStorageKey(UUID_OWNER, linkedUniverse, "image", UUID_ASSET);
      await expect(storage.exists(escapedKey)).rejects.toThrow("Unexpected media directory.");
    });
  });

  it("rejects an oversized stream and leaves no target or .partial file", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "video", UUID_ASSET);
      const declaredSize = 16;
      const chunk = Buffer.alloc(1024, 0x41);
      const stream = Readable.from(Array.from({ length: 64 }, () => chunk));

      await expect(storage.put(key, stream, declaredSize, sha256Hex(chunk.subarray(0, declaredSize))))
        .rejects.toThrow();

      const dir = join(root, "users", UUID_OWNER, UUID_UNIVERSE, "videos");
      expect(await readdir(dir)).toEqual([]);
    });
  });

  // Audit finding B-11: localStorage().put() buffers and writes the entire oversized stream
  // to disk before checking `bytes !== size` after pipeline() completes.
  it("[B-11] aborts reading an oversized stream before draining past declared size", async () => {
    await withTempStorage(async () => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "video", UUID_ASSET);
      const declaredSize = 16;
      const totalChunks = 256;
      const chunkSize = 1024;
      let bytesEmitted = 0;

      const stream = new Readable({
        highWaterMark: chunkSize,
        read() {
          if (bytesEmitted >= totalChunks * chunkSize) {
            this.push(null);
            return;
          }
          bytesEmitted += chunkSize;
          this.push(Buffer.alloc(chunkSize, 0x42));
        },
      });

      await expect(storage.put(key, stream, declaredSize, sha256Hex(Buffer.alloc(declaredSize, 0x42))))
        .rejects.toThrow();

      // Should abort shortly after crossing declaredSize rather than draining all 64 KiB.
      expect(bytesEmitted).toBeLessThan(totalChunks * chunkSize);
    });
  });
});

describe("render manifest pure helpers", () => {
  it("matches identical timeline render requests and rejects mismatched fields", () => {
    const manifest = makeManifest();
    const job = { universeId: UUID_UNIVERSE, manifest };
    const baseRequest = {
      schemaVersion: 2 as const,
      universeId: UUID_UNIVERSE,
      storyId: UUID_STORY,
      revision: 3,
      height: 720 as const,
      range: { startMs: 0, endMs: 5000 },
    };

    expect(matchesRequest(job, baseRequest)).toBe(true);
    expect(matchesRequest({ ...job, universeId: randomUUID() }, baseRequest)).toBe(false);
    expect(matchesRequest(job, { ...baseRequest, storyId: randomUUID() })).toBe(false);
    expect(matchesRequest(job, { ...baseRequest, revision: 4 })).toBe(false);
    expect(matchesRequest(job, { ...baseRequest, height: 1080 })).toBe(false);
    expect(matchesRequest(job, { ...baseRequest, range: { startMs: 100, endMs: 5000 } })).toBe(false);
    expect(matchesRequest({ universeId: UUID_UNIVERSE, manifest: makeManifest({ schemaVersion: 1 as 2 }) }, baseRequest)).toBe(false);
  });

  it("matches retry requests solely by retryJobId and isolates retried manifests from normal requests", () => {
    const retryId = randomUUID();
    const retriedJob = { universeId: UUID_UNIVERSE, manifest: makeManifest({ retryJobId: retryId }) };
    const normalRequest = {
      schemaVersion: 2 as const,
      universeId: UUID_UNIVERSE,
      storyId: UUID_STORY,
      revision: 3,
      height: 720 as const,
      range: { startMs: 0, endMs: 5000 },
    };

    expect(matchesRequest(retriedJob, { retryJobId: retryId })).toBe(true);
    expect(matchesRequest(retriedJob, { retryJobId: randomUUID() })).toBe(false);
    expect(matchesRequest(retriedJob, normalRequest)).toBe(false);
    expect(matchesRequest({ universeId: UUID_UNIVERSE, manifest: makeManifest() }, { retryJobId: retryId })).toBe(false);
  });

  it("deduplicates media assetIds and ignores text/title clips without assetId", () => {
    const assetA = randomUUID();
    const assetB = randomUUID();
    const composition = {
      ...emptyComposition(),
      clips: [
        createClip("V1", 0, 2000, assetA),
        createClip("V1", 2000, 2000, assetA),
        createClip("A1", 0, 4000, assetB),
        createClip("C1", 0, 2000, null, "Hello world"),
      ],
    };
    expect(renderSourceIds(makeManifest({ composition }))).toEqual([assetA, assetB]);
    expect(renderSourceIds(makeManifest({
      composition: { ...emptyComposition(), clips: [createClip("T1", 0, 2000, null, "Title")] },
    }))).toEqual([]);
  });
});

describe("render sources mediaPath guard", () => {
  function makeAsset(overrides: Partial<SourceAsset> = {}): SourceAsset {
    return {
      id: UUID_ASSET,
      ownerUserId: UUID_OWNER,
      universeId: UUID_UNIVERSE,
      assetType: "image",
      mime: "image/png",
      durationMs: null,
      readyAt: new Date(),
      width: 1280,
      height: 720,
      ...overrides,
    };
  }

  it("rejects unready assets, missing mime, and non-media asset types", async () => {
    await expect(mediaPath(makeAsset({ readyAt: null }))).rejects.toThrow("Render source is not a ready media asset.");
    await expect(mediaPath(makeAsset({ mime: null }))).rejects.toThrow("Render source is not a ready media asset.");
    await expect(mediaPath(makeAsset({ assetType: "document" as SourceAsset["assetType"] })))
      .rejects.toThrow("Render source is not a ready media asset.");
  });

  it("resolves regular files under storage root and rejects symlinks", async () => {
    await withTempStorage(async (root) => {
      const storage = getAssetStorage();
      const key = assetStorageKey(UUID_OWNER, UUID_UNIVERSE, "image", UUID_ASSET);
      const data = Buffer.from("png-bytes");
      await storage.put(key, Readable.from([data]), data.length, sha256Hex(data));

      const resolved = await (async () => {
        await mkdir(join(root, "temporary"), { recursive: true });
        return mediaPath(makeAsset());
      })();
      expect(resolved).toBe(join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images", UUID_ASSET));

      const otherId = randomUUID();
      const external = join(root, "other.png");
      await writeFile(external, "outside");
      await symlink(external, join(root, "users", UUID_OWNER, UUID_UNIVERSE, "images", otherId));
      await expect(mediaPath(makeAsset({ id: otherId }))).rejects.toThrow("Render source path is invalid.");
    });
  });
});

describe("render filter builders", () => {
  it("formats seconds and decomposes atempo chains strictly within [0.5, 2.0]", () => {
    expect(seconds(0)).toBe("0.000000");
    expect(seconds(1500)).toBe("1.500000");

    expect(atempoChain(1)).toEqual([]);
    expect(atempoChain(1.00005)).toEqual([]);

    for (const speed of [0.125, 0.25, 0.5, 0.75, 1.5, 2, 3, 4]) {
      const chain = atempoChain(speed);
      const factors = chain.map((stage) => {
        const match = /^atempo=([0-9.]+)$/.exec(stage);
        expect(match).not.toBeNull();
        return Number(match![1]);
      });
      for (const factor of factors) {
        expect(factor).toBeGreaterThanOrEqual(0.5);
        expect(factor).toBeLessThanOrEqual(2);
      }
      const product = factors.reduce((acc, value) => acc * value, 1);
      expect(product).toBeCloseTo(speed, 5);
    }
  });

  it("builds audioFilter with multiplied gain, optional atempo, fade envelope, and adelay", () => {
    const track = { id: "A1" as const, locked: false, muted: false, hidden: false, solo: false, gain: 0.5 };
    const clip = {
      ...createClip("A1", 1250, 4000, UUID_ASSET),
      gain: 0.8,
      speed: 2,
      fadeInMs: 500,
      fadeOutMs: 1000,
      startLevel: 0,
      peakLevel: 1,
      endLevel: 0.2,
    };

    const filter = audioFilter(clip, track, 2);
    expect(filter).toContain("[2:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atempo=2.000000,");
    expect(filter).toContain("atrim=duration=4.000000,asetpts=PTS-STARTPTS,");
    expect(filter).toContain("volume='0.4*if(lt(t,0.500000),");
    expect(filter).toContain("if(gt(t,3.000000),");
    expect(filter).toContain(":eval=frame,adelay=1250:all=1[sound2]");

    const plain = audioFilter({ ...clip, speed: 1, fadeInMs: 0, fadeOutMs: 0 }, track, 0);
    expect(plain).not.toContain("atempo=");
    expect(plain).toContain("volume='0.4*1':eval=frame,adelay=1250:all=1[sound0]");
  });

  it("writes caption text to 0600 files with expansion=none so metacharacters cannot inject filter syntax", async () => {
    await withTempDir(async (dir) => {
      const dangerousText = "100% %{pts:hms} : 'quoted', [0:v]scale=1:1; drop";
      const clip = {
        ...createClip("C1", 500, 2500, null, dangerousText),
        textStyle: {
          ...createClip("C1", 0, 1000, null, "x").textStyle,
          align: "left" as const,
          bgColor: "#17251c",
          bgOpacity: 0.8,
        },
      };

      const filters = await captionFilters(dir, { width: 1280, height: 720 }, clip, 3);
      expect(filters.length).toBeGreaterThanOrEqual(1);
      for (const line of filters) {
        expect(line).toContain(":expansion=none:");
        expect(line).not.toContain("%{pts");
        expect(line).not.toContain("[0:v]");
        expect(line).toContain(":box=1:boxcolor=0x17251c@0.80:");
        expect(line).toContain(":x=102:");
        expect(line).toContain(":enable='gte(t,0.500000)*lt(t,3.000000)'");
      }

      const filePath = join(dir, "text-3-0.txt");
      const info = await stat(filePath);
      expect(info.mode & 0o777).toBe(0o600);
      const written = await Promise.all(
        filters.map((_, idx) => readFile(join(dir, `text-3-${idx}.txt`), "utf8")),
      );
      expect(written.join(" ")).toBe(dangerousText);
    });
  });

  it("builds static and dynamic titleFilters with bounded rotate boxes and sendcmd fades", async () => {
    await withTempDir(async (dir) => {
      const baseClip = createClip("T1", 1000, 2000, null, "Chapter One");
      const staticResult = await titleFilters(dir, { width: 1280, height: 720 }, baseClip, 1, "base");
      expect(staticResult.source).toContain("text-1-0.txt");
      expect(staticResult.source).not.toContain("enable=");
      expect(staticResult.source).not.toContain("rotate=");
      expect(staticResult.source).not.toContain("sendcmd=");
      expect(staticResult.overlay).toContain("[base][tsrc1]overlay=");
      expect(staticResult.overlay).toContain(":enable='gte(t,1.000000)*lt(t,3.000000)'[title1]");

      const dynamicClip = {
        ...baseClip,
        keyframes: upsertKeyframe(
          upsertKeyframe([], 0, { scale: 0.8, rotation: 0, x: -0.2, opacity: 0.3 }),
          2000,
          { scale: 1.4, rotation: 25, x: 0.2, opacity: 1 },
        ),
      };
      const dynamicResult = await titleFilters(dir, { width: 1280, height: 720 }, dynamicClip, 2, "title1");
      expect(dynamicResult.source).toContain("eval=frame");
      expect(dynamicResult.source).toContain("rotate=a=");
      expect(dynamicResult.source).toContain("sendcmd=f=fade-t2.txt");
      expect(dynamicResult.out).toBe("title2");
      const commands = await readFile(join(dir, "fade-t2.txt"), "utf8");
      expect(commands).toContain("colorchannelmixer@alphat2 aa");
    });
  });

  it("builds visualFilters across static, blur-background, color-graded, and keyframed motion paths", async () => {
    await withTempDir(async (dir) => {
      const clip = {
        ...createClip("V1", 0, 2000, UUID_ASSET),
        speed: 1.5,
        rotation: 15,
        color: { ...defaultColorAdjust(), filter: "warm" as const, filterStrength: 1, contrast: 0.2 },
      };

      const blurred = await visualFilters(
        dir, { width: 1280, height: 720 }, { width: 640, height: 640 }, clip, 0, false, "canvas",
        { mode: "blur", color: "#000000", blur: 24 },
      );
      expect(blurred.source).toContain("setpts=(PTS-STARTPTS)/1.500000,split=2[bgraw0][fgraw0]");
      expect(blurred.source).toContain("gblur=sigma=");
      expect(blurred.source).toContain("colorchannelmixer=");
      expect(blurred.source).toContain("lutrgb=");
      expect(blurred.source).toContain("rotate=");
      expect(blurred.overlay).toContain("[canvas][bg0]overlay=0:0:");
      expect(blurred.overlay).toContain("[withbg0][source0]overlay=");

      const dynamicClip = {
        ...createClip("V1", 500, 1500, UUID_ASSET),
        keyframes: upsertKeyframe(
          upsertKeyframe([], 0, { scale: 1, rotation: 0, opacity: 0.4 }),
          1500,
          { scale: 1.3, rotation: 45, opacity: 1 },
        ),
      };
      const dynamic = await visualFilters(
        dir, { width: 1280, height: 720 }, { width: 1280, height: 720 }, dynamicClip, 1, true, "layer0",
      );
      expect(dynamic.source).toContain("loop=loop=-1:size=1:start=0");
      expect(dynamic.source).toContain("eval=frame");
      expect(dynamic.source).toContain("rotate=a=");
      expect(dynamic.source).toContain("sendcmd=f=fade-1.txt");
      expect(dynamic.out).toBe("layer1");
    });
  });
});
