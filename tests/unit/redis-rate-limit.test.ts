import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import { createBetterAuthRedisStorage, syncBetterAuthUserSessions } from "@/lib/auth/better-auth-storage";
import { resetCacheMetricsForTests } from "@/lib/cache/metrics";
import { resetRedisStateForTests, setRedisClientForTests } from "@/lib/cache/redis";
import { FakeRedis } from "../helpers/fake-redis";

const dbFallbackMocks = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => dbFallbackMocks,
}));

import { enforceRateLimit } from "@/lib/rate-limit";

describe("Redis atomic Lua rate limiter & Better Auth secondaryStorage", () => {
  let fakeRedis: FakeRedis;

  beforeEach(() => {
    fakeRedis = new FakeRedis();
    vi.clearAllMocks();
    resetCacheMetricsForTests();
    resetRedisStateForTests();
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379/0");
    vi.stubEnv("REDIS_KEY_PREFIX", "kisalora:rl-unit:v1");
    setRedisClientForTests(fakeRedis);
  });

  afterEach(() => {
    resetCacheMetricsForTests();
    resetRedisStateForTests();
    vi.unstubAllEnvs();
  });

  it("enforces exact fixed-window limit atomically in Redis without hitting PostgreSQL", async () => {
    await enforceRateLimit({ key: "support:ip:1.2.3.4", max: 3, windowSeconds: 60 });
    await enforceRateLimit({ key: "support:ip:1.2.3.4", max: 3, windowSeconds: 60 });
    await enforceRateLimit({ key: "support:ip:1.2.3.4", max: 3, windowSeconds: 60 });

    await expect(
      enforceRateLimit({ key: "support:ip:1.2.3.4", max: 3, windowSeconds: 60 }),
    ).rejects.toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
    });

    expect(dbFallbackMocks.execute).not.toHaveBeenCalled();

    // Advance past 60s window -> counter resets automatically via TTL
    fakeRedis.advanceTime(61_000);
    await expect(
      enforceRateLimit({ key: "support:ip:1.2.3.4", max: 3, windowSeconds: 60 }),
    ).resolves.toBeUndefined();
  });

  it("falls back safely to PostgreSQL when Redis is unavailable", async () => {
    fakeRedis.setDown(true);
    dbFallbackMocks.execute.mockResolvedValueOnce({
      rows: [{ count: 1, last_request: Date.now() }],
    });

    await expect(
      enforceRateLimit({ key: "fallback:user:1", max: 5, windowSeconds: 60 }),
    ).resolves.toBeUndefined();
    expect(dbFallbackMocks.execute).toHaveBeenCalledTimes(1);

    // And DB fallback still blocks when count exceeds max
    dbFallbackMocks.execute.mockResolvedValueOnce({
      rows: [{ count: 6, last_request: Date.now() }],
    });
    await expect(
      enforceRateLimit({ key: "fallback:user:1", max: 5, windowSeconds: 60 }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("implements Better Auth SecondaryStorage get/set/delete/getAndDelete/increment with fallback", async () => {
    const storage = createBetterAuthRedisStorage();

    await storage.set("session:abc", '{"userId":"u1"}', 120);
    expect(await storage.get("session:abc")).toBe('{"userId":"u1"}');

    // Atomic getAndDelete returns value once and deletes key
    expect(await storage.getAndDelete!("session:abc")).toBe('{"userId":"u1"}');
    expect(await storage.getAndDelete!("session:abc")).toBeNull();
    expect(await storage.get("session:abc")).toBeNull();

    await storage.set("temp:key", "val", 60);
    await storage.delete("temp:key");
    expect(await storage.get("temp:key")).toBeNull();

    // Atomic fixed-window increment
    expect(await storage.increment!("rl:login:ip", 60)).toBe(1);
    expect(await storage.increment!("rl:login:ip", 60)).toBe(2);

    // Falls back to bounded in-memory counter if Redis goes down
    fakeRedis.setDown(true);
    expect(await storage.increment!("rl:down:ip", 60)).toBe(1);
    expect(await storage.increment!("rl:down:ip", 60)).toBe(2);
  });

  it("syncs cached Better Auth session user snapshots after direct user updates without touching other users", async () => {
    const storage = createBetterAuthRedisStorage();
    const futureExpiry = new Date(Date.now() + 3_600_000).toISOString();
    const futureExpiryMs = new Date(futureExpiry).getTime();

    await storage.set(
      "active-sessions-user-1",
      JSON.stringify([{ token: "tok-indexed", expiresAt: futureExpiryMs }]),
      3600,
    );
    await storage.set(
      "tok-indexed",
      JSON.stringify({
        session: { id: "s1", token: "tok-indexed", userId: "user-1", expiresAt: futureExpiry },
        user: { id: "user-1", email: "seed@example.test", mustChangePassword: true, role: "user" },
      }),
      3600,
    );
    await storage.set(
      "tok-rotated",
      JSON.stringify({
        session: { id: "s2", token: "tok-rotated", userId: "user-1", expiresAt: futureExpiry },
        user: { id: "user-1", email: "seed@example.test", mustChangePassword: true, role: "user" },
      }),
      3600,
    );
    await storage.set(
      "tok-other-user",
      JSON.stringify({
        session: { id: "s3", token: "tok-other-user", userId: "user-2", expiresAt: futureExpiry },
        user: { id: "user-2", email: "other@example.test", mustChangePassword: true, role: "user" },
      }),
      3600,
    );

    await syncBetterAuthUserSessions(
      "user-1",
      { mustChangePassword: false },
      { extraTokens: ["tok-rotated", "tok-other-user"] },
    );

    const indexedRaw = await storage.get("tok-indexed");
    const rotatedRaw = await storage.get("tok-rotated");
    const otherRaw = await storage.get("tok-other-user");
    const indexed = JSON.parse(typeof indexedRaw === "string" ? indexedRaw : "") as { user: { mustChangePassword: boolean } };
    const rotated = JSON.parse(typeof rotatedRaw === "string" ? rotatedRaw : "") as { user: { mustChangePassword: boolean } };
    const other = JSON.parse(typeof otherRaw === "string" ? otherRaw : "") as { user: { mustChangePassword: boolean } };

    expect(indexed.user.mustChangePassword).toBe(false);
    expect(rotated.user.mustChangePassword).toBe(false);
    expect(other.user.mustChangePassword).toBe(true);
  });
});
