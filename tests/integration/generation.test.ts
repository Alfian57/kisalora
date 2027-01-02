import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, count, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  creditGrants, creditLedger, generationJobs, generationOutbox, generationQuotes, mockSubscriptions, plans, renderJobs, storedImages, stories, storyTimelines, universes,
} from "@/db/schema";
import { assetFiles, imageFiles } from "@/modules/asset/storage";
import { readUsage } from "@/modules/credit/usage";
import { quoteInput } from "@/modules/generation/contracts";
import { renderMockImage } from "@/modules/generation/mock-image";
import { createQuote, getJob, requestCancellation, submitJob } from "@/modules/generation/service";
import { dispatchGeneration, processGeneration, recoverGeneration, startGenerationWorker } from "@/modules/generation/worker";
import { renderInput } from "@/modules/render/contracts";
import { createRenderJob, readRenderJob } from "@/modules/render/service";
import { processNextRender } from "@/modules/render/worker";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import type { Database } from "@/db/connect";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));
const dbState = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!dbState.db) throw new Error("Test database not started.");
    return dbState.db;
  },
}));

describe("mock generation with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  const prompt = "First light behind the archive";
const execFile = promisify(execFileCallback);

  beforeAll(async () => {
    setup = await startTestDatabase(true);
    dbState.db = setup.db;
  });
  afterAll(async () => {
    dbState.db = null;
    await setup?.close();
  });

  function draft(id: string) {
    return quoteInput.parse({ universeId: id, modelCode: "image-draft", kind: "image", parameters: { prompt } });
  }

  async function reference(ownerUserId: string, universeId: string) {
    const [row] = await setup.db.insert(storedImages).values({
      ownerUserId, universeId, originalName: "reference.png", mime: "image/png", bytes: 1300,
      sha256: "a".repeat(64), width: 32, height: 32, readyAt: new Date(), approvedAt: new Date(),
    }).returning();
    return row.id;
  }

  it("upgrades the original studio schema and grants verified users once", async () => {
    const { db, legacy } = setup;
    expect(legacy).toBeDefined();
    if (!legacy) throw new Error("Missing migration fixture.");
    expect(await db.select().from(universes).where(eq(universes.id, legacy.project.id)))
      .toMatchObject([{ ownerUserId: legacy.account.id, name: legacy.project.name }]);
    const balances = await Promise.all([readUsage(db, legacy.account.id), readUsage(db, legacy.account.id)]);
    expect(balances.map(({ available }) => available)).toEqual([45, 45]);
    expect(await db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, legacy.account.id))).toHaveLength(1);
    await expect(db.update(creditLedger).set({ availableDelta: 100 })
      .where(eq(creditLedger.ownerUserId, legacy.account.id))).rejects.toThrow();
    const guest = await fixture(db, false);
    await expect(readUsage(db, guest.account.id)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects foreign references and stale quotes and applies the active job quota atomically", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const other = await fixture(db);
    const outsiderImage = await reference(other.account.id, other.project.id);
    await expect(createQuote(db, account.id, quoteInput.parse({
      ...draft(project.id), modelCode: "image-reference", referenceVersionIds: [outsiderImage],
    }))).rejects.toMatchObject({ status: 404 });
    const stale = await createQuote(db, account.id, draft(project.id), new Date(Date.now() - 600_000));
    await expect(submitJob(db, account.id, { quoteId: stale.quoteId, acknowledgedWarningIds: [] }, randomUUID()))
      .rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    const quotes = await Promise.all([createQuote(db, account.id, draft(project.id)), createQuote(db, account.id, draft(project.id))]);
    const responses = await Promise.allSettled(quotes.map(({ quoteId }) =>
      submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, quoteId)));
    expect(responses.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(responses.filter((result) => result.status === "rejected"))
      .toMatchObject([{ reason: { code: "JOB_LIMIT_REACHED" } }]);
    const acceptedIndex = responses.findIndex((result) => result.status === "fulfilled");
    const accepted = responses[acceptedIndex];
    if (accepted.status !== "fulfilled") throw new Error("No accepted job.");
    const winning = quotes[acceptedIndex];
    expect(await submitJob(db, account.id, { quoteId: winning.quoteId, acknowledgedWarningIds: [] }, winning.quoteId))
      .toMatchObject({ jobId: accepted.value.jobId });
    await expect(submitJob(db, account.id, {
      quoteId: quotes[1 - acceptedIndex].quoteId, acknowledgedWarningIds: [],
    }, winning.quoteId)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(getJob(db, other.account.id, accepted.value.jobId)).rejects.toMatchObject({ status: 404 });
    await requestCancellation(db, account.id, accepted.value.jobId);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 45, reserved: 0, reservedStorageBytes: 0 });
  });

  it("prevents parallel jobs from overspending when their job cap allows concurrency", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [studio] = await db.select().from(plans).where(eq(plans.code, "studio"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: studio.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const image = await reference(account.id, project.id);
    const quotes = await Promise.all(Array.from({ length: 4 }, () => createQuote(db, account.id, quoteInput.parse({
      ...draft(project.id), modelCode: "image-nano-banana-3", referenceVersionIds: [image],
    }))));
    const out = await Promise.allSettled(quotes.map(({ quoteId }) =>
      submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID())));
    expect(out.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    expect(out.filter((result) => result.status === "rejected")).toMatchObject([{ reason: { code: "INSUFFICIENT_CREDITS" } }]);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 3, reserved: 42 });
    for (const result of out) {
      if (result.status === "fulfilled") await requestCancellation(db, account.id, result.value.jobId);
    }
  });

  it("recovers a staged original with pg-boss after restart and settles only once", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const { quoteId } = await createQuote(db, account.id, draft(project.id));
    const [savedQuote] = await db.select().from(generationQuotes).where(eq(generationQuotes.id, quoteId));
    const { jobId } = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    const [image] = await db.select().from(storedImages).where(eq(storedImages.generationJobId, jobId));
    const paths = await imageFiles(account.id, project.id, image.id, true);
    await writeFile(paths.original, await renderMockImage(savedQuote?.compiledPrompt || prompt));
    await db.update(generationJobs).set({
      status: "SAVING", attemptToken: randomUUID(), attempts: 1, leaseUntil: new Date(Date.now() - 1000),
    }).where(eq(generationJobs.id, jobId));
    await db.update(generationOutbox).set({ publishedAt: new Date(Date.now() - 100_000) })
      .where(eq(generationOutbox.jobId, jobId));

    const worker = await startGenerationWorker(db, setup.url);
    try {
      await recoverGeneration(db);
      await dispatchGeneration(db, worker);
      await expect.poll(async () => (await getJob(db, account.id, jobId)).status, { timeout: 12_000 }).toBe("COMPLETED");
    } finally {
      await worker.stop();
    }
    await processGeneration(db, jobId);
    expect(await getJob(db, account.id, jobId)).toMatchObject({ assetId: image.id, creditsReserved: 0 });
    expect(await sharp(await readFile(paths.original)).metadata()).toMatchObject({ format: "png", width: 768, height: 768 });
    const [{ total }] = await db.select({ total: count() }).from(creditLedger).where(and(
      eq(creditLedger.jobId, jobId), eq(creditLedger.type, "COMMIT"),
    ));
    expect(total).toBe(1);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 41, reserved: 0, reservedStorageBytes: 0 });
  });

  it("releases both reservations after a terminal storage failure", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const image = await reference(account.id, project.id);
    const { quoteId } = await createQuote(db, account.id, quoteInput.parse({
      ...draft(project.id), modelCode: "image-reference", referenceVersionIds: [image],
    }));
    const job = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    for (let attempt = 0; attempt < 3; attempt++) await processGeneration(db, job.jobId);
    expect(await getJob(db, account.id, job.jobId)).toMatchObject({ status: "FAILED", assetId: null });
    expect(await readUsage(db, account.id)).toMatchObject({ available: 45, reserved: 0, reservedStorageBytes: 0 });
  });

  it("generates a labeled mock MP4 from an approved private image and settles once", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    await db.insert(creditGrants).values({
      ownerUserId: account.id, source: "TOPUP", mode: "mock", sourceEvent: `manual:${account.id}`, totalCredits: 150,
    }).returning().then(async ([grant]) => {
      await db.insert(creditLedger).values({
        ownerUserId: account.id, grantId: grant.id, eventKey: `grant:${grant.id}`,
        type: "GRANT", availableDelta: 150, reservedDelta: 0,
      });
    });
    const referenceId = await reference(account.id, project.id);
    const referencePaths = await imageFiles(account.id, project.id, referenceId, true);
    await writeFile(referencePaths.original, await renderMockImage("Ancient archive reference"));
    const frameQuote = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id, kind: "video", modelCode: "video-wan-standard",
      parameters: { prompt: "Slowly reveal the hidden library", endReferenceId: referenceId }, referenceVersionIds: [referenceId],
    }));
    expect(frameQuote.warnings.some((warning) => warning.code === "framePair")).toBe(true);
    await expect(submitJob(db, account.id, { quoteId: frameQuote.quoteId, acknowledgedWarningIds: [] }, randomUUID()))
      .rejects.toMatchObject({ code: "CONTINUITY_WARNING" });
    const quote = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id, kind: "video", modelCode: "video-wan-standard",
      parameters: { prompt: "Slowly reveal the hidden library" }, referenceVersionIds: [referenceId],
    }));
    const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
    await processGeneration(db, job.jobId);
    const result = await getJob(db, account.id, job.jobId);
    expect(result).toMatchObject({ status: "COMPLETED", provider: "mock", creditsReserved: 0 });
    if (!result.assetId) throw new Error("Mock video asset was not created.");
    const [asset] = await db.select().from(storedImages).where(eq(storedImages.id, result.assetId));
    const paths = await assetFiles(account.id, project.id, "video", asset.id);
    expect(asset).toMatchObject({ assetType: "video", renderSource: "mock", mime: "video/mp4", width: 1280, height: 720 });
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=format_name,duration:stream=codec_type", "-of", "json", paths.original]);
    expect(stdout).toContain("mp4");
    expect(JSON.parse(stdout).streams.some((stream: { codec_type: string }) => stream.codec_type === "audio")).toBe(false);
    expect(Number(JSON.parse(stdout).format.duration)).toBeGreaterThan(4.8);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 70, reserved: 0, reservedStorageBytes: 0 });
  });

  it("generates a labeled mock audio preview for both supported voice locales", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    await db.insert(creditGrants).values({
      ownerUserId: account.id, source: "TOPUP", mode: "mock", sourceEvent: `manual-voice:${account.id}`, totalCredits: 50,
    }).returning().then(async ([grant]) => {
      await db.insert(creditLedger).values({
        ownerUserId: account.id, grantId: grant.id, eventKey: `grant:${grant.id}`,
        type: "GRANT", availableDelta: 50, reservedDelta: 0,
      });
    });
    const quote = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id, kind: "audio", modelCode: "voice-id",
      parameters: { text: "Selamat datang di Arsip Hijau.", language: "id" }, referenceVersionIds: [],
    }));
    const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
    await processGeneration(db, job.jobId);
    const result = await getJob(db, account.id, job.jobId);
    expect(result).toMatchObject({ status: "COMPLETED", provider: "mock", creditsReserved: 0 });
    if (!result.assetId) throw new Error("Mock voice asset was not created.");
    const [asset] = await db.select().from(storedImages).where(eq(storedImages.id, result.assetId));
    const paths = await assetFiles(account.id, project.id, "audio", asset.id);
    expect(asset).toMatchObject({ assetType: "audio", renderSource: "mock", mime: "audio/mpeg" });
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "json", paths.original]);
    expect(stdout).toContain("mp3");
    expect(await readUsage(db, account.id)).toMatchObject({ available: 53, reserved: 0, reservedStorageBytes: 0 });
  });

  it("requires consent for live provider processing and holds ambiguous provider submissions for review", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    try {
      vi.stubEnv("KISALORA_ENV", "production");
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
      vi.stubEnv("DODO_MODERATION_MODE", "live");
      vi.stubEnv("AI_PROVIDER_MODE", "live");
      vi.stubEnv("AI_ENABLED_MODELS", "image-draft");
      vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "15000");
      vi.stubEnv("ALIBABA_MAX_JOB_MICRO_USD", "50000");
      vi.stubEnv("ALIBABA_DAILY_BUDGET_MICRO_USD", "500000");
      vi.stubEnv("ALIBABA_MONTHLY_BUDGET_MICRO_USD", "5000000");
      const input = {
        universeId: project.id, modelCode: "image-draft" as const, kind: "image" as const,
        parameters: { prompt }, referenceVersionIds: [],
      };
      await expect(createQuote(db, account.id, quoteInput.parse(input)))
        .rejects.toMatchObject({ code: "PROVIDER_CONSENT_REQUIRED" });
      vi.stubEnv("DODO_MODERATION_MODE", "off");
      await expect(createQuote(db, account.id, quoteInput.parse({ ...input, providerProcessingAccepted: true })))
        .rejects.toMatchObject({ code: "MODERATION_UNAVAILABLE" });
      vi.stubEnv("DODO_MODERATION_MODE", "live");
      const quote = await createQuote(db, account.id, quoteInput.parse({ ...input, providerProcessingAccepted: true }));
      const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
      await db.update(generationJobs).set({
        providerState: "SUBMITTING", attempts: 1, leaseUntil: new Date(Date.now() - 1000),
      }).where(eq(generationJobs.id, job.jobId));
      await processGeneration(db, job.jobId);
      expect(await getJob(db, account.id, job.jobId)).toMatchObject({
        status: "RECONCILIATION", provider: "alibaba", creditsReserved: quote.creditAmount,
      });
      expect(await readUsage(db, account.id)).toMatchObject({ available: 45 - quote.creditAmount, reserved: quote.creditAmount });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("renders a saved timeline range to MP4 and reuses an idempotent request", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Range export", language: "en" }).returning();
    const imageId = await reference(account.id, project.id);
    const imagePath = await imageFiles(account.id, project.id, imageId, true);
    const webp = await sharp({ create: { width: 128, height: 72, channels: 3, background: "#a44829" } }).webp().toBuffer();
    await writeFile(imagePath.original, webp);
    await db.update(storedImages).set({ mime: "image/webp", bytes: webp.length, sha256: createHash("sha256").update(webp).digest("hex"), width: 128, height: 72 })
      .where(eq(storedImages.id, imageId));
    const composition = emptyComposition();
    composition.clips = [
      { ...createClip("V1", 0, 4000, imageId), fadeInMs: 1000, fadeOutMs: 1000 },
      { ...createClip("C1", 0, 4000, null, "Verdant: 'Archive' 100% ready!"), fadeInMs: 0, fadeOutMs: 0 },
    ];
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 1000, endMs: 4000 }, height: 720,
    });
    const key = randomUUID();
    const first = await createRenderJob(db, account.id, request, key);
    const repeated = await createRenderJob(db, account.id, request, key);
    expect(repeated.id).toBe(first.id);
    expect(await processNextRender(db)).toBe(true);
    const result = await readRenderJob(db, account.id, first.id);
    expect(result).toMatchObject({ status: "COMPLETED", outputReadyAt: expect.any(Date), storyId: story.id, revision: 1, range: { startMs: 1000, endMs: 4000 }, height: 720 });
    const [storedJob] = await db.select({ manifest: renderJobs.manifest }).from(renderJobs).where(eq(renderJobs.id, first.id));
    expect(storedJob.manifest).toMatchObject({ schemaVersion: 2, durationMs: 3000, composition: { clips: expect.any(Array) } });
    const outputPath = await assetFiles(account.id, project.id, "video", first.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=format_name,duration:stream=codec_type,width,height", "-of", "json", outputPath.original]);
    const media = JSON.parse(stdout) as { format: { format_name: string; duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(media.format.format_name).toContain("mp4");
    expect(Number(media.format.duration)).toBeGreaterThan(2.8);
    expect(Number(media.format.duration)).toBeLessThan(3.3);
    expect(media.streams.find((stream) => stream.codec_type === "video")).toMatchObject({ width: 1280, height: 720 });
  });

  it("B-3: blocks deleteUniverse with 409 UNIVERSE_HAS_ACTIVE_JOBS while a generation job is active", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const { quoteId } = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id, modelCode: "image-draft", kind: "image", parameters: { prompt: "In-flight generation" },
    }));
    await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    const { deleteUniverse } = await import("@/modules/universe/service");
    await expect(deleteUniverse(account.id, project.id)).rejects.toMatchObject({
      status: 409,
      code: "UNIVERSE_HAS_ACTIVE_JOBS",
    });
  });

  it("IT2-05: allows audio-isolation quote + submitJob on a video asset", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const [video] = await db.insert(storedImages).values({
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "video",
      originalName: "noisy-clip.mp4",
      mime: "video/mp4",
      bytes: 2048,
      sha256: "e".repeat(64),
      width: 640,
      height: 360,
      durationMs: 4000,
      readyAt: new Date(),
    }).returning({ id: storedImages.id });

    const quote = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id,
      modelCode: "audio-isolation",
      kind: "audio",
      parameters: { audioReferenceId: video!.id, title: "Isolated Dialogue" },
      referenceVersionIds: [],
    }));
    const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
    expect(job.status).toBe("QUEUED");
  });

  it("IT2-03: releases credits and marks FAILED (not RECONCILIATION) on definitive 422 ProviderApiError", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const { ProviderApiError } = await import("@/modules/generation/providers/key-pool");
    const registryMod = await import("@/modules/generation/providers/registry");
    const configStoreMod = await import("@/modules/generation/providers/config-store");
    const adapterSpy = vi.spyOn(registryMod, "getMediaProviderAdapter").mockReturnValue({
      provider: "alibaba",
      isConfigured: async () => true,
      allowedMediaHostSuffixes: () => ["aliyuncs.com"],
      submitOrExecute: async () => {
        throw new ProviderApiError({
          provider: "alibaba",
          message: "Prompt rejected by upstream policy",
          status: 422,
          code: "ALIBABA_TASK_FAILED",
          category: "BAD_REQUEST",
          shouldFailover: false,
        });
      },
    });
    const enabledSpy = vi.spyOn(configStoreMod, "getFreshProviderEnabled").mockResolvedValue(true);
    const moderationMod = await import("@/modules/generation/moderation");
    const moderationSpy = vi.spyOn(moderationMod, "moderateContent").mockResolvedValue(undefined);
    const { resolve } = await import("node:path");
    const { mkdir } = await import("node:fs/promises");
    const testRoot = resolve(".local/test-storage");
    await mkdir(testRoot, { recursive: true });
    try {
      vi.stubEnv("STORAGE_ROOT", testRoot);
      vi.stubEnv("KISALORA_ENV", "production");
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PAYMENT_PROVIDER_MODE", "live");
      vi.stubEnv("DODO_MODERATION_MODE", "live");
      vi.stubEnv("AI_PROVIDER_MODE", "live");
      vi.stubEnv("AI_ENABLED_MODELS", "image-draft");
      vi.stubEnv("AI_COST_MICRO_USD_IMAGE_DRAFT", "15000");
      vi.stubEnv("ALIBABA_MAX_JOB_MICRO_USD", "50000");
      vi.stubEnv("ALIBABA_DAILY_BUDGET_MICRO_USD", "500000");
      vi.stubEnv("ALIBABA_MONTHLY_BUDGET_MICRO_USD", "5000000");
      const quote = await createQuote(db, account.id, quoteInput.parse({
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        providerProcessingAccepted: true,
        parameters: { prompt: "Policy-rejected scene" },
        referenceVersionIds: [],
      }));
      const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
      await processGeneration(db, job.jobId);
      const after = await getJob(db, account.id, job.jobId);
      expect(after).toMatchObject({ status: "FAILED", errorCode: "ALIBABA_TASK_FAILED", creditsReserved: 0 });
      expect(await readUsage(db, account.id)).toMatchObject({ available: 45, reserved: 0 });
    } finally {
      moderationSpy.mockRestore();
      adapterSpy.mockRestore();
      enabledSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
