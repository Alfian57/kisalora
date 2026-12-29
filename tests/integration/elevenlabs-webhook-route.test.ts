import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  aiProviderConfigs,
  generationJobs,
  generationOutbox,
  generationQuotes,
  universes,
  user,
} from "@/db/schema";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

import { POST } from "@/app/api/webhooks/elevenlabs/route";

const SECRET = "elevenlabs-webhook-secret-test-123456";

function signBody(body: string, timestamp = Math.floor(Date.now() / 1000), secret = SECRET): string {
  const sig = createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");
  return `t=${timestamp},v0=${sig}`;
}

describe("POST /api/webhooks/elevenlabs route contract (TEST-P0-2, BUG-031)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let ownerId: string;
  let universeId: string;
  let envBackup: Record<string, string | undefined> = {};
  const envKeys = [
    "AI_PROVIDER_MODE",
    "ELEVENLABS_WEBHOOK_ENABLED",
    "ELEVENLABS_WEBHOOK_SECRET",
    "MAINTENANCE_GATE_FILE",
  ];

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    const [u] = await setup.db
      .insert(user)
      .values({ name: "Webhook Owner", email: "el-webhook@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    ownerId = u!.id;
    const [uni] = await setup.db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "Webhook World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    universeId = uni!.id;

    await setup.db
      .insert(aiProviderConfigs)
      .values({
        provider: "elevenlabs",
        enabled: true,
        billingMode: "credit_pool",
        endpointConfig: { webhookEnabled: true },
      })
      .onConflictDoUpdate({
        target: aiProviderConfigs.provider,
        set: { enabled: true, endpointConfig: { webhookEnabled: true } },
      });
  });

  beforeEach(() => {
    envBackup = {};
    for (const k of envKeys) envBackup[k] = process.env[k];
    process.env.AI_PROVIDER_MODE = "live";
    process.env.ELEVENLABS_WEBHOOK_ENABLED = "true";
    process.env.ELEVENLABS_WEBHOOK_SECRET = SECRET;
    delete process.env.MAINTENANCE_GATE_FILE;
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("returns 503 when maintenance gate is CLOSED and 404 when provider mode is mock", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kisalora-el-gate-"));
    try {
      const gateFile = join(dir, "gate");
      await writeFile(gateFile, "CLOSED\n");
      process.env.MAINTENANCE_GATE_FILE = gateFile;
      const maintRes = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", { method: "POST", body: "{}" }));
      expect(maintRes.status).toBe(503);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    delete process.env.MAINTENANCE_GATE_FILE;
    process.env.AI_PROVIDER_MODE = "mock";
    const disabledRes = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", { method: "POST", body: "{}" }));
    expect(disabledRes.status).toBe(404);
  });

  it("rejects oversized (>1MB) payloads with 413 and invalid/expired signatures with 401", async () => {
    const tooBigRes = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", {
      method: "POST",
      headers: { "content-length": String(1_048_577) },
      body: "{}",
    }));
    expect(tooBigRes.status).toBe(413);

    const payload = JSON.stringify({ data: { dubbing_id: "dub-1" } });
    const badSig = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", {
      method: "POST",
      headers: { "elevenlabs-signature": signBody(payload, Math.floor(Date.now() / 1000), "wrong-secret-123456") },
      body: payload,
    }));
    expect(badSig.status).toBe(401);

    const expired = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", {
      method: "POST",
      headers: { "elevenlabs-signature": signBody(payload, Math.floor(Date.now() / 1000) - 1805) },
      body: payload,
    }));
    expect(expired.status).toBe(401);
  });

  it("accelerates PROCESSING/SUBMITTED elevenlabs jobs by dubbing_id and rejects malformed JSON body cleanly", async () => {
    const reqId = `dub-${randomUUID()}`;
    const future = new Date(Date.now() + 60_000);
    const [quote] = await setup.db
      .insert(generationQuotes)
      .values({
        ownerUserId: ownerId,
        universeId,
        modelCode: "audio-dubbing",
        modelVersion: 1,
        kind: "audio",
        providerMode: "elevenlabs",
        parameters: {},
        prompt: "Dubbing test",
        credits: 2,
        estimatedStorageBytes: 1024,
        estimatedProviderCost: 1000,
        expiresAt: future,
      })
      .returning({ id: generationQuotes.id });

    const [job] = await setup.db
      .insert(generationJobs)
      .values({
        ownerUserId: ownerId,
        universeId,
        quoteId: quote!.id,
        idempotencyKey: `idem-${randomUUID()}`,
        status: "PROCESSING",
        provider: "elevenlabs",
        providerState: "SUBMITTED",
        providerRequestId: reqId,
        modelCode: "audio-dubbing",
        modelVersion: 1,
        estimatedPriceMicroUsd: 1000,
        providerBudget: 1000,
      })
      .returning({ id: generationJobs.id });

    await setup.db.insert(generationOutbox).values({
      jobId: job!.id,
      publishedAt: new Date(),
      notBefore: future,
    });

    const body = JSON.stringify({ type: "dubbing.completed", data: { dubbing_id: reqId } });
    const res = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", {
      method: "POST",
      headers: { "elevenlabs-signature": signBody(body) },
      body,
    }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: true, accelerated: true, jobId: job!.id });

    const [outbox] = await setup.db
      .select({ publishedAt: generationOutbox.publishedAt })
      .from(generationOutbox)
      .where(eq(generationOutbox.jobId, job!.id));
    expect(outbox?.publishedAt).toBeNull();

    // Malformed JSON returns 200 { accepted: false, reason: "INVALID_JSON" }
    const badJson = "{not-json";
    const badJsonRes = await POST(new Request("http://localhost:3000/api/webhooks/elevenlabs", {
      method: "POST",
      headers: { "elevenlabs-signature": signBody(badJson) },
      body: badJson,
    }));
    expect(badJsonRes.status).toBe(200);
    expect(await badJsonRes.json()).toEqual({ accepted: false, reason: "INVALID_JSON" });
  });
});
