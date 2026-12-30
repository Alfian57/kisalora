import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cachedRead,
  clearLocalCacheForTests,
  invalidateCacheTags,
} from "@/lib/cache/cache-service";
import { resetCacheMetricsForTests, snapshotCacheMetrics } from "@/lib/cache/metrics";
import {
  getRedisCircuitSnapshot,
  resetRedisStateForTests,
  setRedisClientForTests,
} from "@/lib/cache/redis";
import { CacheTag } from "@/lib/cache/tags";
import { getCacheConfig } from "@/lib/config";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";
import { FakeRedis } from "../helpers/fake-redis";

describe("Redis cache service, circuit breaker, config validation, and redaction", () => {
  let fakeRedis: FakeRedis;

  beforeEach(() => {
    fakeRedis = new FakeRedis();
    clearLocalCacheForTests();
    resetCacheMetricsForTests();
    resetRedisStateForTests();
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379/0");
    vi.stubEnv("REDIS_KEY_PREFIX", "kisalora:unit:v1");
    setRedisClientForTests(fakeRedis);
  });

  afterEach(() => {
    clearLocalCacheForTests();
    resetCacheMetricsForTests();
    resetRedisStateForTests();
    vi.unstubAllEnvs();
  });

  it("caches loader results in Redis and serves subsequent reads without calling loader", async () => {
    const loader = vi.fn().mockResolvedValue({ plans: ["explorer", "starter"] });

    const first = await cachedRead({
      namespace: "plans",
      key: "active",
      tags: [CacheTag.plans],
      ttlSeconds: 300,
      loader,
    });
    const second = await cachedRead({
      namespace: "plans",
      key: "active",
      tags: [CacheTag.plans],
      ttlSeconds: 300,
      loader,
    });

    expect(first).toEqual({ plans: ["explorer", "starter"] });
    expect(second).toEqual({ plans: ["explorer", "starter"] });
    expect(loader).toHaveBeenCalledTimes(1);

    const metrics = snapshotCacheMetrics();
    expect(metrics.outcomes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ namespace: "plans", outcome: "miss", count: 1 }),
        expect.objectContaining({ namespace: "plans", outcome: "hit", count: 1 }),
      ]),
    );
  });

  it("coalesces concurrent cache misses via singleflight so loader runs exactly once", async () => {
    let calls = 0;
    const loader = vi.fn(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { value: calls };
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        cachedRead({
          namespace: "analytics",
          key: "uni-1",
          tags: [CacheTag.universeAnalytics("uni-1")],
          ttlSeconds: 60,
          loader,
        }),
      ),
    );

    expect(loader).toHaveBeenCalledTimes(1);
    for (const item of results) {
      expect(item).toEqual({ value: 1 });
    }
  });

  it("supports negative caching for null lookups when negativeTtlSeconds is set", async () => {
    const loader = vi.fn().mockResolvedValue(null);

    const first = await cachedRead({
      namespace: "portfolio",
      key: "creator:missing-slug",
      tags: [CacheTag.portfolioCreator("missing-slug")],
      ttlSeconds: 120,
      negativeTtlSeconds: 30,
      loader,
    });
    const second = await cachedRead({
      namespace: "portfolio",
      key: "creator:missing-slug",
      tags: [CacheTag.portfolioCreator("missing-slug")],
      ttlSeconds: 120,
      negativeTtlSeconds: 30,
      loader,
    });

    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("invalidates cached entries in O(1) via Redis tag version bump and updates Next.js tag hash", async () => {
    let version = 1;
    const loader = vi.fn(async () => ({ version }));

    expect(
      await cachedRead({
        namespace: "plans",
        key: "active",
        tags: [CacheTag.plans],
        ttlSeconds: 900,
        l1TtlSeconds: 30,
        loader,
      }),
    ).toEqual({ version: 1 });

    version = 2;
    await invalidateCacheTags([CacheTag.plans]);

    // Verify Redis tag version incremented and Next.js distributed tag hash updated
    expect(await fakeRedis.get("kisalora:unit:v1:tag:ver:plans")).toBe("1");
    const nextTags = await fakeRedis.hgetall("kisalora:unit:v1:next:tags");
    expect(nextTags.plans).toBeDefined();

    expect(
      await cachedRead({
        namespace: "plans",
        key: "active",
        tags: [CacheTag.plans],
        ttlSeconds: 900,
        l1TtlSeconds: 30,
        loader,
      }),
    ).toEqual({ version: 2 });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("serves stale value immediately during SWR window and refreshes in background", async () => {
    let count = 0;
    const loader = vi.fn(async () => {
      count += 1;
      return { count };
    });

    const initial = await cachedRead({
      namespace: "templateLibrary",
      key: "page:1",
      tags: [CacheTag.templateLibrary],
      ttlSeconds: 120,
      staleSeconds: 1,
      jitterRatio: 0,
      loader,
    });
    expect(initial).toEqual({ count: 1 });

    // Move past staleSeconds=1 while still within ttlSeconds=120
    const realNow = Date.now;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 2_000);
    try {
      const staleResult = await cachedRead({
        namespace: "templateLibrary",
        key: "page:1",
        tags: [CacheTag.templateLibrary],
        ttlSeconds: 120,
        staleSeconds: 1,
        jitterRatio: 0,
        loader,
      });
      expect(staleResult).toEqual({ count: 1 });

      // Allow background refresh microtask to settle
      await new Promise((resolve) => setTimeout(resolve, 25));

      const refreshed = await cachedRead({
        namespace: "templateLibrary",
        key: "page:1",
        tags: [CacheTag.templateLibrary],
        ttlSeconds: 120,
        staleSeconds: 1,
        jitterRatio: 0,
        loader,
      });
      expect(refreshed).toEqual({ count: 2 });
      expect(loader).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("fails open when Redis is down, trips the circuit breaker, and recovers after cooldown", async () => {
    fakeRedis.setDown(true);
    let runs = 0;
    const loader = vi.fn(async () => ({ runs: ++runs }));

    // Each call hits Redis twice (tag MGET + cache GET + SET) -> trips circuit breaker cleanly
    for (let i = 0; i < 4; i += 1) {
      const res = await cachedRead({
        namespace: "plans",
        key: `fail-${i}`,
        tags: [CacheTag.plans],
        ttlSeconds: 60,
        loader,
      });
      expect(res.runs).toBe(i + 1);
    }

    expect(getRedisCircuitSnapshot().state).toBe("open");

    const commandsWhileOpen = fakeRedis.commandCount;
    const bypassed = await cachedRead({
      namespace: "plans",
      key: "while-open",
      tags: [CacheTag.plans],
      ttlSeconds: 60,
      loader,
    });
    expect(bypassed.runs).toBe(5);
    // Zero Redis commands attempted while circuit is open!
    expect(fakeRedis.commandCount).toBe(commandsWhileOpen);

    // Bring Redis back up and jump past 15s cooldown
    fakeRedis.setDown(false);
    const realNow = Date.now;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 20_000);
    try {
      const recovered = await cachedRead({
        namespace: "plans",
        key: "recovered",
        tags: [CacheTag.plans],
        ttlSeconds: 60,
        loader,
      });
      expect(recovered.runs).toBe(6);
      expect(getRedisCircuitSnapshot().state).toBe("closed");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("validates production Redis URL authentication and redacts Redis credentials", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", "redis://redis:6379/0");

    expect(() => getCacheConfig()).toThrow("REDIS_URL must include authentication credentials");

    vi.stubEnv("REDIS_URL", "redis://:supersecretpassword@redis:6379/0");
    const valid = getCacheConfig();
    expect(valid.backend).toBe("redis");
    expect(valid.required).toBe(false);

    const sanitized = sanitizeProviderErrorMessage(
      "Connection failed for rediss://default:my_secret_token@managed-redis.example.com:6379/0",
    );
    expect(sanitized).not.toContain("my_secret_token");
    expect(sanitized).toContain("[REDACTED]");
  });
});
