import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("next/server", () => ({
  connection: async () => {},
}));

import { ApiError } from "@/lib/api-error";
import {
  generationAvailable,
  getAuthConfig,
  getS3StorageConfig,
  getStorageBackend,
  paymentAvailable,
  shouldUseLocalAccelRedirect,
  simulationEnabled,
} from "@/lib/config";
import {
  apiListResponse,
  apiResponse,
  readJson,
  requireSameOrigin,
} from "@/lib/http";

const VALID_SECRET = "a".repeat(32);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clearEnv(name: string) {
  vi.stubEnv(name, "");
  delete process.env[name];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("lib/http apiResponse and apiListResponse", () => {
  it("wraps success data with requestId and private no-store header", async () => {
    const res = await apiResponse(() => ({ ok: true }), 201);
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(body.data).toEqual({ ok: true });
    expect(body.meta.requestId).toMatch(UUID_RE);
  });

  it("wraps list items with nextCursor, hasMore, and requestId", async () => {
    const page = await apiListResponse(async () => ({ items: [1, 2], nextCursor: "c2" }));
    const pageBody = await page.json();

    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(pageBody.data).toEqual([1, 2]);
    expect(pageBody.meta).toMatchObject({ nextCursor: "c2", hasMore: true });
    expect(pageBody.meta.requestId).toMatch(UUID_RE);

    const last = await apiListResponse(async () => ({ items: [3], nextCursor: null }));
    const lastBody = await last.json();

    expect(lastBody.meta).toMatchObject({ nextCursor: null, hasMore: false });
  });

  it("serializes ApiError status, code, messageKey, and Retry-After header", async () => {
    const res = await apiResponse(() => {
      throw new ApiError(429, "RATE_LIMITED", "errors.rateLimited", 15);
    });
    const body = await res.json();

    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("retry-after")).toBe("15");
    expect(body.error).toEqual({ code: "RATE_LIMITED", messageKey: "errors.rateLimited" });
    expect(body.meta.requestId).toMatch(UUID_RE);
  });

  it("maps ZodError and SyntaxError to 400 VALIDATION_ERROR", async () => {
    const zodRes = await apiResponse(() => {
      z.object({ name: z.string() }).parse({});
    });
    const syntaxRes = await apiResponse(() => {
      JSON.parse("{broken");
    });

    for (const res of [zodRes, syntaxRes]) {
      const body = await res.json();
      expect(res.status).toBe(400);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(body.error).toEqual({ code: "VALIDATION_ERROR", messageKey: "errors.validation" });
      expect(body.meta.requestId).toMatch(UUID_RE);
    }
  });

  it("maps unknown errors to 500 INTERNAL_ERROR without leaking message or stack", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secretDetail = "db-password-leak-sentinel";
    const res = await apiResponse(() => {
      throw new Error(secretDetail);
    });
    const raw = await res.text();
    const body = JSON.parse(raw);

    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(body.error).toEqual({ code: "INTERNAL_ERROR", messageKey: "errors.internal" });
    expect(body.meta.requestId).toMatch(UUID_RE);
    expect(raw).not.toContain(secretDetail);
    expect(raw).not.toContain("stack");
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(secretDetail);
  });
});

