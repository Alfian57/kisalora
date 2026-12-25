import { createHmac, randomBytes } from "node:crypto";
import type { Result } from "@fal-ai/client";
import type DodoPayments from "dodopayments";
import { afterEach, describe, expect, it, vi } from "vitest";
import dodoPaymentFixture from "../fixtures/providers/dodo-payment-succeeded.json";
import falAudioFixture from "../fixtures/providers/fal-audio-result.json";
import falImageFixture from "../fixtures/providers/fal-image-result.json";
import falVideoFixture from "../fixtures/providers/fal-video-result.json";
import { dodoHostedUrl, unwrapDodoWebhook, validateDodoProduct } from "@/modules/billing/dodo-provider";

const falMocks = vi.hoisted(() => ({
  subscribeToStatus: vi.fn(async () => undefined),
  result: vi.fn<() => Promise<Result<unknown>>>(),
}));

vi.mock("@fal-ai/client", () => ({
  createFalClient: () => ({
    queue: {
      subscribeToStatus: falMocks.subscribeToStatus,
      result: falMocks.result,
    },
    storage: { upload: vi.fn() },
  }),
}));

import { waitForFalResult } from "@/modules/generation/providers/fal";

describe("provider SDK contract tests (Dodo Payments & fal.ai)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    falMocks.result.mockReset();
    falMocks.subscribeToStatus.mockClear();
  });

  it("unwraps Dodo payment.succeeded fixture through real unwrapDodoWebhook and matches SDK read fields", () => {
    const rawSecret = randomBytes(24);
    const whsec = `whsec_${rawSecret.toString("base64")}`;
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    vi.stubEnv("DODO_PAYMENTS_API_KEY_TEST", "dodo_contract_test_key");
    vi.stubEnv("DODO_PAYMENTS_WEBHOOK_KEY_TEST", whsec);

    const rawBody = JSON.stringify(dodoPaymentFixture);
    const msgId = "msg_contract_01";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", rawSecret).update(`${msgId}.${timestamp}.${rawBody}`).digest("base64");
    const headers = new Headers({
      "webhook-id": msgId,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${sig}`,
    });

    const unwrapped = unwrapDodoWebhook(rawBody, headers, "test");
    expect(unwrapped.type).toBe("payment.succeeded");
    if (unwrapped.type !== "payment.succeeded") throw new Error("Unexpected event type");

    // Compile-time check against dodopayments SDK Payment shape for read fields
    type RequiredReadFields = Pick<
      DodoPayments.Payments.Payment,
      "payment_id" | "metadata" | "product_cart" | "currency" | "total_amount" | "checkout_session_id"
    >;
    const sample: RequiredReadFields = unwrapped.data;
    expect(sample.payment_id).toBe(dodoPaymentFixture.data.payment_id);
    expect(sample.currency).toBe("USD");
    expect(sample.product_cart?.[0]).toEqual({ product_id: "pdt_starter_test", quantity: 1 });
    expect(sample.metadata.kisalora_intent_id).toMatch(/^[0-9a-f-]{36}$/);
    expect((unwrapped.data as { subscription_ids?: string[] }).subscription_ids).toEqual(["sub_contract_01"]);
  });

  it("validates Dodo hosted checkout URLs and rejects unsafe hosts/schemes", () => {
    expect(dodoHostedUrl("https://test.checkout.dodopayments.com/session/cks_1")).toBe(
      "https://test.checkout.dodopayments.com/session/cks_1",
    );
    expect(() => dodoHostedUrl("http://test.checkout.dodopayments.com/session/cks_1")).toThrow();
    expect(() => dodoHostedUrl("https://evil.example/session/cks_1")).toThrow();
    expect(() => dodoHostedUrl("https://user:pass@checkout.dodopayments.com/s")).toThrow();
  });

  it("validates Dodo recurring and one-time product payloads against catalog expectations", async () => {
    const recurringClient = {
      products: {
        retrieve: vi.fn(async () => ({
          product_id: "pdt_sub_starter",
          is_recurring: true,
          price: {
            type: "recurring_price",
            currency: "USD",
            price: 900,
            payment_frequency_interval: "Month",
            payment_frequency_count: 1,
          },
        })),
      },
    } as unknown as DodoPayments;
    await expect(validateDodoProduct(recurringClient, "pdt_sub_starter", "subscription", 900))
      .resolves.toMatchObject({ type: "recurring_price", price: 900 });
    await expect(validateDodoProduct(recurringClient, "pdt_sub_starter", "subscription", 1200))
      .rejects.toThrow();

    const oneTimeClient = {
      products: {
        retrieve: vi.fn(async () => ({
          product_id: "pdt_topup_small",
          is_recurring: false,
          price: {
            type: "one_time_price",
            currency: "USD",
            price: 500,
          },
        })),
      },
    } as unknown as DodoPayments;
    await expect(validateDodoProduct(oneTimeClient, "pdt_topup_small", "topup", 500))
      .resolves.toMatchObject({ type: "one_time_price", price: 500 });
    await expect(validateDodoProduct(oneTimeClient, "pdt_topup_small", "subscription", 500))
      .rejects.toThrow();
  });

  it("B-6: requests USD billing_currency and disables currency/discount overrides on Dodo checkout", async () => {
    const capturedBodies: unknown[] = [];
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    vi.stubEnv("DODO_PAYMENTS_API_KEY_TEST", "dodo_test_key");
    vi.stubEnv("DODO_PAYMENTS_WEBHOOK_KEY_TEST", "whsec_test");
    vi.stubEnv("BETTER_AUTH_URL", "http://127.0.0.1:3107");
    vi.stubEnv("BETTER_AUTH_SECRET", "a".repeat(32));
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/products/")) {
        return new Response(JSON.stringify({
          product_id: "pdt_sub_starter",
          is_recurring: true,
          price: { type: "recurring_price", currency: "USD", price: 900, payment_frequency_interval: "Month", payment_frequency_count: 1 },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (typeof init?.body === "string") capturedBodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({
        session_id: "cks_test_usd",
        checkout_url: "https://test.checkout.dodopayments.com/session/cks_test_usd",
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      const { createDodoSession } = await import("@/modules/billing/dodo-provider");
      await createDodoSession({
        mode: "test",
        kind: "subscription",
        code: "starter",
        productId: "pdt_sub_starter",
        expectedPriceCents: 900,
        intentId: "11111111-1111-4111-8111-111111111111",
        email: "buyer@example.test",
        name: "Buyer",
        locale: "en",
      });
      expect(capturedBodies).toHaveLength(1);
      expect(capturedBodies[0]).toMatchObject({
        billing_currency: "USD",
        feature_flags: { allow_discount_code: false, allow_currency_selection: false },
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it.each([
    { label: "image", fixture: falImageFixture, expectedUrl: "https://v3.fal.media/files/example/output.png" },
    { label: "video", fixture: falVideoFixture, expectedUrl: "https://v3.fal.media/files/example/output.mp4" },
    { label: "audio", fixture: falAudioFixture, expectedUrl: "https://v3.fal.media/files/example/output.mp3" },
  ])("parses fal.ai $label Result fixture via waitForFalResult", async ({ fixture, expectedUrl }) => {
    vi.stubEnv("FAL_KEY", "test-fal-key");
    falMocks.result.mockResolvedValueOnce(fixture satisfies Result<unknown>);
    await expect(waitForFalResult("fal-ai/test-endpoint", fixture.requestId)).resolves.toBe(expectedUrl);
    expect(falMocks.subscribeToStatus).toHaveBeenCalledWith(
      "fal-ai/test-endpoint",
      expect.objectContaining({ requestId: fixture.requestId, mode: "polling" }),
    );
  });

  it("rejects fal.ai results missing a media output URL", async () => {
    vi.stubEnv("FAL_KEY", "test-fal-key");
    falMocks.result.mockResolvedValueOnce({ requestId: "req_empty", data: {} });
    await expect(waitForFalResult("fal-ai/test-endpoint", "req_empty")).rejects.toThrow(
      "fal.ai result did not include an output file.",
    );
  });
});
