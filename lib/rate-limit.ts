import "server-only";
import { sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { checkRedisRateLimit } from "@/lib/cache/rate-limit-redis";
import { enforceDbRateLimitOn } from "./rate-limit-core";

export { enforceDbRateLimitOn };

export async function enforceRateLimit(opts: {
  key: string;
  max: number;
  windowSeconds: number;
}) {
  const redisResult = await checkRedisRateLimit(opts);
  if (redisResult !== null) {
    if (!redisResult.allowed) {
      throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", redisResult.retryAfterSeconds);
    }
    return;
  }
  // Fail-safe fallback to PostgreSQL whenever Redis is disabled or temporarily unavailable.
  return enforceDbRateLimitOn(getDatabase(), opts);
}

/** Backwards-compatible alias used across API route handlers. */
export const enforceDbRateLimit = enforceRateLimit;

export async function pruneExpiredRateLimits(maxAgeMs = 24 * 3_600_000, nowMs = Date.now()): Promise<number> {
  const db = getDatabase();
  const cutoff = nowMs - Math.max(60_000, maxAgeMs);
  const result = await db.execute(sql`DELETE FROM rate_limits WHERE last_request < ${cutoff}`);
  return result.rowCount ?? 0;
}
