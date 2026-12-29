import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { FakeRedis } from "../helpers/fake-redis";

const require = createRequire(import.meta.url);
const nextHandlerModule = require("../../lib/cache/next-cache-handler.cjs") as {
  createNextRedisCacheHandler: (options?: {
    client?: FakeRedis | null;
    prefix?: string;
    tagSyncIntervalMs?: number;
  }) => {
    get: (
      cacheKey: string,
      softTags?: string[],
    ) => Promise<
      | {
          value: ReadableStream<Uint8Array>;
          tags: string[];
          stale: number;
          timestamp: number;
          expire: number;
          revalidate: number;
        }
      | undefined
    >;
    set: (
      cacheKey: string,
      pendingEntry: Promise<{
        value: ReadableStream<Uint8Array>;
        tags: string[];
        stale: number;
        timestamp: number;
        expire: number;
        revalidate: number;
      }>,
    ) => Promise<void>;
    refreshTags: () => Promise<void>;
    getExpiration: (tags: string[]) => Promise<number>;
    updateTags: (tags: string[], durations?: { expire?: number }) => Promise<void>;
  };
};

function makeStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

describe("Next.js 16.5.3 Redis remote cache handler", () => {
  it("stores, gzips payloads > 2 KB, and serves fresh ReadableStreams on repeated reads", async () => {
    const fakeRedis = new FakeRedis();
    const writer = nextHandlerModule.createNextRedisCacheHandler({
      client: fakeRedis,
      prefix: "kisalora:next-test:v1",
      tagSyncIntervalMs: 0,
    });
    const reader = nextHandlerModule.createNextRedisCacheHandler({
      client: fakeRedis,
      prefix: "kisalora:next-test:v1",
      tagSyncIntervalMs: 0,
    });

    const largePayload = JSON.stringify({ plans: Array.from({ length: 120 }, (_, i) => ({ id: i, name: `Plan-${i}` })) });
    expect(largePayload.length).toBeGreaterThan(2048);

    await writer.set(
      "plans-key",
      Promise.resolve({
        value: makeStream(largePayload),
        tags: ["plans"],
        stale: 300,
        timestamp: Date.now() - 1_000,
        expire: 3600,
        revalidate: 900,
      }),
    );

    // Read twice from a separate handler instance (exercises L2 Redis binary KRC1 + gunzip + L1 hydration)
    const first = await reader.get("plans-key");
    const second = await reader.get("plans-key");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(await readStreamText(first!.value)).toBe(largePayload);
    expect(await readStreamText(second!.value)).toBe(largePayload);
    expect(first!.revalidate).toBe(900);
  });

  it("propagates immediate updateTags expiration and SWR profile revalidation across handler instances", async () => {
    const fakeRedis = new FakeRedis();
    const instanceA = nextHandlerModule.createNextRedisCacheHandler({
      client: fakeRedis,
      prefix: "kisalora:next-sync:v1",
      tagSyncIntervalMs: 0,
    });
    const instanceB = nextHandlerModule.createNextRedisCacheHandler({
      client: fakeRedis,
      prefix: "kisalora:next-sync:v1",
      tagSyncIntervalMs: 0,
    });

    const entryTs = Date.now() - 5_000;
    await instanceA.set(
      "showcase-1",
      Promise.resolve({
        value: makeStream("showcase-payload"),
        tags: ["portfolio:creator:elara"],
        stale: 60,
        timestamp: entryTs,
        expire: 600,
        revalidate: 120,
      }),
    );

    // Profile SWR invalidation (expire: 60 -> stale now, expired in 60s)
    await instanceA.updateTags(["portfolio:creator:elara"], { expire: 60 });
    await instanceB.refreshTags();

    const staleEntry = await instanceB.get("showcase-1");
    expect(staleEntry).toBeDefined();
    expect(staleEntry!.revalidate).toBe(-1);

    // Immediate expiration (expire: 0)
    await instanceA.updateTags(["portfolio:creator:elara"], { expire: 0 });
    await instanceB.refreshTags();

    expect(await instanceB.getExpiration(["portfolio:creator:elara"])).toBeGreaterThan(entryTs);
    expect(await instanceB.get("showcase-1")).toBeUndefined();
  });

  it("fails open and returns undefined when Redis throws on get/set", async () => {
    const fakeRedis = new FakeRedis();
    fakeRedis.setDown(true);
    const handler = nextHandlerModule.createNextRedisCacheHandler({
      client: fakeRedis,
      prefix: "kisalora:next-down:v1",
    });

    await expect(handler.get("missing-key")).resolves.toBeUndefined();
    await expect(
      handler.set(
        "key-down",
        Promise.resolve({
          value: makeStream("ok"),
          tags: ["plans"],
          stale: 60,
          timestamp: Date.now(),
          expire: 600,
          revalidate: 60,
        }),
      ),
    ).resolves.toBeUndefined();
  });
});
