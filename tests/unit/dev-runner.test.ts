import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildStartupLines,
  parseEnvContent,
  resolveRuntimeConfig,
} from "@/scripts/dev-runner";
import { resolveDodoListenConfig } from "@/scripts/dodo-listen";

describe("scripts/dev-runner.ts", () => {
  it("parses env lines, quotes, exports, and blank values cleanly", () => {
    const parsed = parseEnvContent([
      "# comment",
      "",
      "KISALORA_ENV=development",
      "export APP_URL=\"http://localhost:3000/\"",
      "STORAGE_ROOT=",
      "PAYMENT_PROVIDER_MODE='test'",
      "INVALID-KEY=ignored",
    ].join("\n"));

    expect(parsed).toEqual({
      KISALORA_ENV: "development",
      APP_URL: "http://localhost:3000/",
      STORAGE_ROOT: "",
      PAYMENT_PROVIDER_MODE: "test",
    });
  });

  it("respects env/.env.development settings in start:all instead of forcing mock overrides", () => {
    const devEnv = {
      KISALORA_ENV: "development",
      APP_URL: "http://localhost:3000",
      STORAGE_BACKEND: "local",
      STORAGE_ROOT: "",
      MAIL_TRANSPORT: "smtp",
      AI_PROVIDER_MODE: "live",
      AI_LLM_PROVIDER_MODE: "live",
      PAYMENT_PROVIDER_MODE: "test",
    };

    const resolved = resolveRuntimeConfig("start", devEnv, {}, "/workspace/kisalora");

    expect(resolved.runtimeEnv.KISALORA_ENV).toBe("staging");
    expect(resolved.runtimeEnv.STORAGE_ROOT).toBe(path.resolve("/workspace/kisalora", ".local/storage"));
    expect(resolved.runtimeEnv.LOCAL_MEDIA_ACCEL_REDIRECT).toBe("false");
    expect(resolved.runtimeEnv.PAYMENT_PROVIDER_MODE).toBeUndefined();
    expect(resolved.runtimeEnv.AI_PROVIDER_MODE).toBeUndefined();
    expect(resolved.runtimeEnv.APP_URL).toBeUndefined();
    expect(resolved.runtimeEnv.MAIL_TRANSPORT).toBeUndefined();

    expect(resolved.effective).toEqual({
      kisaloraEnv: "staging",
      appUrl: "http://localhost:3000",
      mailpitPort: "8025",
      aiProviderMode: "live",
      aiLlmProviderMode: "live",
      paymentProviderMode: "test",
      webhookUrl: "http://localhost:3000/api/webhooks/payment",
    });
  });

  it("preserves explicit STORAGE_ROOT, KISALORA_ENV, and S3 backend in start:all", () => {
    const devEnv = {
      KISALORA_ENV: "staging",
      APP_URL: "http://127.0.0.1:3000/",
      STORAGE_BACKEND: "s3",
      STORAGE_ROOT: "",
      LOCAL_MEDIA_ACCEL_REDIRECT: "true",
      MAIL_TRANSPORT: "file",
      AI_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "off",
    };

    const resolved = resolveRuntimeConfig("start", devEnv, {}, "/workspace/kisalora");

    expect(resolved.runtimeEnv.KISALORA_ENV).toBeUndefined();
    expect(resolved.runtimeEnv.STORAGE_ROOT).toBeUndefined();
    expect(resolved.runtimeEnv.LOCAL_MEDIA_ACCEL_REDIRECT).toBeUndefined();
    expect(resolved.runtimeEnv.MAIL_TRANSPORT).toBeUndefined();
    expect(resolved.effective.appUrl).toBe("http://127.0.0.1:3000");
    expect(resolved.effective.paymentProviderMode).toBe("off");
  });

  it("supplies local preview fallbacks in start:all only when fields are completely unset", () => {
    const resolved = resolveRuntimeConfig("start", {}, {}, "/workspace/kisalora");

    expect(resolved.runtimeEnv.KISALORA_ENV).toBe("staging");
    expect(resolved.runtimeEnv.APP_URL).toBe("http://localhost:3000");
    expect(resolved.runtimeEnv.MAIL_TRANSPORT).toBe("smtp");
    expect(resolved.runtimeEnv.AI_PROVIDER_MODE).toBe("mock");
    expect(resolved.runtimeEnv.PAYMENT_PROVIDER_MODE).toBe("mock");
  });

  it("leaves runtimeEnv clean in dev:all and emits Dodo webhook instructions only in test mode", () => {
    const devResolved = resolveRuntimeConfig(
      "dev",
      {
        KISALORA_ENV: "development",
        APP_URL: "http://localhost:3000",
        AI_PROVIDER_MODE: "mock",
        AI_LLM_PROVIDER_MODE: "mock",
        PAYMENT_PROVIDER_MODE: "test",
      },
      {},
      "/workspace/kisalora",
    );

    expect(devResolved.runtimeEnv).toEqual({});
    const testLines = buildStartupLines("dev", devResolved.effective);
    expect(testLines.join("\n")).toContain("bun run dodo:listen");
    expect(testLines.join("\n")).toContain("dodo wh listen http://localhost:3000/api/webhooks/payment");

    const mockLines = buildStartupLines("dev", {
      ...devResolved.effective,
      paymentProviderMode: "mock",
    });
    expect(mockLines.join("\n")).not.toContain("dodo:listen");
  });
});

describe("scripts/dodo-listen.ts", () => {
  it("targets APP_URL/api/webhooks/payment and maps DODO_PAYMENTS_API_KEY_TEST for the CLI", () => {
    const cfg = resolveDodoListenConfig({
      APP_URL: "http://localhost:3000/",
      PAYMENT_PROVIDER_MODE: "test",
      DODO_PAYMENTS_API_KEY_TEST: "dodo_test_example",
      DODO_PAYMENTS_WEBHOOK_KEY_TEST: "whsec_example",
    });

    expect(cfg.webhookUrl).toBe("http://localhost:3000/api/webhooks/payment");
    expect(cfg.childEnv.DODO_PAYMENTS_API_KEY).toBe("dodo_test_example");
    expect(cfg.childEnv.DODO_PAYMENTS_ENVIRONMENT).toBe("test_mode");
    expect(cfg.warnings).toEqual([]);
  });

  it("supports explicit URL override, preserves explicit CLI key, and warns when misconfigured", () => {
    const cfg = resolveDodoListenConfig(
      {
        APP_URL: "http://localhost:3000",
        PAYMENT_PROVIDER_MODE: "mock",
        DODO_PAYMENTS_API_KEY: "dodo_test_explicit",
        DODO_PAYMENTS_API_KEY_TEST: "dodo_test_from_env",
      },
      "http://127.0.0.1:3000/api/webhooks/payment",
    );

    expect(cfg.webhookUrl).toBe("http://127.0.0.1:3000/api/webhooks/payment");
    expect(cfg.childEnv.DODO_PAYMENTS_API_KEY).toBe("dodo_test_explicit");
    expect(cfg.warnings).toHaveLength(2);
    expect(cfg.warnings[0]).toContain("PAYMENT_PROVIDER_MODE is \"mock\"");
    expect(cfg.warnings[1]).toContain("DODO_PAYMENTS_WEBHOOK_KEY_TEST");
  });
});
