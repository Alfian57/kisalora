import type { SecondaryStorage } from "better-auth";
import { recordCacheOutcome } from "@/lib/cache/metrics";
import { getCacheConfigSafe, isRedisBackendActive, runRedisCommand } from "@/lib/cache/redis";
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

type CachedSessionRef = {
  token: string;
  expiresAt: number;
};

type CachedSessionPayload = {
  session: { expiresAt: string | number; [key: string]: unknown };
  user: Record<string, unknown>;
};

function parseSessionRefs(raw: string | null): CachedSessionRef[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const refs: CachedSessionRef[] = [];
    for (const item of parsed) {
      if (
        item
        && typeof item === "object"
        && "token" in item
        && "expiresAt" in item
        && typeof item.token === "string"
        && item.token.length > 0
        && typeof item.expiresAt === "number"
        && Number.isFinite(item.expiresAt)
      ) {
        refs.push({ token: item.token, expiresAt: item.expiresAt });
      }
    }
    return refs;
  } catch {
    return [];
  }
}

function parseSessionPayload(raw: string | null): CachedSessionPayload | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("session" in parsed) || !("user" in parsed)) {
      return null;
    }
    const { session, user } = parsed as { session: unknown; user: unknown };
    if (!session || typeof session !== "object" || Array.isArray(session)) return null;
    if (!user || typeof user !== "object" || Array.isArray(user)) return null;
    const expiresAt = (session as Record<string, unknown>).expiresAt;
    if (typeof expiresAt !== "string" && typeof expiresAt !== "number") return null;
    return {
      session: session as CachedSessionPayload["session"],
      user: user as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}

/**
 * Keeps Better Auth's Redis secondaryStorage session snapshots coherent after
 * direct Drizzle updates to `user` fields (e.g. `mustChangePassword`, `name`,
 * `locale`, `image`) that bypass Better Auth's internalAdapter.updateUser.
 */
export async function syncBetterAuthUserSessions(
  userId: string,
  userPatch: Record<string, unknown>,
  options?: { extraTokens?: readonly string[] },
): Promise<void> {
  if (!isRedisBackendActive()) return;

  const listRaw = await runRedisCommand((client) =>
    client.get(authKey(`active-sessions-${userId}`)),
  );
  const now = Date.now();
  const tokens = new Set<string>();
  for (const ref of parseSessionRefs(listRaw)) {
    if (ref.expiresAt > now) tokens.add(ref.token);
  }
  for (const token of options?.extraTokens ?? []) {
    if (token) tokens.add(token);
  }
  if (tokens.size === 0) return;

  await Promise.all(
    Array.from(tokens, async (token) => {
      const fullKey = authKey(token);
      const cachedRaw = await runRedisCommand((client) => client.get(fullKey));
      const payload = parseSessionPayload(cachedRaw);
      if (!payload || payload.user.id !== userId) return;

      const expiresMs = new Date(payload.session.expiresAt).getTime();
      const ttlSeconds = Math.ceil((expiresMs - Date.now()) / 1_000);
      if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
        await runRedisCommand((client) => client.del(fullKey));
        return;
      }

      const nextValue = JSON.stringify({
        session: payload.session,
        user: {
          ...payload.user,
          ...userPatch,
        },
      });
      await runRedisCommand((client) => client.set(fullKey, nextValue, "EX", ttlSeconds));
    }),
  );
}

/**
 * Purges Better Auth's Redis secondaryStorage session snapshots and records a
 * revocation watermark so deleted accounts cannot keep using cached sessions.
 */
export async function purgeBetterAuthUserSessions(
  userId: string,
  options?: { extraTokens?: readonly string[]; ttlSeconds?: number },
): Promise<void> {
  if (!isRedisBackendActive()) return;

  const activeListKey = authKey(`active-sessions-${userId}`);
  const revokedKey = authKey(`revoked-sessions-before-${userId}`);
  const [listRaw, prevRevokedRaw] = await Promise.all([
    runRedisCommand((client) => client.get(activeListKey)),
    runRedisCommand((client) => client.get(revokedKey)),
  ]);

  const tokens = new Set<string>();
  for (const ref of parseSessionRefs(listRaw)) {
    tokens.add(ref.token);
  }
  for (const token of options?.extraTokens ?? []) {
    if (token) tokens.add(token);
  }

  const now = Date.now();
  const prevRevoked = prevRevokedRaw ? Number(prevRevokedRaw) : 0;
  const revokedBefore = Number.isFinite(prevRevoked) ? Math.max(now, prevRevoked) : now;
  const revokedTtl = Math.max(86_400, Math.ceil(options?.ttlSeconds ?? 7 * 86_400));

  const keysToDelete = [
    activeListKey,
    ...Array.from(tokens, (token) => authKey(token)),
  ];

  await Promise.all([
    runRedisCommand((client) => client.set(revokedKey, String(revokedBefore), "EX", revokedTtl)),
    runRedisCommand((client) => client.del(...keysToDelete)),
  ]);
}
