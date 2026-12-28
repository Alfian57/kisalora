import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type DodoPayments from "dodopayments";

const mailMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock("nodemailer", () => ({
  createTransport: mailMocks.createTransport,
}));

import { elevenLabsEndpoint } from "@/modules/generation/providers/elevenlabs";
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
  "ELEVENLABS_API_KEY",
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

describe("providers/elevenlabs", () => {
  it("elevenLabsEndpoint maps every registered ElevenLabs model and rejects unknown or non-ElevenLabs models", () => {
    const elModels = modelRegistry.filter((m) => m.provider === "elevenlabs");
    expect(elModels.length).toBe(15);
    for (const model of elModels) {
      expect(elevenLabsEndpoint(model.code)).toBe(model.endpoint);
    }

    expect(() => elevenLabsEndpoint("llm-qwen-flash")).toThrow(/Unsupported ElevenLabs model code/i);
    expect(() => elevenLabsEndpoint("image-draft")).toThrow(/Unsupported ElevenLabs model code/i);
    expect(() => elevenLabsEndpoint("unknown-model")).toThrow(/Unsupported ElevenLabs model code/i);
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
      c.includes("To: creator@example.com\nSubject: Kode Verifikasi Kisalora\n\n") && c.includes("123456"),
    )).toBe(true);
    expect(contents.some((c) =>
      c.includes("To: creator@example.com\nSubject: Reset Your Kisalora Password\n\n")
      && c.includes("https://kisalora.com/reset?token=tok"),
    )).toBe(true);
  });

  it("rejects recipient addresses containing CRLF header injection characters", async () => {
    const storageRoot = await makeTempDir("kisalora-mail-crlf-");
    process.env.STORAGE_ROOT = storageRoot;

    await expect(
      sendAuthMail(
        baseAuthSettings({ transport: "file" }, "staging"),
        "verify",
        "victim@example.com\r\nBcc: attacker@evil.example",
        "999999",
      ),
    ).rejects.toThrow("Invalid mail recipient address.");
    await expect(
      sendAuthMail(
        baseAuthSettings({ transport: "file" }, "staging"),
        "verify",
        "victim@example.com\nBcc: attacker@evil.example",
        "999999",
      ),
    ).rejects.toThrow("Invalid mail recipient address.");
    expect(mailMocks.sendMail).not.toHaveBeenCalled();
  });

  it("passes hardened file/url flags, timeouts, and port-465 TLS to nodemailer", async () => {
    const settings = baseAuthSettings(
      { transport: "smtp", host: "smtp.example.com", port: 465, from: "no-reply@kisalora.com" },
      "production",
    );

    await sendAuthMail(settings, "verify", "user@example.com", "654321");

    expect(mailMocks.createTransport).toHaveBeenCalledTimes(1);
    const transportOptions = mailMocks.createTransport.mock.calls[0][0] as Record<string, unknown>;
    expect(transportOptions).toEqual({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: "smtp.example.com",
      port: 465,
      secure: true,
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 8000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(mailMocks.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: "Kisalora", address: "no-reply@kisalora.com" },
        to: "user@example.com",
        subject: "Your Kisalora Verification Code",
        text: expect.stringContaining("654321"),
        html: expect.stringContaining("654321"),
      }),
    );
  });
});
