import Redis from "ioredis";
import { getCacheConfig, type CacheBackend, type RedisCacheConfig } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { CircuitBreaker, type CircuitSnapshot } from "./circuit-breaker";

const log = createLogger("redis");

export interface RedisPipelineLike {
  incr(key: string): this;
  hset(key: string, field: string, value: string): this;
  set(key: string, value: string, mode?: "EX" | "PX", duration?: number): this;
  expire?(key: string, seconds: number): this;
  del(...keys: string[]): this;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

export interface RedisLike {
  readonly status?: string;
  connect?: () => Promise<void>;
  get(key: string): Promise<string | null>;
  getBuffer?(key: string): Promise<Buffer | null>;
  mget(...keys: string[]): Promise<Array<string | null>>;
  set(key: string, value: string | Buffer, ...args: Array<string | number>): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  hmget(key: string, ...fields: string[]): Promise<Array<string | null>>;
  hincrby(key: string, field: string, increment: number): Promise<number>;
  hset(key: string, ...args: Array<string | number>): Promise<number>;
  eval(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
  ping(): Promise<string>;
  info(section?: string): Promise<string>;
  pipeline(): RedisPipelineLike;
  quit(): Promise<string>;
  disconnect(): void;
}

export type RedisHealthStatus = {
  backend: CacheBackend;
  ok: boolean;
  circuitOpen: boolean;
  latencyMs: number | null;
  memory?: {
    usedBytes: number;
    maxBytes: number;
  };
};

type GlobalRedisState = {
  client: Redis | null;
  url: string | null;
  breaker: CircuitBreaker;
  lastErrorLogAt: number;
  testClientOverride: RedisLike | null | undefined;
};

const globalRedis = globalThis as typeof globalThis & {
  __kisaloraRedisState?: GlobalRedisState;
};

function state(): GlobalRedisState {
  if (!globalRedis.__kisaloraRedisState) {
    globalRedis.__kisaloraRedisState = {
      client: null,
      url: null,
      breaker: new CircuitBreaker({
        failureThreshold: 5,
        windowMs: 10_000,
        cooldownMs: 15_000,
      }),
      lastErrorLogAt: 0,
      testClientOverride: undefined,
    };
  }
  return globalRedis.__kisaloraRedisState;
}

function logThrottledError(message: string, err: unknown): void {
  const s = state();
  const now = Date.now();
  if (now - s.lastErrorLogAt < 10_000) return;
  s.lastErrorLogAt = now;
  log.warn(message, {
    error: err instanceof Error ? err.message : String(err),
  });
}

export function getCacheConfigSafe(): RedisCacheConfig {
  try {
    return getCacheConfig();
  } catch (err) {
    logThrottledError("Invalid Redis cache configuration; falling back to memory mode.", err);
    return {
      backend: "memory",
      url: undefined,
      keyPrefix: "kisalora:fallback:v1",
      required: false,
      connectTimeoutMs: 2_000,
      commandTimeoutMs: 300,
    };
  }
}

export function isRedisBackendActive(): boolean {
  const s = state();
  if (s.testClientOverride !== undefined) {
    return s.testClientOverride !== null;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  const cfg = getCacheConfigSafe();
  return cfg.backend === "redis" && Boolean(cfg.url);
}

export function getRedisClient(): RedisLike | null {
  const s = state();
  if (s.testClientOverride !== undefined) {
    return s.testClientOverride;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return null;
  }

  const cfg = getCacheConfigSafe();
  if (cfg.backend !== "redis" || !cfg.url) {
    return null;
  }

  if (s.client && s.url === cfg.url) {
    return s.client as unknown as RedisLike;
  }

  if (s.client) {
    try {
      s.client.disconnect();
    } catch {
      // Ignore cleanup errors on URL change
    }
    s.client = null;
    s.url = null;
  }

  const client = new Redis(cfg.url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: cfg.connectTimeoutMs,
    commandTimeout: cfg.commandTimeoutMs,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 250, 5_000),
    tls: cfg.url.startsWith("rediss://") ? {} : undefined,
  });

  client.on("error", (err) => {
    logThrottledError("Redis client error", err);
  });

