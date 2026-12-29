import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mailMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

const dbMocks = vi.hoisted(() => ({
  execute: vi.fn(),
  select: vi.fn(),
}));

const storageMocks = vi.hoisted(() => ({
  checkHealth: vi.fn(),
}));

vi.mock("nodemailer", () => ({
  createTransport: mailMocks.createTransport,
}));

vi.mock("next/server", () => ({
  connection: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/db/client", () => ({
  getDatabase: () => dbMocks,
}));

vi.mock("@/modules/asset/storage-adapter", () => ({
  getAssetStorage: () => storageMocks,
}));

import {
  getAuthConfig,
  getImportPortableMaxBytes,
  getMetricsScrapeToken,
} from "@/lib/config";
import { sendAuthMail } from "@/lib/auth/mail";
import { resetCacheMetricsForTests } from "@/lib/cache/metrics";
import { resetRedisStateForTests, setRedisClientForTests } from "@/lib/cache/redis";
import { GET as getMetrics, resetMetricsCacheForTests } from "@/app/api/internal/metrics/route";
import { GET as getReadyz } from "@/app/readyz/route";
import { FakeRedis } from "../helpers/fake-redis";

const VALID_SECRET = "a".repeat(48);
const VALID_METRICS_TOKEN = "m".repeat(48);

function clearEnv(key: string) {
  vi.stubEnv(key, "");
  delete process.env[key];
}

function makeSelectChain(rows: unknown[]) {
  const chain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    groupBy: vi.fn().mockResolvedValue(rows),
    limit: vi.fn().mockResolvedValue(rows),
    then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
  };
  return chain;
}

