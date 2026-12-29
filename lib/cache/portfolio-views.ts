import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { portfolioEntries } from "@/db/schema";
import { createLogger } from "@/lib/logger";
import { getCacheConfigSafe, isRedisBackendActive, runRedisCommand } from "./redis";
import { buildCacheKey } from "./tags";

const log = createLogger("portfolio-views");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DRAIN_VIEWS_LUA = `
local entries = redis.call("HGETALL", KEYS[1])
if #entries > 0 then
  redis.call("DEL", KEYS[1])
end
return entries
`;

function viewsHashKey(): string {
  const cfg = getCacheConfigSafe();
  return buildCacheKey(cfg.keyPrefix, "portfolio", "views");
}

/**
 * Buffers a portfolio view increment in Redis (O(1) HINCRBY).
 * Returns true if buffered in Redis; false if Redis is disabled/unavailable
 * so the caller can fall back to direct PostgreSQL increment.
 */
export async function incrementPortfolioViewBuffer(entryId: string): Promise<boolean> {
  if (!isRedisBackendActive() || !UUID_PATTERN.test(entryId)) return false;
  const key = viewsHashKey();
  const result = await runRedisCommand((client) => client.hincrby(key, entryId, 1));
  return typeof result === "number" && Number.isFinite(result);
}

/**
 * Reads buffered view count deltas for a batch of portfolio entry IDs (O(k) HMGET).
 */
export async function readPortfolioViewDeltas(entryIds: readonly string[]): Promise<Map<string, number>> {
  const deltas = new Map<string, number>();
  if (entryIds.length === 0 || !isRedisBackendActive()) return deltas;
  const uniqueIds = [...new Set(entryIds.filter((id) => UUID_PATTERN.test(id)))];
  if (uniqueIds.length === 0) return deltas;

  const key = viewsHashKey();
  const values = await runRedisCommand((client) => client.hmget(key, ...uniqueIds));
  if (!values) return deltas;

  for (let i = 0; i < uniqueIds.length; i += 1) {
    const raw = values[i];
    if (!raw) continue;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      deltas.set(uniqueIds[i]!, parsed);
    }
  }
  return deltas;
}

/**
 * Atomically drains buffered view counts from Redis and persists them to PostgreSQL.
 * If a DB update fails for an entry, its delta is re-added to Redis to avoid count loss.
 */
export async function flushBufferedPortfolioViews(
  db: Database,
): Promise<{ entriesUpdated: number; totalViews: number }> {
  if (!isRedisBackendActive()) {
    return { entriesUpdated: 0, totalViews: 0 };
  }

  const key = viewsHashKey();
  const raw = await runRedisCommand((client) => client.eval(DRAIN_VIEWS_LUA, 1, key));
  if (!Array.isArray(raw) || raw.length === 0) {
    return { entriesUpdated: 0, totalViews: 0 };
  }

  const pending: Array<{ id: string; delta: number }> = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const id = String(raw[i] ?? "");
    const delta = Number.parseInt(String(raw[i + 1] ?? "0"), 10);
    if (UUID_PATTERN.test(id) && Number.isFinite(delta) && delta > 0) {
      pending.push({ id, delta });
    }
  }

  if (pending.length === 0) {
    return { entriesUpdated: 0, totalViews: 0 };
  }

  let entriesUpdated = 0;
  let totalViews = 0;
  const failed: Array<{ id: string; delta: number }> = [];

  for (const item of pending) {
    try {
      await db
        .update(portfolioEntries)
        .set({ viewCount: sql`${portfolioEntries.viewCount} + ${item.delta}` })
        .where(eq(portfolioEntries.id, item.id));
      entriesUpdated += 1;
      totalViews += item.delta;
    } catch (err) {
      failed.push(item);
      log.warn("Failed to flush buffered portfolio view count; restoring delta to Redis", {
        entryId: item.id,
        delta: item.delta,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (failed.length > 0) {
    await Promise.allSettled(
      failed.map((item) => runRedisCommand((client) => client.hincrby(key, item.id, item.delta))),
    );
  }

  return { entriesUpdated, totalViews };
}
