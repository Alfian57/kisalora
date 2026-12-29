/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const { createHash } = require("node:crypto");
const { gunzipSync, gzipSync } = require("node:zlib");

const MAGIC = Buffer.from("KRC1", "ascii");
const FLAG_GZIP = 1;
const GZIP_MIN_BYTES = 2048;
const MAX_REDIS_EXPIRE_SECONDS = 7 * 24 * 60 * 60; // 7 days hard ceiling for volatile cache hygiene
const MAX_L1_ENTRIES = 64;
const MAX_L1_TOTAL_BYTES = 16 * 1024 * 1024; // 16 MB in-process cap
const TAG_SYNC_MIN_INTERVAL_MS = 250;

function streamFromBytes(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

async function consumeStream(stream) {
  const reader = stream.getReader();
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function encodeEntry(meta, payloadBuffer) {
  const useGzip = payloadBuffer.length >= GZIP_MIN_BYTES;
  const body = useGzip ? gzipSync(payloadBuffer) : payloadBuffer;
  const metaBuf = Buffer.from(JSON.stringify(meta), "utf8");
  const header = Buffer.allocUnsafe(4 + 1 + 4);
  MAGIC.copy(header, 0);
  header.writeUInt8(useGzip ? FLAG_GZIP : 0, 4);
  header.writeUInt32BE(metaBuf.length, 5);
  return Buffer.concat([header, metaBuf, body]);
}

function decodeEntry(rawBuffer) {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length < 9) return null;
  if (!rawBuffer.subarray(0, 4).equals(MAGIC)) return null;
  const flags = rawBuffer.readUInt8(4);
  const metaLen = rawBuffer.readUInt32BE(5);
  const bodyStart = 9 + metaLen;
  if (metaLen <= 0 || bodyStart > rawBuffer.length) return null;
  try {
    const meta = JSON.parse(rawBuffer.subarray(9, bodyStart).toString("utf8"));
    const bodySlice = rawBuffer.subarray(bodyStart);
    const bytes = (flags & FLAG_GZIP) !== 0 ? gunzipSync(bodySlice) : bodySlice;
    return {
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      stale: Number(meta.stale) || 0,
      timestamp: Number(meta.timestamp) || 0,
      expire: meta.expire === null ? Infinity : Number(meta.expire) || 0,
      revalidate: Number(meta.revalidate) || 0,
      bytes: new Uint8Array(bytes),
    };
  } catch {
    return null;
  }
}

function computePrefix() {
  const custom = process.env.REDIS_KEY_PREFIX && process.env.REDIS_KEY_PREFIX.trim();
  if (custom) return custom.replace(/:+$/, "");
  const envName =
    (process.env.KISALORA_ENV && process.env.KISALORA_ENV.trim()) ||
    (process.env.NODE_ENV === "production" ? "production" : "development");
  return `kisalora:${envName}:v1`;
}

function entryKey(prefix, cacheKey) {
  const digest = createHash("sha256").update(cacheKey, "utf8").digest("hex");
  return `${prefix}:next:entry:${digest}`;
}

function createNextRedisCacheHandler(options = {}) {
  const prefix = options.prefix || computePrefix();
  const tagsHashKey = `${prefix}:next:tags`;
  const l1 = new Map();
  let l1Bytes = 0;
  const pendingSets = new Map();
  const localTagState = new Map();
  let lastTagSyncAt = 0;

  // Lightweight independent circuit breaker for the handler
  let consecutiveFailures = 0;
  let circuitOpenedAt = 0;
  const FAILURE_THRESHOLD = 5;
  const COOLDOWN_MS = 15_000;

  let redisClient = options.client || null;
  let redisChecked = Boolean(options.client);

  function getClient() {
    if (options.client !== undefined) return options.client;
    if (process.env.NEXT_PHASE === "phase-production-build") return null;
    if (redisChecked) return redisClient;
    redisChecked = true;

    const rawUrl = process.env.REDIS_URL && process.env.REDIS_URL.trim();
    const backend = (process.env.CACHE_BACKEND && process.env.CACHE_BACKEND.trim().toLowerCase()) || (rawUrl ? "redis" : "memory");
    if (backend !== "redis" || !rawUrl) return null;

    try {
      const Redis = require("ioredis");
      const connectTimeout = Number.parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || "2000", 10) || 2000;
      const commandTimeout = Number.parseInt(process.env.REDIS_COMMAND_TIMEOUT_MS || "300", 10) || 300;
      const client = new Redis(rawUrl, {
        lazyConnect: true,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        connectTimeout,
        commandTimeout,
        retryStrategy: (times) => Math.min(times * 250, 5_000),
        tls: rawUrl.startsWith("rediss://") ? {} : undefined,
      });
      client.on("error", () => {
        // Handled cleanly by circuit breaker without crashing Next.js server
      });
      redisClient = client;
    } catch {
      redisClient = null;
    }
    return redisClient;
  }

  function circuitAllows() {
    if (circuitOpenedAt === 0) return true;
    return Date.now() - circuitOpenedAt >= COOLDOWN_MS;
  }

  async function withRedis(fn) {
    const client = getClient();
    if (!client || !circuitAllows()) return null;
    try {
      if (client.status === "wait" && typeof client.connect === "function") {
        await client.connect();
      }
      if (client.status && client.status !== "ready") {
        consecutiveFailures += 1;
        if (consecutiveFailures >= FAILURE_THRESHOLD) circuitOpenedAt = Date.now();
        return null;
      }
      const res = await fn(client);
      consecutiveFailures = 0;
      circuitOpenedAt = 0;
      return res;
    } catch {
      consecutiveFailures += 1;
      if (consecutiveFailures >= FAILURE_THRESHOLD) circuitOpenedAt = Date.now();
      return null;
    }
  }

  function l1Delete(key) {
    const prev = l1.get(key);
    if (prev) {
      l1Bytes = Math.max(0, l1Bytes - prev.bytes.byteLength);
      l1.delete(key);
    }
  }

  function l1Set(key, record) {
    if (record.bytes.byteLength > MAX_L1_TOTAL_BYTES / 4) return;
    const prev = l1.get(key);
    if (prev) {
      l1Bytes -= prev.bytes.byteLength;
      l1.delete(key);
    }
    l1.set(key, record);
    l1Bytes += record.bytes.byteLength;
    while (l1.size > MAX_L1_ENTRIES || l1Bytes > MAX_L1_TOTAL_BYTES) {
      const oldestKey = l1.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = l1.get(oldestKey);
      if (oldest) l1Bytes -= oldest.bytes.byteLength;
      l1.delete(oldestKey);
    }
  }

  function evaluateTagFreshness(entryTimestamp, allTags) {
    const now = Date.now();
    let stale = false;
    for (const tag of allTags) {
      const state = localTagState.get(tag);
      if (!state) continue;
      if (state.expired && state.expired > entryTimestamp && state.expired <= now) {
        return "expired";
      }
      if (state.stale && state.stale > entryTimestamp) {
        stale = true;
      }
    }
    return stale ? "stale" : "fresh";
  }

  return {
    async get(cacheKey, softTags = []) {
      try {
        const pending = pendingSets.get(cacheKey);
        if (pending) await pending;

        let record = l1.get(cacheKey);
        if (record) {
          l1.delete(cacheKey);
          l1.set(cacheKey, record);
        } else {
          const rKey = entryKey(prefix, cacheKey);
          const rawBuf = await withRedis((client) =>
            typeof client.getBuffer === "function" ? client.getBuffer(rKey) : client.get(rKey),
          );
          if (rawBuf) {
            const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf, "base64");
            const decoded = decodeEntry(buf);
            if (decoded) {
              record = decoded;
              l1Set(cacheKey, decoded);
            }
          }
        }

        if (!record) return undefined;

        const allTags = [...record.tags, ...softTags];
        const status = evaluateTagFreshness(record.timestamp, allTags);
        if (status === "expired") {
          l1Delete(cacheKey);
          return undefined;
        }

        return {
          value: streamFromBytes(record.bytes),
          tags: record.tags,
          stale: record.stale,
          timestamp: record.timestamp,
          expire: record.expire,
          revalidate: status === "stale" ? -1 : record.revalidate,
        };
      } catch {
        return undefined;
      }
    },

    async set(cacheKey, pendingEntry) {
      let resolvePending;
      const tracker = new Promise((resolve) => {
        resolvePending = resolve;
      });
      pendingSets.set(cacheKey, tracker);

      try {
        const entry = await pendingEntry;
        const payloadBuffer = await consumeStream(entry.value);
        const record = {
          tags: Array.isArray(entry.tags) ? entry.tags : [],
          stale: entry.stale,
          timestamp: entry.timestamp,
          expire: entry.expire,
          revalidate: entry.revalidate,
          bytes: new Uint8Array(payloadBuffer),
        };
        l1Set(cacheKey, record);

        const serialized = encodeEntry(
          {
            tags: record.tags,
            stale: record.stale,
            timestamp: record.timestamp,
            expire: Number.isFinite(record.expire) ? record.expire : null,
            revalidate: record.revalidate,
          },
          payloadBuffer,
        );

        const ttlSeconds = Number.isFinite(record.expire)
          ? Math.min(MAX_REDIS_EXPIRE_SECONDS, Math.max(1, Math.ceil(record.expire)))
          : MAX_REDIS_EXPIRE_SECONDS;

        const rKey = entryKey(prefix, cacheKey);
        await withRedis((client) => client.set(rKey, serialized, "EX", ttlSeconds));
      } catch {
        // Defensive: never crash response stream when cache write fails
      } finally {
        resolvePending();
        if (pendingSets.get(cacheKey) === tracker) {
          pendingSets.delete(cacheKey);
        }
      }
    },

    async refreshTags() {
      const now = Date.now();
      if (now - lastTagSyncAt < (options.tagSyncIntervalMs ?? TAG_SYNC_MIN_INTERVAL_MS)) {
        return;
      }
      lastTagSyncAt = now;

      const all = await withRedis((client) => client.hgetall(tagsHashKey));
      if (!all || typeof all !== "object") return;
      const staleCutoff = now - MAX_REDIS_EXPIRE_SECONDS * 1000;
      const expiredFields = [];
      for (const [tag, raw] of Object.entries(all)) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            const stale = Number(parsed.stale) || 0;
            const expired = Number(parsed.expired) || 0;
            if (Math.max(stale, expired) < staleCutoff) {
              localTagState.delete(tag);
              expiredFields.push(tag);
              continue;
            }
            if (localTagState.has(tag)) localTagState.delete(tag);
            localTagState.set(tag, { stale, expired });
          }
        } catch {
          const ts = Number(raw);
          if (Number.isFinite(ts) && ts > 0) {
            if (ts < staleCutoff) {
              localTagState.delete(tag);
              expiredFields.push(tag);
            } else {
              if (localTagState.has(tag)) localTagState.delete(tag);
              localTagState.set(tag, { stale: ts, expired: ts });
            }
          }
        }
      }
      while (localTagState.size > 4096) {
        const oldestTag = localTagState.keys().next().value;
        if (oldestTag === undefined) break;
        localTagState.delete(oldestTag);
      }
      if (expiredFields.length > 0) {
        await withRedis((client) => (typeof client.hdel === "function" ? client.hdel(tagsHashKey, ...expiredFields) : null));
      }
    },

    async getExpiration(tags) {
      if (!Array.isArray(tags) || tags.length === 0) return 0;
      let maxExpired = 0;
      for (const tag of tags) {
        const state = localTagState.get(tag);
        if (state && state.expired > maxExpired) {
          maxExpired = state.expired;
        }
      }
      return maxExpired;
    },

    async updateTags(tags, durations) {
      if (!Array.isArray(tags) || tags.length === 0) return;
      const now = Date.now();
      const updates = [];

      for (const tag of tags) {
        const current = localTagState.get(tag) || { stale: 0, expired: 0 };
        const next = { ...current };
        if (durations && durations.expire !== undefined && durations.expire > 0) {
          next.stale = now;
          next.expired = now + durations.expire * 1000;
        } else {
          next.stale = now;
          next.expired = now;
        }
        localTagState.set(tag, next);
        updates.push([tag, JSON.stringify(next)]);
      }

      await withRedis(async (client) => {
        const pipeline = client.pipeline();
        for (const [tag, serialized] of updates) {
          pipeline.hset(tagsHashKey, tag, serialized);
        }
        await pipeline.exec();
        return true;
      });
    },
    async close() {
      if (redisClient && options.client === undefined && typeof redisClient.disconnect === "function") {
        redisClient.disconnect();
        redisClient = null;
      }
    },
  };
}

const defaultHandler = createNextRedisCacheHandler();
defaultHandler.createNextRedisCacheHandler = createNextRedisCacheHandler;

module.exports = defaultHandler;