describe("lib/http readJson", () => {
  it("rejects non-JSON Content-Type with 415 UNSUPPORTED_MEDIA", async () => {
    const req = new Request("https://kisalora.test/api/v1/demo", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ hello: "world" }),
    });

    await expect(readJson(req)).rejects.toMatchObject({
      status: 415,
      code: "UNSUPPORTED_MEDIA",
    });
  });

  it("rejects oversized Content-Length with 413 PAYLOAD_TOO_LARGE", async () => {
    const req = new Request("https://kisalora.test/api/v1/demo", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "100",
      },
      body: "{}",
    });

    await expect(readJson(req, 32)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("rejects missing request body with SyntaxError", async () => {
    const req = new Request("https://kisalora.test/api/v1/demo", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });

    await expect(readJson(req)).rejects.toBeInstanceOf(SyntaxError);
  });

  it("enforces streaming byte limit when Content-Length is omitted or understated", async () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"a":"'));
        controller.enqueue(encoder.encode("x".repeat(40)));
        controller.enqueue(encoder.encode('"}'));
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const req = new Request("https://kisalora.test/api/v1/demo", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "5",
      },
      body: stream,
      duplex: "half",
    } as RequestInit);

    await expect(readJson(req, 20)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
    expect(cancelled).toBe(true);
  });

  it("accepts valid UTF-8 JSON with charset parameter split across chunks", async () => {
    const encoded = new TextEncoder().encode(JSON.stringify({ title: "Kisalora — cerita ✨" }));
    const split = encoded.findIndex((b) => b >= 0x80) + 1;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoded.slice(0, split));
        controller.enqueue(encoded.slice(split));
        controller.close();
      },
    });
    const req = new Request("https://kisalora.test/api/v1/demo", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: stream,
      duplex: "half",
    } as RequestInit);

    await expect(readJson(req)).resolves.toEqual({ title: "Kisalora — cerita ✨" });
  });
});

describe("lib/http requireSameOrigin", () => {
  it("allows matching Origin and rejects missing or mismatched Origin against request.url", () => {
    clearEnv("APP_URL");

    const ok = new Request("https://kisalora.test/api/v1/demo", {
      headers: { origin: "https://kisalora.test" },
    });
    expect(() => requireSameOrigin(ok)).not.toThrow();

    const missing = new Request("https://kisalora.test/api/v1/demo");
    expect(() => requireSameOrigin(missing)).toThrowError(ApiError);
    expect(() => requireSameOrigin(missing)).toThrowError(expect.objectContaining({
      status: 403,
      code: "ORIGIN_FORBIDDEN",
    }));

    const mismatched = new Request("https://kisalora.test/api/v1/demo", {
      headers: { origin: "https://evil.example" },
    });
    expect(() => requireSameOrigin(mismatched)).toThrowError(expect.objectContaining({
      status: 403,
      code: "ORIGIN_FORBIDDEN",
    }));
  });

  it("respects APP_URL over request.url origin", () => {
    vi.stubEnv("APP_URL", "https://app.kisalora.test");

    const matchesAppUrl = new Request("http://127.0.0.1:3000/api/v1/demo", {
      headers: { origin: "https://app.kisalora.test" },
    });
    expect(() => requireSameOrigin(matchesAppUrl)).not.toThrow();

    const matchesRequestOnly = new Request("http://127.0.0.1:3000/api/v1/demo", {
      headers: { origin: "http://127.0.0.1:3000" },
    });
    expect(() => requireSameOrigin(matchesRequestOnly)).toThrowError(expect.objectContaining({
      status: 403,
      code: "ORIGIN_FORBIDDEN",
    }));
  });

  // Audit finding A-11: requireSameOrigin uses `process.env.APP_URL ?? request.url`,
  // so empty/whitespace APP_URL throws TypeError: Invalid URL instead of falling back to request.url.
  it("falls back to request.url origin when APP_URL is empty or whitespace (A-11)", () => {
    for (const value of ["", "   "]) {
      vi.stubEnv("APP_URL", value);
      const req = new Request("https://kisalora.test/api/v1/demo", {
        headers: { origin: "https://kisalora.test" },
      });
      expect(() => requireSameOrigin(req)).not.toThrow();
    }
  });
});

