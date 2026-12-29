import { recordCacheInvalidation, recordCacheOutcome } from "./metrics";
import { getCacheConfigSafe, isRedisBackendActive, runRedisCommand } from "./redis";
import { buildCacheKey } from "./tags";

const NULL_SENTINEL = "__KISALORA_CACHE_NULL__";
const MAX_L1_ENTRIES = 512;

type CacheEnvelope<T> = {
  v: 1;
  storedAt: number;
  staleAt: number;
  data: T | typeof NULL_SENTINEL;
};

type L1Entry = {
  value: unknown;
  expiresAt: number;
  staleAt: number;
  tags: readonly string[];
};

type LocalCacheState = {
  l1: Map<string, L1Entry>;
  tagVersions: Map<string, number>;
  inFlight: Map<string, Promise<unknown>>;
  revalidating: Set<string>;
};

const globalLocal = globalThis as typeof globalThis & {
  __kisaloraLocalCache?: LocalCacheState;
};

function local(): LocalCacheState {
  if (!globalLocal.__kisaloraLocalCache) {
    globalLocal.__kisaloraLocalCache = {
      l1: new Map(),
      tagVersions: new Map(),
      inFlight: new Map(),
      revalidating: new Set(),
    };
  }
  return globalLocal.__kisaloraLocalCache;
}

