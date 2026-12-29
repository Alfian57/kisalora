import { recordCacheOutcome } from "./metrics";
import { getCacheConfigSafe, isRedisBackendActive, runRedisCommand } from "./redis";
import { buildCacheKey } from "./tags";

const RATE_LIMIT_LUA = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return { count, pttl }
`;

export type RedisRateLimitResult = {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
};

/**
 * Atomic fixed-window rate limiter in Redis using a single Lua evaluation.
 * Returns null when Redis is disabled or unavailable so callers can fail-safe to PostgreSQL.
 */
export async function checkRedisRateLimit(opts: {
  key: string;
  max: number;
  windowSeconds: number;
}): Promise<RedisRateLimitResult | null> {
  if (!isRedisBackendActive()) return null;

  const cfg = getCacheConfigSafe();
  const fullKey = buildCacheKey(cfg.keyPrefix, "rl", opts.key);
  const windowMs = Math.max(1_000, Math.round(opts.windowSeconds * 1_000));

  const raw = await runRedisCommand((client) => client.eval(RATE_LIMIT_LUA, 1, fullKey, windowMs));
  if (!Array.isArray(raw) || raw.length < 2) {
    recordCacheOutcome("rate-limit", "error");
    return null;
  }

  const count = Number(raw[0]);
  const pttlMs = Number(raw[1]);
  if (!Number.isFinite(count) || !Number.isFinite(pttlMs)) {
    recordCacheOutcome("rate-limit", "error");
    return null;
  }

  recordCacheOutcome("rate-limit", "hit");
  const retryAfterSeconds = Math.max(1, Math.ceil(Math.max(0, pttlMs) / 1_000));
  return {
    allowed: count <= opts.max,
    count,
    retryAfterSeconds,
  };
}
