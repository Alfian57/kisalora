import type { Result } from "@fal-ai/client";
import type DodoPayments from "dodopayments";
import { afterEach, describe, expect, it, vi } from "vitest";
import dodoPaymentFixture from "../fixtures/providers/dodo-payment-succeeded.json";
import falAudioFixture from "../fixtures/providers/fal-audio-result.json";
import falImageFixture from "../fixtures/providers/fal-image-result.json";
import falVideoFixture from "../fixtures/providers/fal-video-result.json";
import { dodoHostedUrl, validateDodoProduct } from "@/modules/billing/dodo-provider";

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

  it("matches every field Kisalora reads from Dodo payment.succeeded webhook payload", () => {
    // Compile-time check against dodopayments SDK Payment shape for read fields
    type RequiredReadFields = Pick<
      DodoPayments.Payments.Payment,
      "payment_id" | "metadata" | "product_cart" | "currency" | "total_amount" | "checkout_session_id"
    >;
    const sample = {
      ...dodoPaymentFixture.data,
      currency: dodoPaymentFixture.data.currency as DodoPayments.Payments.Payment["currency"],
    } satisfies RequiredReadFields & {
      subscription_ids: string[];
      service_periods: Array<{ subscription_id: string; starts_at: string; ends_at: string }>;
    };

    expect(dodoPaymentFixture.type).toBe("payment.succeeded");
    expect(sample.currency).toBe("USD");
    expect(sample.product_cart?.[0]).toEqual({ product_id: "pdt_starter_test", quantity: 1 });
    expect(sample.metadata.kisalora_intent_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sample.subscription_ids).toEqual(["sub_contract_01"]);
    expect(sample.service_periods[0]?.starts_at).toBe("2026-02-01T00:00:00.000Z");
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
