import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { checkoutIntents, planProductMappings, plans } from "@/db/schema";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, connection: async () => undefined };
});

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

import { POST } from "@/app/api/webhooks/payment/route";

function signWebhook(secret: string, body: string, id = `msg_${randomUUID()}`) {
  const ts = Math.floor(Date.now() / 1000);
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`, "utf8").digest("base64");
  return {
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": String(ts),
    "webhook-signature": `v1,${sig}`,
  };
}

describe("POST /api/webhooks/payment HTTP route", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  const webhookSecret = `whsec_${randomBytes(24).toString("base64")}`;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  function stubDodoTestMode() {
    vi.stubEnv("KISALORA_ENV", "test");
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "test");
    vi.stubEnv("DODO_PAYMENTS_API_KEY_TEST", "dodo_test_key");
    vi.stubEnv("DODO_PAYMENTS_WEBHOOK_KEY_TEST", webhookSecret);
    vi.stubEnv("DODO_PRODUCT_MAP_TEST", JSON.stringify({
      subscriptions: { starter: "pdt_starter_test", creator: "pdt_creator_test", studio: "pdt_studio_test" },
      topups: { small: "pdt_small_test", medium: "pdt_medium_test", large: "pdt_large_test" },
    }));
    vi.stubEnv("BETTER_AUTH_SECRET", "a".repeat(32));
    vi.stubEnv("APP_URL", "http://127.0.0.1:3107");
  }

  it("returns 404 when payment mode is off or mock", async () => {
    vi.stubEnv("PAYMENT_PROVIDER_MODE", "mock");
    const mockRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", { method: "POST", body: "{}" }));
    expect(mockRes.status).toBe(404);

    vi.stubEnv("PAYMENT_PROVIDER_MODE", "off");
    const offRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", { method: "POST", body: "{}" }));
    expect(offRes.status).toBe(404);
  });

  it("returns 503 MAINTENANCE when maintenance gate is CLOSED", async () => {
    stubDodoTestMode();
    const dir = await mkdtemp(join(tmpdir(), "kisalora-wh-maint-"));
    const gate = join(dir, "maintenance");
    await writeFile(gate, "CLOSED", "utf8");
    vi.stubEnv("MAINTENANCE_GATE_FILE", gate);
    try {
      const res = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: { code: "MAINTENANCE" } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns 413 PAYLOAD_TOO_LARGE for declared or streamed bodies exceeding 1 MB", async () => {
    stubDodoTestMode();
    const oversizedHeaderRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
      method: "POST",
      headers: { "content-length": "1000001", "content-type": "application/json" },
      body: "{}",
    }));
    expect(oversizedHeaderRes.status).toBe(413);
    expect(await oversizedHeaderRes.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });

    const bigBody = "x".repeat(1_000_005);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(bigBody));
        controller.close();
      },
    });
    const oversizedStreamRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit));
    expect(oversizedStreamRes.status).toBe(413);

    const negativeHeaderRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
      method: "POST",
      headers: { "content-length": "-5", "content-type": "application/json" },
      body: "{}",
    }));
    expect(negativeHeaderRes.status).toBe(400);
    expect(await negativeHeaderRes.json()).toMatchObject({ error: { code: "INVALID_WEBHOOK" } });
  });

  it("returns 400 when request body is missing or signature is invalid", async () => {
    stubDodoTestMode();
    const emptyRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", { method: "POST" }));
    expect(emptyRes.status).toBe(400);
    expect(await emptyRes.json()).toMatchObject({ error: { code: "INVALID_WEBHOOK" } });

    const badSigRes = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": "msg_bad",
        "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        "webhook-signature": "v1,invalid",
      },
      body: JSON.stringify({ type: "payment.succeeded", data: {} }),
    }));
    expect([400, 401]).toContain(badSigRes.status);
  });

  it("accepts a valid signed payment.succeeded webhook and returns 200", async () => {
    stubDodoTestMode();
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter")).limit(1);
    await setup.db.insert(planProductMappings).values({
      planId: starter!.id,
      paymentMode: "test",
      productId: "pdt_starter_test",
      verifiedPriceCents: 900,
      currency: "USD",
      validatedAt: new Date(),
    }).onConflictDoNothing();
    const intentId = randomUUID();
    const sessionId = `cks_${randomUUID()}`;
    const subId = `sub_${randomUUID()}`;
    await setup.db.insert(checkoutIntents).values({
      id: intentId,
      ownerUserId: account.id,
      key: `wh-route-${randomUUID()}`,
      kind: "subscription",
      code: "starter",
      planId: starter!.id,
      currency: "USD",
      priceCents: 900,
      originalPriceCents: 900,
      discountCents: 0,
      credits: 200,
      paymentMode: "test",
      providerSessionId: sessionId,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const payload = JSON.stringify({
      business_id: "bus_test",
      type: "payment.succeeded",
      timestamp: new Date().toISOString(),
      data: {
        payment_id: `pay_${randomUUID()}`,
        checkout_session_id: sessionId,
        currency: "USD",
        total_amount: 900,
        tax: 0,
        metadata: { kisalora_intent_id: intentId },
        product_cart: [{ product_id: "pdt_starter_test", quantity: 1 }],
        subscription_ids: [subId],
        service_periods: [{
          subscription_id: subId,
          starts_at: "2026-02-01T00:00:00.000Z",
          ends_at: "2026-03-01T00:00:00.000Z",
        }],
      },
    });
    const res = await POST(new Request("http://127.0.0.1:3107/api/webhooks/payment", {
      method: "POST",
      headers: signWebhook(webhookSecret, payload),
      body: payload,
    }));
    expect(res.status).toBe(200);
    const [updated] = await setup.db.select({ status: checkoutIntents.status })
      .from(checkoutIntents).where(eq(checkoutIntents.id, intentId));
    expect(updated?.status).toBe("PAID");
  });
});
