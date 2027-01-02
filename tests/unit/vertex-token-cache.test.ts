import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import { resetRedisStateForTests, setRedisClientForTests } from "@/lib/cache/redis";
import {
  invalidateVertexTokenCache,
  invalidateVertexTokenCacheAsync,
  resolveCachedVertexToken,
} from "@/modules/generation/providers/vertex-auth";
import { FakeRedis } from "../helpers/fake-redis";

const TEST_ENCRYPTION_KEY = "k".repeat(48);

describe("Vertex AI OAuth2 token AES-256-GCM Redis cache", () => {
  let fakeRedis: FakeRedis;

  beforeEach(async () => {
    fakeRedis = new FakeRedis();
    clearLocalCacheForTests();
    resetRedisStateForTests();
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379/0");
    vi.stubEnv("REDIS_KEY_PREFIX", "kisalora:vertex-unit:v1");
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", TEST_ENCRYPTION_KEY);
    setRedisClientForTests(fakeRedis);
    await invalidateVertexTokenCacheAsync();
  });

  afterEach(async () => {
    await invalidateVertexTokenCacheAsync();
    clearLocalCacheForTests();
    resetRedisStateForTests();
    vi.unstubAllEnvs();
  });

  it("encrypts OAuth2 tokens with AES-256-GCM before writing to Redis and decrypts across processes", async () => {
    const rawAccessToken = "ya29.super-sensitive-vertex-oauth-token-1234567890";
    const loader = vi.fn().mockResolvedValue({
      accessToken: rawAccessToken,
      projectId: "kisalora-prod-gcp",
      expiresAtMs: Date.now() + 45 * 60_000,
    });

    const first = await resolveCachedVertexToken("vertex-key-1", loader);
    expect(first).toEqual({ accessToken: rawAccessToken, projectId: "kisalora-prod-gcp" });
    expect(loader).toHaveBeenCalledTimes(1);

    // Inspect raw Redis values: ciphertext MUST exist and NEVER contain plaintext token!
    const stored = fakeRedis.inspectStrings();
    const redisVal = stored.get("kisalora:vertex-unit:v1:secret:vertex-token:vertex-key-1");
    expect(redisVal).toBeDefined();
    expect(redisVal!.startsWith("v2:")).toBe(true);
    expect(redisVal).not.toContain(rawAccessToken);
    expect(redisVal).not.toContain("kisalora-prod-gcp");

    // Simulate a second process (clear L1 only by temporarily calling without Redis? No: swap L1 via key trick?
    // Actually detach Redis briefly while clearing L1, then re-attach Redis to simulate cold L1 in worker process!)
    setRedisClientForTests(null);
    invalidateVertexTokenCache("vertex-key-1");
    setRedisClientForTests(fakeRedis);

    const fromRedis = await resolveCachedVertexToken("vertex-key-1", loader);
    expect(fromRedis).toEqual({ accessToken: rawAccessToken, projectId: "kisalora-prod-gcp" });
    // Minter was NOT called again — token decrypted directly from Redis!
    expect(loader).toHaveBeenCalledTimes(1);

    // Explicit invalidation clears BOTH L1 and Redis
    await invalidateVertexTokenCacheAsync("vertex-key-1");
    expect(fakeRedis.inspectStrings().has("kisalora:vertex-unit:v1:secret:vertex-token:vertex-key-1")).toBe(false);

    await resolveCachedVertexToken("vertex-key-1", loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("refuses to write plaintext tokens to Redis when SECRETS_ENCRYPTION_KEY is missing", async () => {
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "");
    delete process.env.SECRETS_ENCRYPTION_KEY;

    const loader = vi.fn().mockResolvedValue({
      accessToken: "ya29.must-never-touch-redis-in-plaintext",
      projectId: "proj-1",
      expiresAtMs: Date.now() + 45 * 60_000,
    });

    const token = await resolveCachedVertexToken("adc-server", loader);
    expect(token.accessToken).toBe("ya29.must-never-touch-redis-in-plaintext");
    expect(fakeRedis.inspectStrings().size).toBe(0);
  });

  it("uses runRedisCommand (lazy-connect status='wait') and configured keyPrefix for epoch invalidation (IT2-08)", async () => {
    const lazyRedis = new FakeRedis();
    lazyRedis.status = "wait";
    const connectSpy = vi.fn(async () => {
      lazyRedis.status = "ready";
    });
    Object.assign(lazyRedis, { connect: connectSpy });
    setRedisClientForTests(lazyRedis);

    await invalidateVertexTokenCacheAsync();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    const metaKey = "kisalora:vertex-unit:v1:secret:vertex-meta";
    expect(await lazyRedis.hmget(metaKey, "_epoch")).toEqual(["1"]);
  });
});