  s.client = client;
  s.url = cfg.url;
  return client as unknown as RedisLike;
}

function readClientStatus(client: RedisLike): string | undefined {
  return client.status;
}

async function ensureConnected(client: RedisLike): Promise<boolean> {
  const initialStatus = readClientStatus(client);
  if (!initialStatus || initialStatus === "ready") return true;
  if (initialStatus === "wait" && typeof client.connect === "function") {
    await client.connect();
    return readClientStatus(client) === "ready";
  }
  return initialStatus === "ready";
}

export async function runRedisCommand<T>(
  operation: (client: RedisLike) => Promise<T>,
  options?: { bypassBreaker?: boolean },
): Promise<T | null> {
  const client = getRedisClient();
  if (!client) return null;

  const s = state();
  if (!options?.bypassBreaker && !s.breaker.canAttempt()) {
    return null;
  }

  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      if (!options?.bypassBreaker) s.breaker.recordFailure();
      return null;
    }
    const result = await operation(client);
    s.breaker.recordSuccess();
    return result;
  } catch (err) {
    const tripped = s.breaker.recordFailure();
    logThrottledError(
      tripped ? "Redis circuit breaker opened after repeated failures" : "Redis command failed",
      err,
    );
    return null;
  }
}

export function getRedisCircuitSnapshot(): CircuitSnapshot {
  return state().breaker.getSnapshot();
}

function parseRedisMemoryInfo(infoText: string): { usedBytes: number; maxBytes: number } | undefined {
  let usedBytes: number | null = null;
  let maxBytes: number | null = null;
  for (const line of infoText.split(/\r?\n/)) {
    if (line.startsWith("used_memory:")) {
      const parsed = Number.parseInt(line.slice("used_memory:".length), 10);
      if (Number.isFinite(parsed) && parsed >= 0) usedBytes = parsed;
    } else if (line.startsWith("maxmemory:")) {
      const parsed = Number.parseInt(line.slice("maxmemory:".length), 10);
      if (Number.isFinite(parsed) && parsed >= 0) maxBytes = parsed;
    }
  }
  if (usedBytes === null) return undefined;
  return { usedBytes, maxBytes: maxBytes ?? 0 };
}

export async function pingRedis(): Promise<RedisHealthStatus> {
  const cfg = getCacheConfigSafe();
  const s = state();

  if (s.testClientOverride === undefined && (cfg.backend !== "redis" || !cfg.url)) {
    return {
      backend: cfg.backend,
      ok: false,
      circuitOpen: false,
      latencyMs: null,
    };
  }

  const client = getRedisClient();
  if (!client) {
    return {
      backend: cfg.backend,
      ok: false,
      circuitOpen: s.breaker.getSnapshot().state === "open",
      latencyMs: null,
    };
  }

  const startedAt = Date.now();
  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      return {
        backend: "redis",
        ok: false,
        circuitOpen: s.breaker.getSnapshot().state === "open",
        latencyMs: Date.now() - startedAt,
      };
    }
    const pong = await client.ping();
    const ok = pong === "PONG";
    if (ok) s.breaker.recordSuccess();
    let memory: { usedBytes: number; maxBytes: number } | undefined;
    if (ok) {
      try {
        const infoText = await client.info("memory");
        memory = parseRedisMemoryInfo(infoText);
      } catch {
        // INFO may be restricted on managed Redis; ignore non-fatally
      }
    }
    return {
      backend: "redis",
      ok,
      circuitOpen: s.breaker.getSnapshot().state === "open",
      latencyMs: Date.now() - startedAt,
      memory,
    };
  } catch (err) {
    s.breaker.recordFailure();
    logThrottledError("Redis health ping failed", err);
    return {
      backend: "redis",
      ok: false,
      circuitOpen: s.breaker.getSnapshot().state === "open",
      latencyMs: Date.now() - startedAt,
    };
  }
}

export async function closeRedis(): Promise<void> {
  const s = state();
  const client = s.client;
  s.client = null;
  s.url = null;
  if (!client) return;
  try {
    if (client.status === "ready" || client.status === "connect") {
      await client.quit();
    } else {
      client.disconnect();
    }
  } catch {
    try {
      client.disconnect();
    } catch {
      // Ignore final disconnect error
    }
  }
}

export function setRedisClientForTests(client: RedisLike | null | undefined): void {
  const s = state();
  s.testClientOverride = client;
  s.breaker.reset();
}

export function resetRedisStateForTests(): void {
  const s = state();
  s.testClientOverride = undefined;
  s.breaker.reset();
  s.lastErrorLogAt = 0;
}
