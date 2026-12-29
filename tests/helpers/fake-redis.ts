import type { RedisLike, RedisPipelineLike } from "@/lib/cache/redis";

type StoredValue = {
  data: Buffer;
  expiresAt: number | null;
};

/**
 * Deterministic in-memory Redis implementation for unit tests.
 * Supports string/buffer commands, hashes, pipelines, TTL expiration,
 * simulated outages, and all Lua scripts used by Kisalora.
 */
export class FakeRedis implements RedisLike {
  status = "ready";
  private strings = new Map<string, StoredValue>();
  private hashes = new Map<string, Map<string, string>>();
  private down = false;
  private failRemaining = 0;
  private nowOffsetMs = 0;
  commandCount = 0;

  private now(): number {
    return Date.now() + this.nowOffsetMs;
  }

  advanceTime(ms: number): void {
    this.nowOffsetMs += ms;
  }

  setDown(down: boolean): void {
    this.down = down;
  }

  failNext(count: number): void {
    this.failRemaining = count;
  }

  inspectStrings(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [k, v] of this.strings.entries()) {
      if (v.expiresAt !== null && v.expiresAt <= this.now()) continue;
      out.set(k, v.data.toString("utf8"));
    }
    return out;
  }

  inspectHashes(): Map<string, Record<string, string>> {
    const out = new Map<string, Record<string, string>>();
    for (const [k, h] of this.hashes.entries()) {
      out.set(k, Object.fromEntries(h.entries()));
    }
    return out;
  }

  private assertUp(): void {
    this.commandCount += 1;
    if (this.failRemaining > 0) {
      this.failRemaining -= 1;
      throw new Error("Simulated transient Redis error");
    }
    if (this.down) {
      throw new Error("Simulated Redis outage");
    }
  }

  private readEntry(key: string): StoredValue | undefined {
    const entry = this.strings.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.strings.delete(key);
      return undefined;
    }
    return entry;
  }

  async connect(): Promise<void> {
    this.assertUp();
    this.status = "ready";
  }

  async get(key: string): Promise<string | null> {
    this.assertUp();
    const entry = this.readEntry(key);
    return entry ? entry.data.toString("utf8") : null;
  }

  async getBuffer(key: string): Promise<Buffer | null> {
    this.assertUp();
    const entry = this.readEntry(key);
    return entry ? Buffer.from(entry.data) : null;
  }

  async mget(...keys: string[]): Promise<Array<string | null>> {
    this.assertUp();
    return keys.map((k) => {
      const entry = this.readEntry(k);
      return entry ? entry.data.toString("utf8") : null;
    });
  }

  async set(key: string, value: string | Buffer, ...args: Array<string | number>): Promise<string | null> {
    this.assertUp();
    let expiresAt: number | null = null;
    for (let i = 0; i < args.length; i += 1) {
      const flag = String(args[i]).toUpperCase();
      if (flag === "EX" && args[i + 1] !== undefined) {
        expiresAt = this.now() + Number(args[i + 1]) * 1_000;
        i += 1;
      } else if (flag === "PX" && args[i + 1] !== undefined) {
        expiresAt = this.now() + Number(args[i + 1]);
        i += 1;
      }
    }
    const buf = Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value, "utf8");
    this.strings.set(key, { data: buf, expiresAt });
    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    this.assertUp();
    let removed = 0;
    for (const k of keys) {
      if (this.strings.delete(k)) removed += 1;
      if (this.hashes.delete(k)) removed += 1;
    }
    return removed;
  }

  async incr(key: string): Promise<number> {
    this.assertUp();
    const current = this.readEntry(key);
    const next = (current ? Number.parseInt(current.data.toString("utf8"), 10) || 0 : 0) + 1;
    this.strings.set(key, {
      data: Buffer.from(String(next), "utf8"),
      expiresAt: current?.expiresAt ?? null,
    });
    return next;
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    this.assertUp();
    const map = this.hashes.get(key);
    return map ? Object.fromEntries(map.entries()) : {};
  }

  async hmget(key: string, ...fields: string[]): Promise<Array<string | null>> {
    this.assertUp();
    const map = this.hashes.get(key);
    return fields.map((f) => map?.get(f) ?? null);
  }

  async hincrby(key: string, field: string, increment: number): Promise<number> {
    this.assertUp();
    let map = this.hashes.get(key);
    if (!map) {
      map = new Map();
      this.hashes.set(key, map);
    }
    const current = Number.parseInt(map.get(field) ?? "0", 10) || 0;
    const next = current + increment;
    map.set(field, String(next));
    return next;
  }

  async hset(key: string, ...args: Array<string | number>): Promise<number> {
    this.assertUp();
    let map = this.hashes.get(key);
    if (!map) {
      map = new Map();
      this.hashes.set(key, map);
    }
    let added = 0;
    for (let i = 0; i + 1 < args.length; i += 2) {
      const f = String(args[i]);
      const v = String(args[i + 1]);
      if (!map.has(f)) added += 1;
      map.set(f, v);
    }
    return added;
  }

  async eval(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown> {
    this.assertUp();
    const keys = args.slice(0, numkeys).map(String);
    const argv = args.slice(numkeys).map(String);
    const key = keys[0] ?? "";

    // 1. Atomic fixed-window rate limit Lua (PEXPIRE + PTTL)
    if (script.includes("PEXPIRE") && script.includes("PTTL")) {
      const windowMs = Number.parseInt(argv[0] ?? "60000", 10);
      const existing = this.readEntry(key);
      const next = (existing ? Number.parseInt(existing.data.toString("utf8"), 10) || 0 : 0) + 1;
      const expiresAt = existing?.expiresAt ?? this.now() + windowMs;
      this.strings.set(key, { data: Buffer.from(String(next), "utf8"), expiresAt });
      const pttl = Math.max(0, expiresAt - this.now());
      return [next, pttl];
    }

    // 2. Better Auth atomic getAndDelete Lua
    if (script.includes('redis.call("GET"') && script.includes('redis.call("DEL"')) {
      const existing = this.readEntry(key);
      if (!existing) return null;
      this.strings.delete(key);
      return existing.data.toString("utf8");
    }

    // 3. Better Auth atomic fixed-window increment Lua (EXPIRE)
    if (script.includes('redis.call("INCR"') && script.includes('redis.call("EXPIRE"')) {
      const ttlSeconds = Number.parseInt(argv[0] ?? "60", 10);
      const existing = this.readEntry(key);
      const next = (existing ? Number.parseInt(existing.data.toString("utf8"), 10) || 0 : 0) + 1;
      const expiresAt = existing?.expiresAt ?? this.now() + ttlSeconds * 1_000;
      this.strings.set(key, { data: Buffer.from(String(next), "utf8"), expiresAt });
      return next;
    }

    // 4. Portfolio buffered views atomic drain Lua (HGETALL + DEL)
    if (script.includes('redis.call("HGETALL"') && script.includes('redis.call("DEL"')) {
      const map = this.hashes.get(key);
      if (!map || map.size === 0) return [];
      const flat: string[] = [];
      for (const [field, val] of map.entries()) {
        flat.push(field, val);
      }
      this.hashes.delete(key);
      return flat;
    }

    throw new Error(`Unsupported Lua script in FakeRedis: ${script.slice(0, 80)}`);
  }

  async ping(): Promise<string> {
    this.assertUp();
    return "PONG";
  }

  async info(section?: string): Promise<string> {
    this.assertUp();
    if (section === "memory") {
      return "used_memory:1048576\r\nmaxmemory:134217728\r\n";
    }
    return "redis_version:7.4.0\r\n";
  }

  pipeline(): RedisPipelineLike {
    const ops: Array<() => Promise<unknown>> = [];
    const pipe: RedisPipelineLike = {
      incr: (key) => {
        ops.push(() => this.incr(key));
        return pipe;
      },
      hset: (key, field, value) => {
        ops.push(() => this.hset(key, field, value));
        return pipe;
      },
      set: (key, value, mode, duration) => {
        ops.push(() =>
          mode && duration !== undefined
            ? this.set(key, value, mode, duration)
            : this.set(key, value),
        );
        return pipe;
      },
      expire: (key, seconds) => {
        ops.push(async () => {
          this.assertUp();
          const entry = this.strings.get(key);
          if (entry) {
            entry.expiresAt = this.now() + seconds * 1_000;
            return 1;
          }
          return 0;
        });
        return pipe;
      },
      del: (...keys) => {
        ops.push(() => this.del(...keys));
        return pipe;
      },
      exec: async () => {
        const results: Array<[Error | null, unknown]> = [];
        for (const op of ops) {
          try {
            results.push([null, await op()]);
          } catch (err) {
            results.push([err instanceof Error ? err : new Error(String(err)), null]);
          }
        }
        return results;
      },
    };
    return pipe;
  }

  async quit(): Promise<string> {
    this.status = "end";
    return "OK";
  }

  disconnect(): void {
    this.status = "end";
  }
}