describe("lib/config getAuthConfig", () => {
  it("returns valid development defaults and normalizes origin", () => {
    vi.stubEnv("NODE_ENV", "development");
    clearEnv("KISALORA_ENV");
    clearEnv("APP_URL");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    clearEnv("GOOGLE_CLIENT_ID");
    clearEnv("GOOGLE_CLIENT_SECRET");
    clearEnv("MAIL_TRANSPORT");
    clearEnv("SMTP_HOST");
    clearEnv("SMTP_PORT");
    clearEnv("MAIL_FROM");

    expect(getAuthConfig()).toEqual({
      url: "http://localhost:3000",
      secret: VALID_SECRET,
      googleClientId: undefined,
      googleClientSecret: undefined,
      deployment: "development",
      production: false,
      mail: {
        transport: "smtp",
        host: "127.0.0.1",
        port: 1025,
        from: "no-reply@kisalora.test",
      },
    });
  });

  it("rejects short BETTER_AUTH_SECRET and partial Google OAuth credentials", () => {
    vi.stubEnv("NODE_ENV", "development");
    clearEnv("KISALORA_ENV");
    clearEnv("APP_URL");
    vi.stubEnv("BETTER_AUTH_SECRET", "too-short");
    expect(() => getAuthConfig()).toThrow("Check APP_URL and BETTER_AUTH_SECRET.");

    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
    clearEnv("GOOGLE_CLIENT_SECRET");
    expect(() => getAuthConfig()).toThrow("Set both Google OAuth credentials or leave both empty.");
  });

  it("enforces pure origin URL, HTTPS in production, and explicit production SMTP", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("MAIL_FROM", "no-reply@kisalora.id");

    vi.stubEnv("APP_URL", "https://kisalora.id/app");
    expect(() => getAuthConfig()).toThrow("APP_URL must be a site origin and must use HTTPS in production.");

    vi.stubEnv("APP_URL", "http://kisalora.id");
    expect(() => getAuthConfig()).toThrow("APP_URL must be a site origin and must use HTTPS in production.");

    vi.stubEnv("APP_URL", "https://kisalora.id");
    expect(getAuthConfig()).toMatchObject({
      url: "https://kisalora.id",
      deployment: "production",
      production: true,
      mail: { transport: "smtp", host: "smtp.example.com", port: 587, from: "no-reply@kisalora.id" },
    });

    clearEnv("SMTP_HOST");
    expect(() => getAuthConfig()).toThrow("Check MAIL_TRANSPORT, SMTP_HOST, SMTP_PORT and MAIL_FROM.");
  });

  it("rejects NODE_ENV=production with KISALORA_ENV=development", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "development");
    vi.stubEnv("APP_URL", "https://kisalora.id");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);

    expect(() => getAuthConfig()).toThrow("Choose staging or production when running a built app.");
  });

  it("allows loopback HTTP only for built staging preview and defaults mail transport to file", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "staging");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3000");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    clearEnv("MAIL_TRANSPORT");

    expect(getAuthConfig()).toMatchObject({
      url: "http://127.0.0.1:3000",
      deployment: "staging",
      production: false,
      mail: { transport: "file" },
    });

    // Built test server (next start with KISALORA_ENV=test) also permits loopback HTTP only
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("APP_URL", "http://127.0.0.1:3107");
    expect(getAuthConfig()).toMatchObject({
      url: "http://127.0.0.1:3107",
      deployment: "test",
      production: false,
    });
    vi.stubEnv("APP_URL", "http://kisalora.test");
    expect(() => getAuthConfig()).toThrow("APP_URL must be a site origin and must use HTTPS in production.");
  });

  it("rejects non-loopback SMTP host in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    clearEnv("KISALORA_ENV");
    clearEnv("APP_URL");
    vi.stubEnv("BETTER_AUTH_SECRET", VALID_SECRET);
    vi.stubEnv("SMTP_HOST", "smtp.example.com");

    expect(() => getAuthConfig()).toThrow("Local SMTP must target the loopback Mailpit service.");
  });
});