describe("production readiness: SMTP auth, upload limits, and internal metrics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMetricsCacheForTests();
    resetCacheMetricsForTests();
    resetRedisStateForTests();
    mailMocks.createTransport.mockReturnValue({ sendMail: mailMocks.sendMail });
    mailMocks.sendMail.mockResolvedValue({ messageId: "msg-1" });
    storageMocks.checkHealth.mockResolvedValue(undefined);
  });

  afterEach(() => {
    resetRedisStateForTests();
    vi.unstubAllEnvs();
  });

  it("parses authenticated SMTP settings and rejects partial credentials", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("APP_URL", "https://kisalora.studio");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("MAIL_TRANSPORT", "smtp");
    vi.stubEnv("SMTP_HOST", "smtp.resend.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("MAIL_FROM", "no-reply@kisalora.studio");
    vi.stubEnv("SMTP_USER", "resend");
    clearEnv("SMTP_PASS");

    expect(() => getAuthConfig()).toThrow("Set both SMTP_USER and SMTP_PASS or leave both empty.");

    vi.stubEnv("SMTP_PASS", "re_test_key_12345");
    vi.stubEnv("SMTP_SECURE", "true");

    const cfg = getAuthConfig();
    expect(cfg.mail).toEqual({
      transport: "smtp",
      host: "smtp.resend.com",
      port: 465,
      from: "no-reply@kisalora.studio",
      user: "resend",
      pass: "re_test_key_12345",
      secure: true,
    });
  });

  it("passes SMTP auth credentials and STARTTLS flags to nodemailer", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("APP_URL", "https://kisalora.studio");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("MAIL_TRANSPORT", "smtp");
    vi.stubEnv("SMTP_HOST", "smtp-relay.brevo.com");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_USER", "user@kisalora.studio");
    vi.stubEnv("SMTP_PASS", "smtp_secret_key");
    vi.stubEnv("MAIL_FROM", "no-reply@kisalora.studio");
    clearEnv("SMTP_SECURE");
    clearEnv("SMTP_REQUIRE_TLS");

    const settings = getAuthConfig();
    await sendAuthMail(settings, "verify", "creator@example.com", "123456");

    expect(mailMocks.createTransport).toHaveBeenCalledWith({
      host: "smtp-relay.brevo.com",
      port: 587,
      secure: false,
      requireTLS: true,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      auth: {
        user: "user@kisalora.studio",
        pass: "smtp_secret_key",
      },
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 8000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  });

  it("uses the same 95 MB portable import cap in every environment", () => {
    clearEnv("IMPORT_PORTABLE_MAX_BYTES");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    expect(getImportPortableMaxBytes()).toBe(95_000_000);

    vi.stubEnv("KISALORA_ENV", "test");
    expect(getImportPortableMaxBytes()).toBe(95_000_000);

    vi.stubEnv("IMPORT_PORTABLE_MAX_BYTES", "50000000");
    expect(getImportPortableMaxBytes()).toBe(95_000_000);

    vi.stubEnv("IMPORT_PORTABLE_MAX_BYTES", "999999999");
    expect(getImportPortableMaxBytes()).toBe(95_000_000);
  });

  it("enforces minimum token length for getMetricsScrapeToken", () => {
    clearEnv("METRICS_SCRAPE_TOKEN");
    expect(getMetricsScrapeToken()).toBeUndefined();

    vi.stubEnv("METRICS_SCRAPE_TOKEN", "short-token");
    expect(getMetricsScrapeToken()).toBeUndefined();

    vi.stubEnv("METRICS_SCRAPE_TOKEN", VALID_METRICS_TOKEN);
    expect(getMetricsScrapeToken()).toBe(VALID_METRICS_TOKEN);
  });

  it("protects /api/internal/metrics with 404 when disabled, 401 on bad token, and 200 on valid Bearer", async () => {
    clearEnv("METRICS_SCRAPE_TOKEN");
    const disabledRes = await getMetrics(new Request("http://localhost:3000/api/internal/metrics"));
    expect(disabledRes.status).toBe(404);

    vi.stubEnv("METRICS_SCRAPE_TOKEN", VALID_METRICS_TOKEN);
    const unauthRes = await getMetrics(new Request("http://localhost:3000/api/internal/metrics"));
    expect(unauthRes.status).toBe(401);

    const wrongRes = await getMetrics(
      new Request("http://localhost:3000/api/internal/metrics", {
        headers: { authorization: `Bearer ${"z".repeat(48)}` },
      }),
    );
    expect(wrongRes.status).toBe(401);

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("APP_URL", "https://kisalora.studio");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("SMTP_HOST", "smtp.resend.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("MAIL_FROM", "no-reply@kisalora.studio");
    clearEnv("MAINTENANCE_GATE_FILE");

    dbMocks.execute
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] })
      .mockResolvedValueOnce({ rows: [{ reserved_jobs: 0, ledger_reserved: 0, negative_grants: 0 }] })
      .mockResolvedValueOnce({ rows: [{ queue: "generation", state: "active", total: 2 }] });

    dbMocks.select
      .mockReturnValueOnce(makeSelectChain([{ lastSeenAt: new Date(Date.now() - 15_000) }]))
      .mockReturnValueOnce(makeSelectChain([{ status: "SUCCEEDED", total: 5 }]))
      .mockReturnValueOnce(makeSelectChain([{ status: "SUCCEEDED", total: 2 }]))
      .mockReturnValueOnce(makeSelectChain([{ status: "READY", total: 1 }]))
      .mockReturnValueOnce(makeSelectChain([{ total: 0 }]))
      .mockReturnValueOnce(makeSelectChain([{ total: 0 }]))
      .mockReturnValueOnce(makeSelectChain([]));

    const okRes = await getMetrics(
      new Request("http://localhost:3000/api/internal/metrics", {
        headers: { authorization: `Bearer ${VALID_METRICS_TOKEN}` },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toContain("text/plain");
    const body = await okRes.text();
    expect(body).toContain("kisalora_up 1");
    expect(body).toContain("kisalora_ready 1");
    expect(body).toContain("kisalora_redis_up 0");
    expect(body).toContain("kisalora_redis_circuit_open 0");
    expect(body).toContain("kisalora_storage_health_ok 1");
    expect(body).toContain("kisalora_credit_invariant_ok 1");
    expect(body).toContain('kisalora_pgboss_jobs{queue="generation",state="active"} 2');
  });

  it("reports Redis health in /readyz (fail-open degraded by default, 503 only when REDIS_REQUIRED=true)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("KISALORA_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379/0");

    const fakeRedis = new FakeRedis();
    setRedisClientForTests(fakeRedis);
    dbMocks.execute.mockResolvedValue({ rows: [{ "?column?": 1 }] });

    const upRes = await getReadyz();
    expect(upRes.status).toBe(200);
    expect(await upRes.json()).toEqual({ status: "ready", cache: "up" });

    // Simulate Redis outage with REDIS_REQUIRED=false (default fail-open)
    fakeRedis.setDown(true);
    vi.stubEnv("REDIS_REQUIRED", "false");
    const degradedRes = await getReadyz();
    expect(degradedRes.status).toBe(200);
    expect(await degradedRes.json()).toEqual({ status: "ready", cache: "degraded" });

    // Opt-in strict mode returns 503 when Redis is down
    vi.stubEnv("REDIS_REQUIRED", "true");
    const downRes = await getReadyz();
    expect(downRes.status).toBe(503);
    expect(await downRes.json()).toEqual({ status: "unavailable", cache: "down" });
  });
});
