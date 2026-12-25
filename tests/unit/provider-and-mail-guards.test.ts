import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type DodoPayments from "dodopayments";

const falMocks = vi.hoisted(() => ({
  createFalClient: vi.fn(),
  submit: vi.fn(),
  subscribeToStatus: vi.fn(),
  result: vi.fn(),
  upload: vi.fn(),
}));

const mailMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock("@fal-ai/client", () => ({
  createFalClient: falMocks.createFalClient,
}));

vi.mock("nodemailer", () => ({
  createTransport: mailMocks.createTransport,
}));

import * as falProvider from "@/modules/generation/fal-provider";
import {
  assertFalConfigured,
  falEndpoint,
  submitFalGeneration,
  waitForFalResult,
} from "@/modules/generation/providers/fal";
import { modelRegistry } from "@/modules/generation/model-registry";
import {
  dodoHostedUrl,
  unwrapDodoWebhook,
  validateDodoProduct,
} from "@/modules/billing/dodo-provider";
import { sendAuthMail } from "@/lib/auth/mail";
import type { getAuthConfig } from "@/lib/config";

type AuthSettings = ReturnType<typeof getAuthConfig>;

const ENV_KEYS = [
  "FAL_KEY",
  "FAL_TTS_VOICE_ID",
  "DODO_PAYMENTS_API_KEY_TEST",
  "DODO_PAYMENTS_WEBHOOK_KEY_TEST",
  "DODO_PAYMENTS_API_KEY_LIVE",
  "DODO_PAYMENTS_WEBHOOK_KEY_LIVE",
  "STORAGE_ROOT",
  "KISALORA_ENV",
] as const;

let savedEnv: Record<string, string | undefined>;
const tempDirs: string[] = [];

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeWhsecSecret() {
  return `whsec_${randomBytes(24).toString("base64")}`;
}

function signStandardWebhook(secret: string, body: string, options?: { id?: string; timestamp?: number }) {
  const id = options?.id ?? "msg_test_123";
  const timestamp = options?.timestamp ?? Math.floor(Date.now() / 1000);
  const rawKey = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signature = createHmac("sha256", rawKey)
    .update(`${id}.${timestamp}.${body}`, "utf8")
    .digest("base64");
  return new Headers({
    "webhook-id": id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": `v1,${signature}`,
  });
}

