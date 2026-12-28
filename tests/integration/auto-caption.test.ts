import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  creditLedger,
  generationModelCatalog,
  mockSubscriptions,
  plans,
  storedImages,
  stories,
  storyTimelines,
} from "@/db/schema";
import { assetFiles } from "@/modules/asset/storage";
import { grantCredit } from "@/modules/credit/ledger";
import {
  autoCaptionInputSchema,
  generateAutoCaptions,
  quoteAutoCaption,
} from "@/modules/generation/auto-caption-service";
import { modelRegistry } from "@/modules/generation/model-registry";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { fixture, startTestDatabase } from "./database";

const execFile = promisify(execFileCallback);

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("paid-only AI Auto Caption entitlement, credit ledger, and mock generation", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    const scribe = modelRegistry.find((m) => m.code === "audio-scribe")!;
    const [existingScribe] = await setup.db
      .select({ version: generationModelCatalog.version })
      .from(generationModelCatalog)
      .where(eq(generationModelCatalog.code, scribe.code))
      .limit(1);
    if (!existingScribe) {
      await setup.db.insert(generationModelCatalog).values({
        code: scribe.code,
        version: scribe.version,
        active: true,
        enabled: true,
        credits: scribe.credits,
        kind: scribe.kind,
        displayName: scribe.displayName,
        provider: scribe.provider,
        endpoint: scribe.endpoint,
        tier: scribe.tier,
        estimatedCostMicroUsd: scribe.estimatedCostMicroUsd,
        capabilities: scribe.capabilities,
        sortOrder: scribe.sortOrder,
      }).onConflictDoNothing();
    }
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function seedStoryWithAudio(userId: string, universeId: string) {
    const [story] = await setup.db.insert(stories).values({
      universeId,
      title: "Auto Caption Episode",
      language: "en",
    }).returning();
    const audioId = randomUUID();
    const paths = await assetFiles(userId, universeId, "audio", audioId, true);
    await execFile("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=4",
      "-c:a", "libmp3lame", "-f", "mp3", paths.original,
    ]);
    const bytes = await readFile(paths.original);
    await setup.db.insert(storedImages).values({
      id: audioId,
      ownerUserId: userId,
      universeId,
      assetType: "audio",
      renderSource: "mock",
      originalName: "speech.mp3",
      mime: "audio/mpeg",
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      durationMs: 4000,
      readyAt: new Date(),
    });
    const comp = emptyComposition();
    comp.clips = [createClip("A1", 0, 4000, audioId)];
    await setup.db.insert(storyTimelines).values({
      storyId: story.id,
      revision: 1,
      composition: comp,
      updatedBy: userId,
    });
    return story;
  }

  it("strictly blocks Explorer free accounts on quote (plan_locked) and generation (403)", async () => {
    const { account, project } = await fixture(setup.db);
    const story = await seedStoryWithAudio(account.id, project.id);
    const input = autoCaptionInputSchema.parse({ scope: "timeline", language: "en" });

    const quote = await quoteAutoCaption(account.id, story.id, input);
    expect(quote.allowed).toBe(false);
    expect(quote.reason).toBe("plan_locked");

    await expect(generateAutoCaptions(account.id, story.id, input)).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
    });
  });

  it("rejects Starter accounts that only hold welcome credits (allowWelcome: false) and charges paid credits once via append-only ledger", async () => {
    const { account, project } = await fixture(setup.db);
    const story = await seedStoryWithAudio(account.id, project.id);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 60_000),
    });

    const input = autoCaptionInputSchema.parse({
      scope: "timeline",
      language: "en",
      stylePreset: "karaoke",
      maxWordsPerCue: 5,
    });

    const quote = await quoteAutoCaption(account.id, story.id, input);
    expect(quote.credits).toBe(6);
    expect(quote.durationMs).toBe(4000);
    expect(quote.modelCode).toBe("audio-scribe");

    // Without paid credits (only welcome credits auto-granted), must fail with 403 INSUFFICIENT_CREDITS
    await expect(generateAutoCaptions(account.id, story.id, input)).rejects.toMatchObject({
      status: 403,
      code: "INSUFFICIENT_CREDITS",
    });

    // Grant 400 paid subscription credits via append-only ledger and re-run
    await setup.db.transaction(async (tx) => {
      await grantCredit(
        tx,
        account.id,
        "SUBSCRIPTION",
        `sub-${randomUUID()}`,
        400,
        new Date(Date.now() + 30 * 86_400_000),
        "mock",
      );
    });

    const result = await generateAutoCaptions(account.id, story.id, input);
    expect(result.provider).toBe("mock");
    expect(result.creditsCharged).toBe(6);
    expect(result.captions.length).toBeGreaterThan(0);
    expect(result.captions[0].trackId).toBe("C1");
    expect(result.captions[0].captionWords?.length).toBeGreaterThan(0);

    // Append-only credit ledger must contain RESERVE (-6) and COMMIT (-6 reserved)
    const entries = await setup.db.select().from(creditLedger).where(eq(creditLedger.ownerUserId, account.id));
    expect(entries.some((e) => e.type === "RESERVE" && e.availableDelta === -6)).toBe(true);
    expect(entries.some((e) => e.type === "COMMIT" && e.reservedDelta === -6)).toBe(true);
  });
});