function l1Get(key: string): L1Entry | undefined {
  const map = local().l1;
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  // LRU touch
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function l1Set(key: string, entry: L1Entry): void {
  const map = local().l1;
  if (map.has(key)) map.delete(key);
  map.set(key, entry);
  while (map.size > MAX_L1_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function applyJitter(ttlSeconds: number, jitterRatio = 0.1): number {
  const safe = Math.max(1, Math.round(ttlSeconds));
  if (jitterRatio <= 0 || safe <= 2) return safe;
  const factor = 1 + (Math.random() * 2 - 1) * jitterRatio;
  return Math.max(1, Math.round(safe * factor));
}

async function resolveTagVersionSuffix(prefix: string, tags: readonly string[]): Promise<string> {
  if (tags.length === 0) return "";
  const sortedTags = [...new Set(tags)].sort();

  if (isRedisBackendActive()) {
    const tagKeys = sortedTags.map((tag) => buildCacheKey(prefix, "tag", "ver", tag));
    const versions = await runRedisCommand((client) => client.mget(...tagKeys));
    if (versions) {
      return `tv:${versions.map((v) => v ?? "0").join(".")}`;
    }
  }

  const localVersions = local().tagVersions;
  return `tv:${sortedTags.map((tag) => String(localVersions.get(tag) ?? 0)).join(".")}`;
}

function unwrapEnvelope<T>(raw: string): { value: T; staleAt: number } | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (parsed.v !== 1 || typeof parsed.staleAt !== "number" || !("data" in parsed)) {
      return null;
    }
    const value = (parsed.data === NULL_SENTINEL ? null : parsed.data) as T;
    return { value, staleAt: parsed.staleAt };
  } catch {
    return null;
  }
}

export type CachedReadOptions<T> = {
  namespace: string;
  key: string;
  tags?: readonly string[];
  ttlSeconds: number;
  staleSeconds?: number;
  l1TtlSeconds?: number;
  negativeTtlSeconds?: number;
  jitterRatio?: number;
  loader: () => Promise<T>;
};

export async function cachedRead<T>(options: CachedReadOptions<T>): Promise<T> {
  const cfg = getCacheConfigSafe();
  if (cfg.backend === "off") {
    recordCacheOutcome(options.namespace, "bypass");
    return options.loader();
  }

  const tags = options.tags ?? [];
  const prefix = cfg.keyPrefix;
  const redisActive = isRedisBackendActive();
  const baseKey = buildCacheKey(prefix, options.namespace, options.key);

  const l1TtlMs = (options.l1TtlSeconds ?? (redisActive ? 0 : options.ttlSeconds)) * 1_000;
  const staleWindowMs = (options.staleSeconds ?? options.ttlSeconds) * 1_000;

  // Resolve current tag version suffix (O(1) MGET in Redis or instant local Map lookup)
  const tagSuffix = await resolveTagVersionSuffix(prefix, tags);
  const fullKey = tagSuffix ? `${baseKey}:${tagSuffix}` : baseKey;

  // 1. Check L1 in-process micro-LRU (or primary memory cache when CACHE_BACKEND=memory)
  if (l1TtlMs > 0) {
    const hit = l1Get(fullKey);
    if (hit !== undefined) {
      if (hit.staleAt > Date.now()) {
        recordCacheOutcome(options.namespace, "hit");
        return hit.value as T;
      }
      // L1 stale-while-revalidate
      recordCacheOutcome(options.namespace, "stale");
      triggerBackgroundRefresh(fullKey, options, tags, l1TtlMs, staleWindowMs, redisActive);
      return hit.value as T;
    }
  }

  // 2. Check L2 Redis when enabled
  if (redisActive) {
    const raw = await runRedisCommand((client) => client.get(fullKey));
    if (raw !== null) {
      const unwrapped = unwrapEnvelope<T>(raw);
      if (unwrapped) {
        const now = Date.now();
        if (l1TtlMs > 0) {
          l1Set(fullKey, {
            value: unwrapped.value,
            expiresAt: now + l1TtlMs,
            staleAt: Math.min(unwrapped.staleAt, now + l1TtlMs),
            tags,
          });
        }
        if (unwrapped.staleAt > now) {
          recordCacheOutcome(options.namespace, "hit");
          return unwrapped.value;
        }
        // L2 stale-while-revalidate: serve immediately, refresh once in background
        recordCacheOutcome(options.namespace, "stale");
        triggerBackgroundRefresh(fullKey, options, tags, l1TtlMs, staleWindowMs, redisActive);
        return unwrapped.value;
      }
    }
  }

  // 3. Cache miss — coalesce concurrent misses via singleflight
  recordCacheOutcome(options.namespace, "miss");
  return loadAndStore(fullKey, options, tags, l1TtlMs, staleWindowMs, redisActive);
}

function triggerBackgroundRefresh<T>(
  fullKey: string,
  options: CachedReadOptions<T>,
  tags: readonly string[],
  l1TtlMs: number,
  staleWindowMs: number,
  redisActive: boolean,
): void {
  const revalidating = local().revalidating;
  if (revalidating.has(fullKey)) return;
  revalidating.add(fullKey);
  void loadAndStore(fullKey, options, tags, l1TtlMs, staleWindowMs, redisActive)
    .catch(() => {
      recordCacheOutcome(options.namespace, "error");
    })
    .finally(() => {
      revalidating.delete(fullKey);
    });
}

async function loadAndStore<T>(
  fullKey: string,
  options: CachedReadOptions<T>,
  tags: readonly string[],
  l1TtlMs: number,
  staleWindowMs: number,
  redisActive: boolean,
): Promise<T> {
  const inflight = local().inFlight;
  const existing = inflight.get(fullKey);
  if (existing) {
    return existing as Promise<T>;
  }

  const work = (async () => {
    const value = await options.loader();
    const isNullish = value === null || value === undefined;
    if (isNullish && options.negativeTtlSeconds === undefined) {
      return value;
    }

    const effectiveTtl = isNullish
      ? applyJitter(options.negativeTtlSeconds!, options.jitterRatio ?? 0.1)
      : applyJitter(options.ttlSeconds, options.jitterRatio ?? 0.1);
    const now = Date.now();
    const staleAt = isNullish ? now + effectiveTtl * 1_000 : now + Math.min(staleWindowMs, effectiveTtl * 1_000);

    if (l1TtlMs > 0) {
      const effectiveL1Ms = Math.min(l1TtlMs, effectiveTtl * 1_000);
      l1Set(fullKey, {
        value,
        expiresAt: now + effectiveL1Ms,
        staleAt: Math.min(staleAt, now + effectiveL1Ms),
        tags,
      });
    }

    if (redisActive) {
      const envelope: CacheEnvelope<T> = {
        v: 1,
        storedAt: now,
        staleAt,
        data: isNullish ? NULL_SENTINEL : value,
      };
      const serialized = JSON.stringify(envelope);
      await runRedisCommand((client) => client.set(fullKey, serialized, "EX", effectiveTtl));
    }

    return value;
  })();

  inflight.set(fullKey, work);
  try {
    return await work;
  } finally {
    if (inflight.get(fullKey) === work) {
      inflight.delete(fullKey);
    }
  }
}

export async function invalidateCacheTags(
  tags: readonly string[],
  options?: { revalidateNext?: boolean },
): Promise<void> {
  const uniqueTags = [...new Set(tags.filter((t) => t.trim().length > 0))];
  if (uniqueTags.length === 0) return;

  const loc = local();
  const tagSet = new Set(uniqueTags);

  // 1. Immediate local L1 eviction + local version bump (bounded LRU cap prevents unbounded growth)
  for (const tag of uniqueTags) {
    const nextVersion = (loc.tagVersions.get(tag) ?? 0) + 1;
    if (loc.tagVersions.has(tag)) loc.tagVersions.delete(tag);
    loc.tagVersions.set(tag, nextVersion);
    recordCacheInvalidation(tag);
  }
  while (loc.tagVersions.size > 4096) {
    const oldestTag = loc.tagVersions.keys().next().value;
    if (oldestTag === undefined) break;
    loc.tagVersions.delete(oldestTag);
  }
  for (const [key, entry] of loc.l1.entries()) {
    if (entry.tags.some((t) => tagSet.has(t))) {
      loc.l1.delete(key);
    }
  }

  // 2. O(k) atomic Redis pipeline: bump tag versions + Next.js distributed tag timestamps
  if (isRedisBackendActive()) {
    const cfg = getCacheConfigSafe();
    const now = Date.now();
    const nextTagsHashKey = buildCacheKey(cfg.keyPrefix, "next", "tags");
    const nextTimestampValue = JSON.stringify({ stale: now, expired: now });

    await runRedisCommand(async (client) => {
      const pipeline = client.pipeline();
      const tagTtlSeconds = 7 * 86_400;
      for (const tag of uniqueTags) {
        const verKey = buildCacheKey(cfg.keyPrefix, "tag", "ver", tag);
        pipeline.incr(verKey);
        pipeline.expire?.(verKey, tagTtlSeconds);
        pipeline.hset(nextTagsHashKey, tag, nextTimestampValue);
      }
      pipeline.expire?.(nextTagsHashKey, tagTtlSeconds);
      await pipeline.exec();
      return true;
    });
  }

  // 3. Optional immediate Next.js cache revalidation inside Web runtime
  if (options?.revalidateNext) {
    try {
      const nextCache = await import("next/cache");
      for (const tag of uniqueTags) {
        nextCache.revalidateTag(tag, { expire: 0 });
      }
    } catch {
      // Safe no-op outside Next.js request/route context (e.g., worker or unit tests)
    }
  }
}

export async function cacheGetRaw(namespace: string, key: string): Promise<string | null> {
  const cfg = getCacheConfigSafe();
  if (cfg.backend === "off") return null;
  const fullKey = buildCacheKey(cfg.keyPrefix, namespace, key);
  if (!isRedisBackendActive()) {
    const hit = l1Get(fullKey);
    return typeof hit?.value === "string" ? hit.value : null;
  }
  return runRedisCommand((client) => client.get(fullKey));
}

export async function cacheSetRaw(
  namespace: string,
  key: string,
  value: string,
  ttlSeconds: number,
): Promise<boolean> {
  const cfg = getCacheConfigSafe();
  if (cfg.backend === "off") return false;
  const safeTtl = Math.max(1, Math.round(ttlSeconds));
  const fullKey = buildCacheKey(cfg.keyPrefix, namespace, key);
  if (!isRedisBackendActive()) {
    const now = Date.now();
    l1Set(fullKey, { value, expiresAt: now + safeTtl * 1_000, staleAt: now + safeTtl * 1_000, tags: [] });
    return true;
  }
  const result = await runRedisCommand((client) => client.set(fullKey, value, "EX", safeTtl));
  return result === "OK";
}

export async function cacheDeleteRaw(namespace: string, key: string): Promise<void> {
  const cfg = getCacheConfigSafe();
  const fullKey = buildCacheKey(cfg.keyPrefix, namespace, key);
  local().l1.delete(fullKey);
  if (!isRedisBackendActive()) return;
  await runRedisCommand((client) => client.del(fullKey));
}

export function clearLocalCacheForTests(): void {
  const loc = local();
  loc.l1.clear();
  loc.tagVersions.clear();
  loc.inFlight.clear();
  loc.revalidating.clear();
}
