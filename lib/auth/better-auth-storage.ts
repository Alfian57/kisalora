import type { SecondaryStorage } from "better-auth";
import { recordCacheOutcome } from "@/lib/cache/metrics";
import { getCacheConfigSafe, runRedisCommand } from "@/lib/cache/redis";
import { buildCacheKey } from "@/lib/cache/tags";

const GET_AND_DELETE_LUA = `
local val = redis.call("GET", KEYS[1])
if val then
  redis.call("DEL", KEYS[1])
end
return val
`;

const FIXED_WINDOW_INCR_LUA = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return count
`;

type FallbackCounter = { count: number; expiresAt: number };
const fallbackCounters = new Map<string, FallbackCounter>();
const MAX_FALLBACK_COUNTERS = 2_000;

function incrementFallbackCounter(key: string, ttlSeconds: number): number {
  const now = Date.now();
  const existing = fallbackCounters.get(key);
  if (existing && existing.expiresAt > now) {
    existing.count += 1;
    return existing.count;
  }
  if (fallbackCounters.size >= MAX_FALLBACK_COUNTERS) {
    for (const [k, entry] of fallbackCounters.entries()) {
      if (entry.expiresAt <= now) fallbackCounters.delete(k);
    }
    if (fallbackCounters.size >= MAX_FALLBACK_COUNTERS) {
      const oldest = fallbackCounters.keys().next().value;
      if (oldest !== undefined) fallbackCounters.delete(oldest);
    }
  }
  fallbackCounters.set(key, {
    count: 1,
    expiresAt: now + Math.max(1, Math.ceil(ttlSeconds)) * 1_000,
  });
  return 1;
}

function authKey(rawKey: string): string {
  const cfg = getCacheConfigSafe();
  return buildCacheKey(cfg.keyPrefix, "auth", rawKey);
}

/**
 * Better Auth SecondaryStorage backed by Redis.
 * Pair with `session.storeSessionInDatabase: true` so PostgreSQL remains durable
 * and sessions seamlessly fall back if Redis restarts or evicts entries.
 */
export function createBetterAuthRedisStorage(): SecondaryStorage {
  return {
    async get(key: string): Promise<string | null> {
      const val = await runRedisCommand((client) => client.get(authKey(key)));
      recordCacheOutcome("auth-session", val !== null ? "hit" : "miss");
      return val;
    },

    async set(key: string, value: string, ttl?: number): Promise<void> {
      const fullKey = authKey(key);
      if (typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0) {
        const seconds = Math.max(1, Math.ceil(ttl));
        await runRedisCommand((client) => client.set(fullKey, value, "EX", seconds));
      } else {
        await runRedisCommand((client) => client.set(fullKey, value));
      }
    },

    async delete(key: string): Promise<void> {
      await runRedisCommand((client) => client.del(authKey(key)));
    },

    async getAndDelete(key: string): Promise<string | null> {
      const raw = await runRedisCommand((client) => client.eval(GET_AND_DELETE_LUA, 1, authKey(key)));
      return typeof raw === "string" ? raw : null;
    },

    async increment(key: string, ttl: number): Promise<number> {
      const seconds = Math.max(1, Math.ceil(ttl));
      const raw = await runRedisCommand((client) =>
        client.eval(FIXED_WINDOW_INCR_LUA, 1, authKey(key), seconds),
      );
      if (typeof raw === "number" && Number.isFinite(raw)) {
        recordCacheOutcome("auth-rate-limit", "hit");
        return raw;
      }
      if (typeof raw === "string") {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed)) {
          recordCacheOutcome("auth-rate-limit", "hit");
          return parsed;
        }
      }
      recordCacheOutcome("auth-rate-limit", "error");
      return incrementFallbackCounter(key, seconds);
    },
  };
}