describe("lib/config provider availability", () => {
  it("evaluates generationAvailable and paymentAvailable across development, staging, and production", () => {
    // Development
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("KISALORA_ENV", "development");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    expect(generationAvailable()).toBe(true);
    expect(paymentAvailable()).toBe(true);

    vi.stubEnv("AI_PROVIDER_MODE", "off");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "off");
    expect(generationAvailable()).toBe(false);
    expect(paymentAvailable()).toBe(false);

    vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
    expect(paymentAvailable()).toBe(false);

    // Staging
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "staging");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    expect(generationAvailable()).toBe(true);
    expect(paymentAvailable()).toBe(true);
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
    expect(paymentAvailable()).toBe(false);

    // Production requires NODE_ENV=production and live mode
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    expect(generationAvailable()).toBe(false);
    expect(paymentAvailable()).toBe(false);

    vi.stubEnv("AI_PROVIDER_MODE", "live");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
    expect(generationAvailable()).toBe(true);
    expect(paymentAvailable()).toBe(true);

    vi.stubEnv("AI_PROVIDER_MODE", "elevenlabs");
    expect(() => generationAvailable()).toThrow();

    vi.stubEnv("AI_PROVIDER_MODE", "fal");
    expect(() => generationAvailable()).toThrow();

    vi.stubEnv("AI_PROVIDER_MODE", "live");
    vi.stubEnv("NODE_ENV", "development");
    expect(generationAvailable()).toBe(false);
    expect(paymentAvailable()).toBe(false);
  });

  // Audit finding A-12: unlike simulationEnabled() and getAuthConfig(),
  // generationAvailable() and paymentAvailable() do not block NODE_ENV=production
  // when KISALORA_ENV is development or test.
  it("disables generation and payment when NODE_ENV=production with KISALORA_ENV=development (A-12)", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "development");
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");

    expect(simulationEnabled("generation")).toBe(false);
    expect(simulationEnabled("payment")).toBe(false);
    expect(generationAvailable()).toBe(false);
    expect(paymentAvailable()).toBe(false);
  });
});

describe("lib/config storage", () => {
  it("resolves X-Accel-Redirect delegation for production vs local staging previews", () => {
    clearEnv("STORAGE_BACKEND");
    clearEnv("LOCAL_MEDIA_ACCEL_REDIRECT");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("KISALORA_ENV", "production");
    vi.stubEnv("APP_URL", "https://kisalora.com");
    expect(shouldUseLocalAccelRedirect()).toBe(true);

    vi.stubEnv("KISALORA_ENV", "staging");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    expect(shouldUseLocalAccelRedirect()).toBe(false);

    vi.stubEnv("APP_URL", "https://staging.kisalora.com");
    expect(shouldUseLocalAccelRedirect()).toBe(true);

    vi.stubEnv("LOCAL_MEDIA_ACCEL_REDIRECT", "false");
    expect(shouldUseLocalAccelRedirect()).toBe(false);

    clearEnv("LOCAL_MEDIA_ACCEL_REDIRECT");
    vi.stubEnv("STORAGE_BACKEND", "s3");
    expect(shouldUseLocalAccelRedirect()).toBe(false);
  });

  it("validates storage backend values", () => {
    clearEnv("STORAGE_BACKEND");
    expect(getStorageBackend()).toBe("local");

    vi.stubEnv("STORAGE_BACKEND", "s3");
    expect(getStorageBackend()).toBe("s3");

    vi.stubEnv("STORAGE_BACKEND", "gcs");
    expect(() => getStorageBackend()).toThrow();
  });

  it("validates S3 storage config, HTTPS in production, and forbids credentials in endpoint URL", () => {
    vi.stubEnv("NODE_ENV", "development");
    clearEnv("KISALORA_ENV");
    vi.stubEnv("S3_ENDPOINT", "http://127.0.0.1:9000");
    clearEnv("S3_REGION");
    vi.stubEnv("S3_BUCKET", "kisalora-media");
    vi.stubEnv("S3_ACCESS_KEY_ID", "access-key");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "secret-key");
    vi.stubEnv("S3_FORCE_PATH_STYLE", "false");

    expect(getS3StorageConfig()).toEqual({
      endpoint: "http://127.0.0.1:9000",
      region: "us-east-1",
      bucket: "kisalora-media",
      accessKeyId: "access-key",
      secretAccessKey: "secret-key",
      forcePathStyle: false,
    });

    vi.stubEnv("NODE_ENV", "production");
    expect(() => getS3StorageConfig()).toThrow("S3_ENDPOINT must use HTTPS in production.");

    vi.stubEnv("S3_ENDPOINT", "https://user:pass@s3.example.com");
    expect(() => getS3StorageConfig()).toThrow("S3_ENDPOINT must not include credentials.");

    vi.stubEnv("S3_BUCKET", "ab");
    vi.stubEnv("S3_ENDPOINT", "https://s3.example.com");
    expect(() => getS3StorageConfig()).toThrow("Check S3_ENDPOINT, S3_REGION, S3_BUCKET, and S3 credentials.");
  });
});
