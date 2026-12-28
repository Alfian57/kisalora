import "server-only";
import { sql } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { enforceDbRateLimitOn } from "./rate-limit-core";

export { enforceDbRateLimitOn };

export async function enforceDbRateLimit(opts: {
  key: string;
  max: number;
  windowSeconds: number;
}) {
  return enforceDbRateLimitOn(getDatabase(), opts);
}

export async function pruneExpiredRateLimits(maxAgeMs = 24 * 3_600_000, nowMs = Date.now()): Promise<number> {
  const db = getDatabase();
  const cutoff = nowMs - Math.max(60_000, maxAgeMs);
  const result = await db.execute(sql`DELETE FROM rate_limits WHERE last_request < ${cutoff}`);
  return result.rowCount ?? 0;
}
