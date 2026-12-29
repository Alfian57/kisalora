import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { startTestDatabase } from "./database";

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

import { GET as getMetrics } from "@/app/api/internal/metrics/route";
import { GET as getReadyz } from "@/app/readyz/route";

describe("/readyz & /api/internal/metrics with real PostgreSQL (TEST-P2-5, BUG-054)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  const envBackup: Record<string, string | undefined> = {};
  const keys = ["METRICS_SCRAPE_TOKEN", "REDIS_REQUIRED", "CACHE_BACKEND", "REDIS_URL"];
  const VALID_TOKEN = "metrics-token-1234567890-abcdefghijklmnopqrstuvwxyz";

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  beforeEach(() => {
    for (const k of keys) envBackup[k] = process.env[k];
  });

  afterEach(() => {
    for (const k of keys) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("returns 200 from /readyz against live test database", async () => {
    const res = await getReadyz();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; cache?: string };
    expect(body.status).toBe("ready");
  });

  it("scrapes Prometheus metrics against real DB without mocked query chains and includes process-local cache metrics", async () => {
    process.env.METRICS_SCRAPE_TOKEN = VALID_TOKEN;

    const unauth = await getMetrics(new Request("http://localhost:3000/api/internal/metrics"));
    expect(unauth.status).toBe(401);

    const res = await getMetrics(
      new Request("http://localhost:3000/api/internal/metrics", {
        headers: { authorization: `Bearer ${VALID_TOKEN}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text).toContain("kisalora_up 1");
    expect(text).toContain("kisalora_credit_invariant_ok");
    expect(text).toContain("kisalora_redis_circuit_open");
    expect(text).toContain("kisalora_cache_requests_total");
    expect(text).toContain("kisalora_cache_invalidations_total");
  });
});
