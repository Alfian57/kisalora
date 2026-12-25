import "server-only";
import { sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";

export async function enforceDbRateLimit({
  key,
  max,
  windowSeconds,
}: {
  key: string;
  max: number;
  windowSeconds: number;
}) {
  const db = getDatabase();
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;

  const result = await db.execute<{ count: number; last_request: string }>(sql`
    INSERT INTO rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${key}, 1, ${nowMs})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN rate_limits.last_request + ${windowMs} <= ${nowMs} THEN 1
        ELSE rate_limits.count + 1
      END,
      last_request = CASE
        WHEN rate_limits.last_request + ${windowMs} <= ${nowMs} THEN ${nowMs}
        ELSE rate_limits.last_request
      END
    RETURNING count, last_request
  `);

  const row = result.rows[0];
  if (!row) return;
  const count = Number(row.count);
  const lastRequest = Number(row.last_request);
  if (count > max) {
    const retryAfter = Math.max(1, Math.ceil((lastRequest + windowMs - nowMs) / 1000));
    throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", retryAfter);
  }
}

export async function pruneExpiredRateLimits(maxAgeMs = 24 * 3_600_000, nowMs = Date.now()): Promise<number> {
  const db = getDatabase();
  const cutoff = nowMs - Math.max(60_000, maxAgeMs);
  const result = await db.execute(sql`DELETE FROM rate_limits WHERE last_request < ${cutoff}`);
  return result.rowCount ?? 0;
}
