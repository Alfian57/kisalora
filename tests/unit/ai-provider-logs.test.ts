import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { ApiError } from "@/lib/api-error";
import { getAiProviderLogRetentionDays } from "@/lib/config";
import { ModerationError } from "@/modules/generation/moderation";
import { ProviderApiError } from "@/modules/generation/providers/key-pool";
import { generateLlmCompletion } from "@/modules/generation/providers/llm";
import {
  attachExecutionTelemetry,
  classifyProviderLogError,
  getExecutionTelemetry,
  recordAiProviderLog,
  sanitizeProviderLogMetadata,
} from "@/modules/generation/providers/usage-logger";

describe("AI provider usage logger & sanitizer", () => {
  const originalRetention = process.env.AI_PROVIDER_LOG_RETENTION_DAYS;
  const originalLlmMode = process.env.AI_LLM_PROVIDER_MODE;

  afterEach(() => {
    if (originalRetention === undefined) delete process.env.AI_PROVIDER_LOG_RETENTION_DAYS;
    else process.env.AI_PROVIDER_LOG_RETENTION_DAYS = originalRetention;
    if (originalLlmMode === undefined) delete process.env.AI_LLM_PROVIDER_MODE;
    else process.env.AI_LLM_PROVIDER_MODE = originalLlmMode;
  });

  it("strips sensitive keys, prompts, credentials, and PII from metadata while keeping operational telemetry", () => {
    const clean = sanitizeProviderLogMetadata({
      region: "ap-southeast-1",
      authSource: "db_pool",
      asyncMode: true,
      submitLatencyMs: 420,
      pollCount: 4,
      outputBytes: 1_250_000,
      failoverErrors: ["ALIBABA_RATE_LIMIT", "sk-secret1234567890abcdef"],
      // Sensitive fields that must NEVER be stored
      prompt: "Secret story prompt about a hidden vault",
      script: "Character dialogue line",
      messages: "raw chat messages",
      apiKey: "nxb_supersecretkey123456789",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      email: "creator@example.com",
      base64: "iVBORw0KGgoAAAANSUhEUg==",
      note: "Contact user@example.com with Bearer supersecrettoken123 and nxb_1234567890abcdef",
    });

    expect(clean.region).toBe("ap-southeast-1");
    expect(clean.authSource).toBe("db_pool");
    expect(clean.asyncMode).toBe(true);
    expect(clean.submitLatencyMs).toBe(420);
    expect(clean.pollCount).toBe(4);
    expect(clean.outputBytes).toBe(1_250_000);
    expect(clean.prompt).toBeUndefined();
    expect(clean.script).toBeUndefined();
    expect(clean.messages).toBeUndefined();
    expect(clean.apiKey).toBeUndefined();
    expect(clean.authorization).toBeUndefined();
    expect(clean.email).toBeUndefined();
    expect(clean.base64).toBeUndefined();
    expect(clean.note).not.toContain("user@example.com");
    expect(clean.note).not.toContain("supersecrettoken123");
    expect(clean.note).not.toContain("nxb_1234567890abcdef");
    expect(clean.failoverErrors).toEqual(["ALIBABA_RATE_LIMIT", "[REDACTED]"]);
  });

  it("classifies timeouts, policy/disabled blocks, provider API errors, and preserves failover telemetry", () => {
    const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    expect(classifyProviderLogError(timeoutErr)).toMatchObject({
      status: "TIMEOUT",
      httpStatus: 504,
      errorCategory: "TIMEOUT",
    });

    const modErr = new ModerationError("input", false);
    expect(classifyProviderLogError(modErr)).toMatchObject({
      status: "BLOCKED",
      httpStatus: 422,
      errorCode: "CONTENT_POLICY_VIOLATION",
      errorCategory: "CONTENT_POLICY",
    });

    const disabledErr = new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
    expect(classifyProviderLogError(disabledErr)).toMatchObject({
      status: "BLOCKED",
      httpStatus: 503,
      errorCode: "PROVIDER_DISABLED",
      errorCategory: "PROVIDER_DISABLED",
    });

    const providerErr = new ProviderApiError({
      provider: "vertex",
      message: "Quota exceeded for key Bearer ya29.supersecretvalue123456",
      status: 429,
      code: "VERTEX_RATE_LIMIT",
      category: "RATE_LIMIT",
      shouldFailover: true,
    });
    attachExecutionTelemetry(providerErr, {
      keyId: "key-1",
      keyLabel: "Vertex Primary",
      keyPrefix: "sa:svc***@proj",
      failoverAttempts: 2,
      failoverErrors: ["VERTEX_RATE_LIMIT", "VERTEX_AUTH_INVALID"],
      authSource: "db_pool",
    });

    expect(getExecutionTelemetry(providerErr)?.failoverAttempts).toBe(2);
    const classified = classifyProviderLogError(providerErr);
    expect(classified).toMatchObject({
      status: "ERROR",
      httpStatus: 429,
      errorCode: "VERTEX_RATE_LIMIT",
      errorCategory: "RATE_LIMIT",
    });
    expect(classified.errorMessage).not.toContain("ya29.supersecretvalue123456");
    expect(classified.telemetry?.failoverAttempts).toBe(2);
    expect(classified.telemetry?.keyLabel).toBe("Vertex Primary");
  });

  it("persists sanitized rows with computed responseTimeMs and stays fail-open when DB throws", async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const mockDb = {
      insert: vi.fn(() => ({
        values: vi.fn(async (row: Record<string, unknown>) => {
          inserted.push(row);
        }),
      })),
    } as unknown as Database;

    const startedAt = new Date("2027-01-02T10:00:00.000Z");
    const completedAt = new Date("2027-01-02T10:00:01.345Z");
    await recordAiProviderLog(mockDb, {
      provider: "alibaba",
      providerMode: "live",
      category: "llm",
      operation: "alibaba_llm",
      feature: "expand_prompt",
      modelCode: "llm-qwen-flash",
      endpoint: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions?key=secret1234567890",
      status: "SUCCESS",
      httpStatus: 200,
      startedAt,
      completedAt,
      inputTokens: 150,
      outputTokens: 60,
      metadata: {
        region: "ap-southeast-1",
        prompt: "MUST BE REMOVED",
      },
    });

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      provider: "alibaba",
      providerMode: "live",
      category: "llm",
      responseTimeMs: 1345,
      endpoint: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
      inputTokens: 150,
      outputTokens: 60,
      metadata: { region: "ap-southeast-1" },
    });

    // Fail-open when DB insert rejects
    const failingDb = {
      insert: vi.fn(() => ({
        values: vi.fn(async () => {
          throw new Error("Simulated transient DB disconnect");
        }),
      })),
    } as unknown as Database;

    await expect(
      recordAiProviderLog(failingDb, {
        provider: "vertex",
        providerMode: "live",
        category: "media",
        operation: "vertex_image",
        status: "ERROR",
        startedAt,
        completedAt,
      }),
    ).resolves.toBeUndefined();
  });

  it("logs mock LLM completions through generateLlmCompletion without leaking prompt contents", async () => {
    process.env.AI_LLM_PROVIDER_MODE = "mock";
    const inserted: Array<Record<string, unknown>> = [];
    const mockDb = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [{ enabled: true }]),
          })),
        })),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(async (row: Record<string, unknown>) => {
          inserted.push(row);
        }),
      })),
    } as unknown as Database;

    const response = await generateLlmCompletion(
      {
        db: mockDb,
        modelCode: "llm-qwen-flash",
        provider: "alibaba",
        messages: [
          { role: "system", content: "System instructions" },
          { role: "user", content: "TOP_SECRET_USER_STORY_PROMPT" },
        ],
        jsonMode: true,
        logContext: {
          feature: "expand_prompt",
          ownerUserId: "00000000-0000-4000-8000-000000000001",
          processSource: "web",
        },
      },
      () => '{"ok":true}',
    );

    expect(response.provider).toBe("mock");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      provider: "alibaba",
      providerMode: "mock",
      category: "llm",
      feature: "expand_prompt",
      modelCode: "llm-qwen-flash",
      status: "SUCCESS",
      keyLabelSnapshot: "Mock",
    });
    expect(JSON.stringify(inserted[0])).not.toContain("TOP_SECRET_USER_STORY_PROMPT");
  });

  it("parses AI_PROVIDER_LOG_RETENTION_DAYS with safe bounds and 90-day default", () => {
    delete process.env.AI_PROVIDER_LOG_RETENTION_DAYS;
    expect(getAiProviderLogRetentionDays()).toBe(90);

    process.env.AI_PROVIDER_LOG_RETENTION_DAYS = "30";
    expect(getAiProviderLogRetentionDays()).toBe(30);

    process.env.AI_PROVIDER_LOG_RETENTION_DAYS = "0";
    expect(getAiProviderLogRetentionDays()).toBe(1);

    process.env.AI_PROVIDER_LOG_RETENTION_DAYS = "99999";
    expect(getAiProviderLogRetentionDays()).toBe(3650);

    process.env.AI_PROVIDER_LOG_RETENTION_DAYS = "invalid";
    expect(getAiProviderLogRetentionDays()).toBe(90);
  });
});
