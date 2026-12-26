import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { utimes } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as falWebhookPost } from "@/app/api/webhooks/fal/route";
import type { Database } from "@/db/connect";
import { getStorageRoot } from "@/lib/config";
import {
  appSettings,
  creditReservations,
  exportJobs,
  generationJobs,
  generationModelCatalog,
  generationOutbox,
  generationQuotes,
  storedImages,
  user,
} from "@/db/schema";
import { resolveReconciliationJob } from "@/modules/admin/operations";
import { runStorageHousekeeping, STORAGE_HEALTH_SETTING_KEY } from "@/modules/asset/housekeeping";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { getAssetStorage, userAvatarObjectKey } from "@/modules/asset/storage-adapter";
import { expireAndReadCredit, grantCredit, welcomeCredit } from "@/modules/credit/ledger";
import { processFalWebhook } from "@/modules/generation/fal-webhook";
import { modelRegistry } from "@/modules/generation/model-registry";
import { createQuote, submitJob } from "@/modules/generation/service";
import { fixture, grantPlan, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("Admin Reconciliation, Fal ED25519 Webhook, Housekeeping, Welcome Cap & Decision 3A", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    await setup.db.insert(generationModelCatalog).values(
      modelRegistry.map((m) => ({
        code: m.code,
        version: m.version,
        active: true,
        enabled: true,
        credits: m.credits,
        kind: m.kind,
        displayName: m.displayName,
        provider: m.provider,
        endpoint: m.endpoint,
        tier: m.tier,
        estimatedCostMicroUsd: m.estimatedCostMicroUsd,
        capabilities: m.capabilities,
        sortOrder: m.sortOrder,
      })),
    ).onConflictDoNothing();
  });

  afterAll(async () => {
    await setup.close();
  });

  it("allows admin to release or recover RECONCILIATION generation jobs and accepts signed Fal webhooks", async () => {
    const [admin] = await setup.db
      .insert(user)
      .values({ name: "Ops Admin", email: `admin-${randomUUID()}@example.test`, emailVerified: true, role: "admin" })
      .returning();
    const { account, project } = await fixture(setup.db);
    await grantPlan(setup.db, account.id, "creator");
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, account.id, "SUBSCRIPTION", `sub-rec-${account.id}`, 200, null, "mock");
    });

    const quote = await createQuote(setup.db, account.id, {
      universeId: project.id,
      modelCode: "image-draft",
      kind: "image",
      parameters: { prompt: "Lantern bridge" },
      referenceVersionIds: [],
    });
    const accepted = await submitJob(
      setup.db,
      account.id,
      { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
      `rec-job-${randomUUID()}`,
    );

    // Move job into RECONCILIATION state with a providerRequestId
    const reqId = `fal-req-${randomUUID()}`;
    await setup.db
      .update(generationJobs)
      .set({
        status: "RECONCILIATION",
        providerState: "UNKNOWN",
        providerRequestId: reqId,
        providerEndpoint: "fal-ai/flux/schnell",
        errorCode: "PROVIDER_RESULT_REQUIRES_RECONCILIATION",
      })
      .where(eq(generationJobs.id, accepted.jobId));

    // 1. Recover action re-queues job & resets outbox
    const recovered = await resolveReconciliationJob(admin!.id, accepted.jobId, {
      action: "recover",
      note: "Verified Fal status is completed; retrying retrieval.",
    });
    expect(recovered?.status).toBe("QUEUED");
    const [outboxRow] = await setup.db
      .select()
      .from(generationOutbox)
      .where(eq(generationOutbox.jobId, accepted.jobId));
    expect(outboxRow?.publishedAt).toBeNull();

    // 2. Signed Fal ED25519 webhook accelerates outbox pickup for fal jobs
    await setup.db
      .update(generationQuotes)
      .set({ providerMode: "fal" })
      .where(eq(generationQuotes.id, quote.quoteId));
    await setup.db
      .update(generationOutbox)
      .set({ publishedAt: new Date() })
      .where(eq(generationOutbox.jobId, accepted.jobId));

    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const payload = Buffer.from(JSON.stringify({ request_id: reqId, status: "OK" }), "utf8");
    const ts = String(Math.floor(Date.now() / 1000));
    const canonical = Buffer.from(
      [reqId, "fal-user-1", ts, createHash("sha256").update(payload).digest("hex")].join("\n"),
      "utf8",
    );
    const sigHex = sign(null, canonical, privateKey).toString("hex");

    const webhookRes = await processFalWebhook(
      setup.db,
      payload,
      { requestId: reqId, userId: "fal-user-1", timestamp: ts, signatureHex: sigHex },
      { loadKeys: async () => [publicKey] },
    );
    expect(webhookRes.status).toBe(200);
    expect(webhookRes.body.matched).toBe(true);

    // 3. Release action transitions RECONCILIATION job -> FAILED (ADMIN_RELEASED) & releases credit reservation
    await setup.db
      .update(generationJobs)
      .set({ status: "RECONCILIATION", providerState: "UNKNOWN" })
      .where(eq(generationJobs.id, accepted.jobId));
    const released = await resolveReconciliationJob(admin!.id, accepted.jobId, {
      action: "release",
      note: "Provider confirmed failed; releasing customer reservation.",
    });
    expect(released?.status).toBe("FAILED");
    expect(released?.errorCode).toBe("ADMIN_RELEASED");

    const [resRow] = await setup.db
      .select()
      .from(creditReservations)
      .where(eq(creditReservations.jobId, accepted.jobId));
    expect(resRow?.state).toBe("RELEASED");
  });

  it("enforces Decision 3A (Explorer trial video can use welcome credits; other video models exclude welcome credits) and runs housekeeping", async () => {
    const { account, project } = await fixture(setup.db);
    const refId = randomUUID();
    const imgBuf = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 60, b: 40 } },
    })
      .png()
      .toBuffer();
    await setup.db.insert(storedImages).values({
      id: refId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "ref.png",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: "e".repeat(64),
      width: 32,
      height: 32,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await commitAssetBuffer(account.id, project.id, "image", refId, imgBuf, "image/png");

    // Explorer user gets 30 welcome credits -> video-seedance-lite-5s (25 cr) MUST be quoteable & submittable!
    const trialQuote = await createQuote(setup.db, account.id, {
      universeId: project.id,
      modelCode: "video-seedance-lite-5s",
      kind: "video",
      parameters: { prompt: "Gentle wind in emerald leaves" },
      referenceVersionIds: [refId],
    });
    expect(trialQuote.creditAmount).toBe(25);
    expect(trialQuote.canGenerate).toBe(true);

    // Another user with Starter plan & ONLY 50 welcome credits (no paid credits):
    // video-5s (50 cr) must exclude welcome credits (canGenerate === false)!
    const starterUser = await fixture(setup.db);
    await grantPlan(setup.db, starterUser.account.id, "starter");
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, starterUser.account.id, "WELCOME", `kisalora:mock:welcome:${starterUser.account.id}`, 60, null, "mock");
    });
    const ref2 = randomUUID();
    await setup.db.insert(storedImages).values({
      id: ref2,
      ownerUserId: starterUser.account.id,
      universeId: starterUser.project.id,
      assetType: "image",
      originalName: "ref2.png",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: "f".repeat(64),
      width: 32,
      height: 32,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await commitAssetBuffer(starterUser.account.id, starterUser.project.id, "image", ref2, imgBuf, "image/png");

    const video5sQuote = await createQuote(setup.db, starterUser.account.id, {
      universeId: starterUser.project.id,
      modelCode: "video-5s",
      kind: "video",
      parameters: { prompt: "Pan across citadel" },
      referenceVersionIds: [ref2],
    });
    expect(video5sQuote.availableCredits).toBe(0);
    expect(video5sQuote.canGenerate).toBe(false);

    // Welcome credit anti-abuse daily cap blocks extra grants once WELCOME_DAILY_GRANT_CAP is hit
    vi.stubEnv("WELCOME_DAILY_GRANT_CAP", "1");
    const cappedUser = await fixture(setup.db);
    await setup.db.transaction(async (tx) => {
      await welcomeCredit(tx, cappedUser.account.id, 30);
      const bal = await expireAndReadCredit(tx, cappedUser.account.id, new Date());
      expect(bal.available).toBe(0);
    });
    vi.stubEnv("WELCOME_DAILY_GRANT_CAP", "500");

    // Storage housekeeping does NOT flag active user avatars as orphans
    const avatarId = randomUUID();
    const avatarKey = userAvatarObjectKey(account.id, avatarId);
    const avatarBuf = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 24, g: 82, b: 56 } },
    })
      .webp()
      .toBuffer();
    await getAssetStorage().putBuffer(avatarKey, avatarBuf, "image/webp");
    await setup.db
      .update(user)
      .set({ image: `avatar:${avatarId}` })
      .where(eq(user.id, account.id));
    const twoDaysAgo = new Date(Date.now() - 48 * 3_600_000);
    await utimes(join(getStorageRoot(), avatarKey), twoDaysAgo, twoDaysAgo).catch(() => {});

    // Fal webhook route rejects requests when FAL_WEBHOOK_ENABLED is not enabled
    const disabledWebhookRes = await falWebhookPost(
      new Request("http://localhost:3000/api/webhooks/fal", { method: "POST" }),
    );
    expect(disabledWebhookRes.status).toBe(503);

    // Storage housekeeping expires overdue export jobs and records storage_health_status
    const pastDate = new Date(Date.now() - 3_600_000);
    const [expiredJob] = await setup.db
      .insert(exportJobs)
      .values({
        ownerUserId: account.id,
        universeId: project.id,
        kind: "portable_pack",
        status: "COMPLETED",
        idempotencyKey: `exp-old-${randomUUID()}`,
        expiresAt: pastDate,
        completedAt: pastDate,
      })
      .returning();

    const report = await runStorageHousekeeping(setup.db);
    expect(report.expiredExports).toBeGreaterThanOrEqual(1);
    expect(report.orphanKeysDetected).toBe(0);
    const [afterExp] = await setup.db.select().from(exportJobs).where(eq(exportJobs.id, expiredJob!.id));
    expect(afterExp?.status).toBe("EXPIRED");
    const [setting] = await setup.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, STORAGE_HEALTH_SETTING_KEY));
    expect(setting?.value).toBeTruthy();
  });
});