function baseAuthSettings(mail: AuthSettings["mail"], deployment: AuthSettings["deployment"] = "staging"): AuthSettings {
  return {
    url: deployment === "production" ? "https://kisalora.com" : "http://127.0.0.1:3000",
    secret: "x".repeat(32),
    googleClientId: undefined,
    googleClientSecret: undefined,
    deployment,
    mail,
    production: deployment === "production",
  };
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  vi.clearAllMocks();
  falMocks.createFalClient.mockReturnValue({
    queue: {
      submit: falMocks.submit,
      subscribeToStatus: falMocks.subscribeToStatus,
      result: falMocks.result,
    },
    storage: {
      upload: falMocks.upload,
    },
  });
  falMocks.submit.mockResolvedValue({ request_id: "req_123" });
  falMocks.subscribeToStatus.mockResolvedValue(undefined);
  falMocks.upload.mockResolvedValue("https://v3.fal.media/files/ref.png");
  mailMocks.createTransport.mockReturnValue({ sendMail: mailMocks.sendMail });
  mailMocks.sendMail.mockResolvedValue({ messageId: "smtp-id-1" });
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

// Note: downloadFalFile is NOT exported from fal-provider.ts or providers/fal.ts;
// it is a private function inside modules/generation/worker.ts (line 141).
// We test the actual exported contracts here without duplicating worker.ts code.
describe("fal-provider & providers/fal", () => {
  it("re-exports the expected provider helpers from fal-provider.ts", () => {
    expect(falProvider.assertFalConfigured).toBe(assertFalConfigured);
    expect(falProvider.falEndpoint).toBe(falEndpoint);
    expect(falProvider.submitFalGeneration).toBe(submitFalGeneration);
    expect(falProvider.waitForFalResult).toBe(waitForFalResult);
  });

  it("assertFalConfigured rejects missing or whitespace-only FAL_KEY", () => {
    delete process.env.FAL_KEY;
    expect(() => assertFalConfigured()).toThrow("FAL_KEY is not configured.");

    process.env.FAL_KEY = "   \t\n ";
    expect(() => assertFalConfigured()).toThrow("FAL_KEY is not configured.");

    process.env.FAL_KEY = "fal_test_secret_value";
    expect(() => assertFalConfigured()).not.toThrow();
  });

  it("falEndpoint maps every registered fal model and rejects unknown or non-fal models", () => {
    const falModels = modelRegistry.filter((m) => m.provider === "fal");
    expect(falModels.length).toBeGreaterThan(0);
    for (const model of falModels) {
      expect(falEndpoint(model.code)).toBe(model.endpoint);
    }

    expect(() => falEndpoint("llm-deepseek-v3")).toThrow("Unsupported fal.ai model code: llm-deepseek-v3");
    expect(() => falEndpoint("unknown-model")).toThrow("Unsupported fal.ai model code: unknown-model");
  });

  it("submitFalGeneration maps aspect ratios, disables sync_mode, and attaches job tags for image-draft", async () => {
    process.env.FAL_KEY = "  fal_key_test  ";
    const cases = [
      [undefined, "square_hd"],
      ["1:1", "square_hd"],
      ["16:9", "landscape_16_9"],
      ["9:16", "portrait_16_9"],
      ["4:3", "landscape_4_3"],
      ["3:4", "portrait_4_3"],
    ] as const;

    for (const [aspectRatio, expectedSize] of cases) {
      falMocks.submit.mockClear();
      const res = await submitFalGeneration({
        jobId: "job-1",
        modelCode: "image-draft",
        parameters: { prompt: "a forest cottage", aspectRatio },
      });
      expect(res).toEqual({ endpoint: "fal-ai/flux/schnell", requestId: "req_123" });
      expect(falMocks.createFalClient).toHaveBeenCalledWith({ credentials: "fal_key_test" });
      expect(falMocks.submit).toHaveBeenCalledWith("fal-ai/flux/schnell", {
        input: {
          prompt: "a forest cottage",
          image_size: expectedSize,
          output_format: "png",
          sync_mode: false,
        },
        storageSettings: { expiresIn: "1d" },
        tags: { application: "kisalora", kisalora_job_id: "job-1" },
      });
    }
  });

  it("submitFalGeneration enforces required reference images and safe model defaults", async () => {
    process.env.FAL_KEY = "fal_key_test";
    const refRequiredModels = [
      "image-reference",
      "image-premium",
      "video-seedance-lite-5s",
      "video-seedance-pro-5s",
      "video-omni-5s",
      "video-5s",
      "video-10s",
      "video-premium-5s",
      "video-premium-10s",
    ];
    for (const modelCode of refRequiredModels) {
      await expect(
        submitFalGeneration({
          jobId: "job-missing-ref",
          modelCode,
          parameters: { prompt: "test" },
        }),
      ).rejects.toThrow("Approved image reference is required.");
    }
    expect(falMocks.submit).not.toHaveBeenCalled();

    const dir = await makeTempDir("kisalora-fal-ref-");
    const refPath = join(dir, "ref.png");
    await writeFile(refPath, Buffer.from([137, 80, 78, 71]));

    await submitFalGeneration({
      jobId: "job-prem",
      modelCode: "image-premium",
      parameters: { prompt: "hero portrait", aspectRatio: "16:9" },
      references: [{ path: refPath, mime: "image/png" }],
    });
    expect(falMocks.submit).toHaveBeenLastCalledWith(
      "fal-ai/nano-banana-2/edit",
      expect.objectContaining({
        input: expect.objectContaining({
          image_urls: ["https://v3.fal.media/files/ref.png"],
          resolution: "1K",
          aspect_ratio: "16:9",
          limit_generations: true,
          enable_web_search: false,
          enable_image_search: false,
        }),
      }),
    );

    await submitFalGeneration({
      jobId: "job-vid-prem",
      modelCode: "video-premium-10s",
      parameters: { prompt: "slow pan", negativePrompt: "  blur  " },
      references: [{ path: refPath, mime: "image/png" }],
    });
    expect(falMocks.submit).toHaveBeenLastCalledWith(
      "fal-ai/kling-video/v3/standard/image-to-video",
      expect.objectContaining({
        input: expect.objectContaining({
          start_image_url: "https://v3.fal.media/files/ref.png",
          duration: "10",
          negative_prompt: "blur",
          generate_audio: false,
          enable_safety_checker: true,
        }),
      }),
    );
  });

  it("submitFalGeneration maps voice models, rejects oversized/symlink references, and fails on empty request_id", async () => {
    process.env.FAL_KEY = "fal_key_test";
    delete process.env.FAL_TTS_VOICE_ID;

    await submitFalGeneration({
      jobId: "job-voice-id",
      modelCode: "voice-id",
      parameters: { text: "Halo dunia" },
    });
    expect(falMocks.submit).toHaveBeenLastCalledWith(
      "fal-ai/elevenlabs/tts/multilingual-v2",
      expect.objectContaining({
        input: { text: "Halo dunia", language_code: "id", voice: "Rachel" },
      }),
    );

    process.env.FAL_TTS_VOICE_ID = "CustomVoice";
    await submitFalGeneration({
      jobId: "job-voice-en",
      modelCode: "voice-en",
      parameters: { text: "Hello world" },
    });
    expect(falMocks.submit).toHaveBeenLastCalledWith(
      "fal-ai/elevenlabs/tts/multilingual-v2",
      expect.objectContaining({
        input: { text: "Hello world", language_code: "en", voice: "CustomVoice" },
      }),
    );

    const dir = await makeTempDir("kisalora-fal-limit-");
    const bigFile = join(dir, "big.png");
    await writeFile(bigFile, Buffer.alloc(0));
    await truncate(bigFile, 15_000_001);
    await expect(
      submitFalGeneration({
        jobId: "job-big",
        modelCode: "image-reference",
        parameters: { prompt: "test" },
        references: [{ path: bigFile, mime: "image/png" }],
      }),
    ).rejects.toThrow("Reference image exceeds its upload limit.");

    const target = join(dir, "real.png");
    const link = join(dir, "sym.png");
    await writeFile(target, Buffer.from("png"));
    await symlink(target, link);
    await expect(
      submitFalGeneration({
        jobId: "job-sym",
        modelCode: "image-reference",
        parameters: { prompt: "test" },
        references: [{ path: link, mime: "image/png" }],
      }),
    ).rejects.toThrow();

    falMocks.submit.mockResolvedValueOnce({ request_id: "" });
    await expect(
      submitFalGeneration({
        jobId: "job-empty-id",
        modelCode: "image-draft",
        parameters: { prompt: "test" },
      }),
    ).rejects.toThrow("fal.ai did not return a queue request identifier.");

    falMocks.submit.mockRejectedValueOnce(new Error("Upstream 502 Bad Gateway"));
    await expect(
      submitFalGeneration({
        jobId: "job-err",
        modelCode: "image-draft",
        parameters: { prompt: "test" },
      }),
    ).rejects.toThrow(/^Upstream 502 Bad Gateway$/);
  });

  it("submitFalGeneration allows caller-provided endpointOverride without registry validation", async () => {
    process.env.FAL_KEY = "fal_key_test";
    const res = await submitFalGeneration({
      jobId: "job-override",
      modelCode: "image-draft",
      endpointOverride: "fal-ai/custom-override",
      parameters: { prompt: "override test" },
    });
    expect(res.endpoint).toBe("fal-ai/custom-override");
    expect(falMocks.submit).toHaveBeenCalledWith("fal-ai/custom-override", expect.any(Object));
  });

  it("waitForFalResult extracts video/audio/image URLs and rejects malformed results", async () => {
    process.env.FAL_KEY = "fal_key_test";

    falMocks.result.mockResolvedValueOnce({ data: { video: { url: "https://fal.media/out.mp4" } } });
    await expect(waitForFalResult("ep", "req_1")).resolves.toBe("https://fal.media/out.mp4");
    expect(falMocks.subscribeToStatus).toHaveBeenCalledWith(
      "ep",
      expect.objectContaining({ requestId: "req_1", mode: "polling" }),
    );

    falMocks.result.mockResolvedValueOnce({ data: { audio: { url: "https://v3.fal.media/out.mp3" } } });
    await expect(waitForFalResult("ep", "req_2")).resolves.toBe("https://v3.fal.media/out.mp3");

    falMocks.result.mockResolvedValueOnce({ data: { images: [{ url: "https://v3.fal.media/out.png" }] } });
    await expect(waitForFalResult("ep", "req_3")).resolves.toBe("https://v3.fal.media/out.png");

    falMocks.result.mockResolvedValueOnce({ data: null });
    await expect(waitForFalResult("ep", "req_4")).rejects.toThrow("fal.ai returned an invalid media result.");

    falMocks.result.mockResolvedValueOnce({ data: { images: [{ url: 123 }] } });
    await expect(waitForFalResult("ep", "req_5")).rejects.toThrow("fal.ai result did not include an output file.");
  });
});

describe("dodo-provider", () => {
  it("dodoHostedUrl accepts HTTPS *.dodopayments.com URLs and rejects spoofing/downgrade/userinfo/ports", () => {
    expect(dodoHostedUrl("https://checkout.dodopayments.com/session/abc")).toBe(
      "https://checkout.dodopayments.com/session/abc",
    );
    expect(dodoHostedUrl("https://test.checkout.dodopayments.com/pay?t=1")).toBe(
      "https://test.checkout.dodopayments.com/pay?t=1",
    );

    const rejected = [
      "http://checkout.dodopayments.com/session/abc",
      "https://dodopayments.com/session/abc",
      "https://dodopayments.com.evil.example/session/abc",
      "https://evildodopayments.com/session/abc",
      "https://user:pass@checkout.dodopayments.com/session/abc",
      "https://user@checkout.dodopayments.com/session/abc",
      "https://checkout.dodopayments.com:8443/session/abc",
      "javascript:alert(1)",
      "https://evil.example/session/abc",
      "not-a-url",
    ];
    for (const candidate of rejected) {
      expect(() => dodoHostedUrl(candidate), candidate).toThrow();
    }
  });

  it("validateDodoProduct checks id, recurrence, currency, amount, and monthly interval", async () => {
    const retrieve = vi.fn();
    const fakeClient = { products: { retrieve } } as unknown as DodoPayments;

    retrieve.mockResolvedValueOnce({
      product_id: "p_sub",
      is_recurring: true,
      price: {
        type: "recurring_price",
        currency: "USD",
        price: 1900,
        payment_frequency_interval: "Month",
        payment_frequency_count: 1,
      },
    });
    await expect(validateDodoProduct(fakeClient, "p_sub", "subscription", 1900)).resolves.toMatchObject({
      price: 1900,
    });

    retrieve.mockResolvedValueOnce({
      product_id: "p_sub",
      is_recurring: true,
      price: {
        type: "recurring_price",
        currency: "USD",
        price: 1900,
        payment_frequency_interval: "Year",
        payment_frequency_count: 1,
      },
    });
    await expect(validateDodoProduct(fakeClient, "p_sub", "subscription", 1900)).rejects.toThrow(
      "Dodo subscription product does not match the monthly USD catalog.",
    );

    retrieve.mockResolvedValueOnce({
      product_id: "p_top",
      is_recurring: false,
      price: { type: "one_time_price", currency: "EUR", price: 500 },
    });
    await expect(validateDodoProduct(fakeClient, "p_top", "topup", 500)).rejects.toThrow(
      "Dodo top-up product does not match the one-time USD catalog.",
    );
  });

  it("unwrapDodoWebhook accepts valid signatures and rejects tampered, wrong-secret, missing-header, and stale payloads", () => {
    const testSecret = makeWhsecSecret();
    const liveSecret = makeWhsecSecret();
    process.env.DODO_PAYMENTS_API_KEY_TEST = "dodo_test_api_key";
    process.env.DODO_PAYMENTS_WEBHOOK_KEY_TEST = testSecret;
    process.env.DODO_PAYMENTS_API_KEY_LIVE = "dodo_live_api_key";
    process.env.DODO_PAYMENTS_WEBHOOK_KEY_LIVE = liveSecret;

    const rawBody = JSON.stringify({ type: "payment.succeeded", data: { payment_id: "pay_1" } });
    const validHeaders = signStandardWebhook(testSecret, rawBody);
    expect(unwrapDodoWebhook(rawBody, validHeaders, "test")).toEqual({
      type: "payment.succeeded",
      data: { payment_id: "pay_1" },
    });

    // Mode isolation: test signature must fail under live secret
    expect(() => unwrapDodoWebhook(rawBody, validHeaders, "live")).toThrow();

    // Tampered body
    const tamperedBody = JSON.stringify({ type: "payment.succeeded", data: { payment_id: "pay_999" } });
    expect(() => unwrapDodoWebhook(tamperedBody, validHeaders, "test")).toThrow();

    // Wrong secret
    const wrongHeaders = signStandardWebhook(makeWhsecSecret(), rawBody);
    expect(() => unwrapDodoWebhook(rawBody, wrongHeaders, "test")).toThrow();

    // Missing headers
    expect(() => unwrapDodoWebhook(rawBody, new Headers(), "test")).toThrow();
    for (const omitted of ["webhook-id", "webhook-signature", "webhook-timestamp"]) {
      const partial = signStandardWebhook(testSecret, rawBody);
      partial.delete(omitted);
      expect(() => unwrapDodoWebhook(rawBody, partial, "test"), `missing ${omitted}`).toThrow();
    }

    // Stale / replayed timestamp (10 minutes old) and far-future timestamp
    const nowSec = Math.floor(Date.now() / 1000);
    const staleHeaders = signStandardWebhook(testSecret, rawBody, { timestamp: nowSec - 600 });
    expect(() => unwrapDodoWebhook(rawBody, staleHeaders, "test")).toThrow();

    const futureHeaders = signStandardWebhook(testSecret, rawBody, { timestamp: nowSec + 600 });
    expect(() => unwrapDodoWebhook(rawBody, futureHeaders, "test")).toThrow();

    // Missing webhook key env
    delete process.env.DODO_PAYMENTS_WEBHOOK_KEY_TEST;
    expect(() => unwrapDodoWebhook(rawBody, validHeaders, "test")).toThrow("Missing DODO_PAYMENTS_WEBHOOK_KEY_TEST.");
  });
});

describe("lib/auth/mail", () => {
  it("writes localized 0600 mail files inside STORAGE_ROOT/mail in file transport mode", async () => {
    const storageRoot = await makeTempDir("kisalora-mail-");
    process.env.STORAGE_ROOT = storageRoot;

    await sendAuthMail(
      baseAuthSettings({ transport: "file" }, "staging"),
      "verify",
      "creator@example.com",
      "123456",
      new Request("https://kisalora.com/api/auth", { headers: { "x-kisalora-locale": "id" } }),
    );
    await sendAuthMail(
      baseAuthSettings({ transport: "file" }, "staging"),
      "reset",
      "creator@example.com",
      "https://kisalora.com/reset?token=tok",
      new Request("https://kisalora.com/api/auth", { headers: { "x-kisalora-locale": "fr" } }),
    );

    const mailDir = resolve(storageRoot, "mail");
    const files = (await readdir(mailDir)).sort();
    expect(files).toHaveLength(2);
    expect((await stat(mailDir)).mode & 0o777).toBe(0o700);

    const contents = await Promise.all(files.map(async (f) => {
      const fullPath = join(mailDir, f);
      expect((await stat(fullPath)).mode & 0o777).toBe(0o600);
      return readFile(fullPath, "utf8");
    }));

    expect(contents.some((c) =>
      c.includes("To: creator@example.com\nSubject: Kode verifikasi Kisalora\n\n") && c.includes("123456"),
    )).toBe(true);
    expect(contents.some((c) =>
      c.includes("To: creator@example.com\nSubject: Reset your Kisalora password\n\n")
      && c.includes("https://kisalora.com/reset?token=tok"),
    )).toBe(true);
  });

  it("writes raw recipient header verbatim in file mode without CRLF stripping", async () => {
    const storageRoot = await makeTempDir("kisalora-mail-crlf-");
    process.env.STORAGE_ROOT = storageRoot;

    await sendAuthMail(
      baseAuthSettings({ transport: "file" }, "staging"),
      "verify",
      "victim@example.com\r\nBcc: attacker@evil.example",
      "999999",
    );

    const mailDir = resolve(storageRoot, "mail");
    const [file] = await readdir(mailDir);
    const body = await readFile(join(mailDir, file), "utf8");
    // Documents current behavior: sendAuthMail relies on callers to validate recipient addresses.
    expect(body).toContain("To: victim@example.com\r\nBcc: attacker@evil.example\n");
  });

  it("passes hardened file/url flags and timeouts to nodemailer, and documents A-13 SMTP TLS/auth options", async () => {
    const settings = baseAuthSettings(
      { transport: "smtp", host: "smtp.example.com", port: 465, from: "no-reply@kisalora.com" },
      "production",
    );

    await sendAuthMail(settings, "verify", "user@example.com", "654321");

    expect(mailMocks.createTransport).toHaveBeenCalledTimes(1);
    const transportOptions = mailMocks.createTransport.mock.calls[0][0] as Record<string, unknown>;
    expect(transportOptions).toEqual({
      host: "smtp.example.com",
      port: 465,
      secure: false,
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 8000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    // Finding A-13 snapshot: no requireTLS, no auth, and secure is hardcoded to false even on port 465.
    expect(transportOptions.requireTLS).toBeUndefined();
    expect(transportOptions.auth).toBeUndefined();

    expect(mailMocks.sendMail).toHaveBeenCalledWith({
      from: { name: "Kisalora", address: "no-reply@kisalora.com" },
      to: "user@example.com",
      subject: "Your Kisalora verification code",
      text: "Enter this code to verify your email. It expires in 10 minutes.\n\n654321\n",
    });
  });
});
