import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, count, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  creditGrants, creditLedger, generationJobs, generationOutbox, mockSubscriptions, plans, renderJobs, storedImages, stories, storyTimelines, universes,
} from "@/db/schema";
import { assetFiles, imageFiles } from "@/modules/asset/storage";
import { readUsage } from "@/modules/credit/usage";
import { renderMockVoice } from "@/modules/generation/mock-media";
import { quoteInput } from "@/modules/generation/contracts";
import { renderMockImage } from "@/modules/generation/mock-image";
import { createQuote, getJob, requestCancellation, submitJob } from "@/modules/generation/service";
import { dispatchGeneration, processGeneration, recoverGeneration, startGenerationWorker } from "@/modules/generation/worker";
import { renderInput } from "@/modules/render/contracts";
import { createRenderJob, readRenderJob } from "@/modules/render/service";
import { processNextRender } from "@/modules/render/worker";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { fixture, startTestDatabase } from "./database";

describe("mock generation with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  const prompt = "First light behind the archive";
const execFile = promisify(execFileCallback);

  beforeAll(async () => { setup = await startTestDatabase(true); });
  afterAll(async () => { await setup?.close(); });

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
    expect(balances.map(({ available }) => available)).toEqual([30, 30]);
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
    expect(await readUsage(db, account.id)).toMatchObject({ available: 30, reserved: 0, reservedStorageBytes: 0 });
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
      ...draft(project.id), modelCode: "image-reference", referenceVersionIds: [image],
    }))));
    const out = await Promise.allSettled(quotes.map(({ quoteId }) =>
      submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID())));
    expect(out.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    expect(out.filter((result) => result.status === "rejected")).toMatchObject([{ reason: { code: "INSUFFICIENT_CREDITS" } }]);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 0, reserved: 30 });
    for (const result of out) {
      if (result.status === "fulfilled") await requestCancellation(db, account.id, result.value.jobId);
    }
  });

  it("recovers a staged original with pg-boss after restart and settles only once", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const { quoteId } = await createQuote(db, account.id, draft(project.id));
    const { jobId } = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    const [image] = await db.select().from(storedImages).where(eq(storedImages.generationJobId, jobId));
    const paths = await imageFiles(account.id, project.id, image.id, true);
    await writeFile(paths.original, await renderMockImage(prompt));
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
    expect(await readUsage(db, account.id)).toMatchObject({ available: 28, reserved: 0, reservedStorageBytes: 0 });
  });

  it("releases both reservations after a terminal storage failure", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const image = await reference(account.id, project.id);
    const { quoteId } = await createQuote(db, account.id, quoteInput.parse({
      ...draft(project.id), modelCode: "image-reference", referenceVersionIds: [image],
    }));
    const job = await submitJob(db, account.id, { quoteId, acknowledgedWarningIds: [] }, randomUUID());
    for (let attempt = 0; attempt < 3; attempt++) await processGeneration(db, job.jobId);
    expect(await getJob(db, account.id, job.jobId)).toMatchObject({ status: "FAILED", assetId: null });
    expect(await readUsage(db, account.id)).toMatchObject({ available: 30, reserved: 0, reservedStorageBytes: 0 });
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
      ownerUserId: account.id, source: "TOPUP", mode: "mock", sourceEvent: `manual:${account.id}`, totalCredits: 20,
    }).returning().then(async ([grant]) => {
      await db.insert(creditLedger).values({
        ownerUserId: account.id, grantId: grant.id, eventKey: `grant:${grant.id}`,
        type: "GRANT", availableDelta: 20, reservedDelta: 0,
      });
    });
    const referenceId = await reference(account.id, project.id);
    const referencePaths = await imageFiles(account.id, project.id, referenceId, true);
    await writeFile(referencePaths.original, await renderMockImage("Ancient archive reference"));
    const quote = await createQuote(db, account.id, quoteInput.parse({
      universeId: project.id, kind: "video", modelCode: "video-5s",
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
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=format_name,duration", "-of", "json", paths.original]);
    expect(stdout).toContain("mp4");
    expect(Number(JSON.parse(stdout).format.duration)).toBeGreaterThan(4.8);
    expect(await readUsage(db, account.id)).toMatchObject({ available: 0, reserved: 0, reservedStorageBytes: 0 });
  });

  it("generates a labeled mock audio preview for both supported voice locales", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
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
    expect(await readUsage(db, account.id)).toMatchObject({ available: 5, reserved: 0, reservedStorageBytes: 0 });
  });

  it("requires consent for fal processing and holds ambiguous provider submissions for review", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    vi.stubEnv("AI_PROVIDER_MODE", "fal");
    vi.stubEnv("FAL_ENABLED_MODELS", "image-draft");
    vi.stubEnv("FAL_COST_MICRO_USD_IMAGE_DRAFT", "3000");
    vi.stubEnv("FAL_MAX_JOB_MICRO_USD", "5000");
    vi.stubEnv("FAL_DAILY_BUDGET_MICRO_USD", "5000");
    vi.stubEnv("FAL_MONTHLY_BUDGET_MICRO_USD", "10000");
    const input = {
      universeId: project.id, modelCode: "image-draft" as const, kind: "image" as const,
      parameters: { prompt }, referenceVersionIds: [],
    };
    await expect(createQuote(db, account.id, quoteInput.parse(input)))
      .rejects.toMatchObject({ code: "PROVIDER_CONSENT_REQUIRED" });
    const quote = await createQuote(db, account.id, quoteInput.parse({ ...input, providerProcessingAccepted: true }));
    const job = await submitJob(db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID());
    await db.update(generationJobs).set({
      providerState: "SUBMITTING", attempts: 1, leaseUntil: new Date(Date.now() - 1000),
    }).where(eq(generationJobs.id, job.jobId));
    await processGeneration(db, job.jobId);
    expect(await getJob(db, account.id, job.jobId)).toMatchObject({
      status: "RECONCILIATION", provider: "fal", creditsReserved: quote.creditAmount,
    });
    expect(await readUsage(db, account.id)).toMatchObject({ available: 30 - quote.creditAmount, reserved: quote.creditAmount });
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
  });

  it("renders an owned image, audio, and subtitle into a private MP4 export", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const imageId = await reference(account.id, project.id);
    const imagePath = await imageFiles(account.id, project.id, imageId, true);
    await writeFile(imagePath.original, await renderMockImage("Archive cover for an export"));
    const audioId = randomUUID();
    const audioPath = await assetFiles(account.id, project.id, "audio", audioId, true);
    await renderMockVoice(4, audioPath.original);
    const audioBytes = await readFile(audioPath.original);
    const [audio] = await db.insert(storedImages).values({
      id: audioId, ownerUserId: account.id, universeId: project.id, assetType: "audio", renderSource: "mock",
      originalName: "narration.mp3", mime: "audio/mpeg", bytes: audioBytes.length,
      sha256: createHash("sha256").update(audioBytes).digest("hex"), durationMs: 4_000, readyAt: new Date(),
    }).returning();
    const job = await createRenderJob(db, account.id, renderInput.parse({
      universeId: project.id, aspectRatio: "16:9", height: 720,
      clips: [{ assetId: imageId, trimStartMs: 0, trimEndMs: 3000 }],
      audio: [{ assetId: audio.id, startMs: 0, endMs: 3000, gain: 1 }],
      subtitles: [{ startMs: 0, endMs: 3000, text: "An export subtitle" }],
    }), randomUUID());
    expect(await processNextRender(db)).toBe(true);
    const result = await readRenderJob(db, account.id, job.id);
    expect(result).toMatchObject({ status: "COMPLETED", outputReadyAt: expect.any(Date) });
    const outputPath = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=format_name,duration:stream=codec_type,width,height", "-of", "json", outputPath.original]);
    const media = JSON.parse(stdout) as { format: { format_name: string; duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(media.format.format_name).toContain("mp4");
    expect(Number(media.format.duration)).toBeGreaterThan(2.8);
    expect(media.streams.some((stream) => stream.codec_type === "audio")).toBe(true);
    expect(media.streams.find((stream) => stream.codec_type === "video")).toMatchObject({ width: 1280, height: 720 });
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
});
