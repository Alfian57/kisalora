import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  auditLogs,
  billingReviews,
  entityHistory,
  generationJobs,
  generationModelCatalog,
  generationQuotes,
  plans,
  scenes,
  storedImages,
  universeMembers,
  universes,
  user,
} from "@/db/schema";
import { planFeaturesInput, updatePlanFeatures } from "@/modules/admin/plans";
import { createQuote, getGenerationWorkspaceStatus, submitJob } from "@/modules/generation/service";
import { commitGeneratedScene, enqueueScene, previewGeneratedScene, quoteGeneratedScene } from "@/modules/generation/scene-generator";
import { processGeneration, recoverGeneration } from "@/modules/generation/worker";
import { expireAndReadCredit } from "@/modules/credit/ledger";
import { approveCharacter, approveLocation, createCharacter, createLocation } from "@/modules/story/references";
import { createStory, readStoryboard } from "@/modules/story/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("AI Film Studio, Scene Generator, and Dynamic Admin Plan Features", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    await setup.db.insert(generationModelCatalog).values([
      { code: "image-draft", version: 1, active: true, enabled: true, credits: 2 },
      { code: "image-reference", version: 1, active: true, enabled: true, credits: 10 },
      { code: "image-premium", version: 1, active: true, enabled: true, credits: 20 },
      { code: "video-5s", version: 2, active: true, enabled: true, credits: 50 },
      { code: "video-premium-5s", version: 1, active: true, enabled: true, credits: 100 },
      { code: "voice-id", version: 2, active: true, enabled: true, credits: 25 },
      { code: "voice-en", version: 2, active: true, enabled: true, credits: 25 },
    ]).onConflictDoNothing();
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("lets Admin dynamically toggle plan AI features with live server enforcement and audit logging", async () => {
    const { account: admin } = await fixture(setup.db);
    const { account: creator, project } = await fixture(setup.db);
    const story = await createStory(creator.id, project.id, {
      title: "Episode 1 — Menara Kaca",
      synopsis: "Awal petualangan",
      season: 1,
      episode: 1,
    });

    const [explorer] = await setup.db
      .select()
      .from(plans)
      .where(and(eq(plans.code, "explorer"), eq(plans.active, true)))
      .limit(1);
    const originalLimits = planFeaturesInput.shape.limits.parse(explorer.limits);

    try {
      // 1. Admin disables AI Scene Generator, Character AI, and Image AI on explorer plan
      const disabled = await updatePlanFeatures(admin.id, explorer.id, {
        limits: {
          ...originalLimits,
          aiSceneGenerator: false,
          aiCharacterStudio: false,
          aiImageGeneration: false,
          aiVoiceGeneration: false,
        },
      });
      expect(disabled.limits.aiSceneGenerator).toBe(false);
      expect(disabled.limits.aiCharacterStudio).toBe(false);

      // Verify audit log entry was written
      const [log] = await setup.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, explorer.id), eq(auditLogs.action, "plan.limits.updated")))
        .limit(1);
      expect(log).toBeTruthy();

      // Server immediately blocks AI Scene preview
      await expect(previewGeneratedScene(creator.id, story.id, {
        prompt: "Elara masuk ke menara kaca saat hujan badai",
        modelCode: "llm-deepseek-v3",
        shotCount: 3,
        tone: "mystery",
        pacing: "balanced",
        language: "id",
        locationVersionId: null,
        characterVersionIds: [],
        includeDialogue: true,
      })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

      // Server immediately blocks AI Image quote & AI Voice quote
      await expect(createQuote(setup.db, creator.id, {
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Portrait of Elara", feature: "character" },
        referenceVersionIds: [],
      })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

      await expect(createQuote(setup.db, creator.id, {
        universeId: project.id,
        modelCode: "voice-id",
        kind: "audio",
        parameters: { text: "Halo dunia", language: "id" },
        referenceVersionIds: [],
      })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

      // 2. Admin dynamically re-enables all AI features — immediately unlocked!
      await updatePlanFeatures(admin.id, explorer.id, {
        limits: {
          ...originalLimits,
          aiSceneGenerator: true,
          aiCharacterStudio: true,
          aiImageGeneration: true,
          aiWorldStudio: true,
          aiVoiceGeneration: true,
        },
      });

      const status = await getGenerationWorkspaceStatus(setup.db, creator.id, project.id);
      expect(status.limits.aiSceneGenerator).toBe(true);
      expect(status.limits.aiCharacterStudio).toBe(true);
      expect(status.availableCredits).toBeGreaterThanOrEqual(30);

      // Quote + Job + Mock Worker execution persists originPrompt, title, folder
      const quote = await createQuote(setup.db, creator.id, {
        universeId: project.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: {
          prompt: "Cinematic portrait of Elara holding an amber lantern",
          feature: "character",
          title: "Potret Elara",
        },
        referenceVersionIds: [],
      });
      expect(quote.canGenerate).toBe(true);

      const submitted = await submitJob(setup.db, creator.id, {
        quoteId: quote.quoteId,
        acknowledgedWarningIds: [],
      }, `ai-test-${quote.quoteId}`);
      await processGeneration(setup.db, submitted.jobId);

      const [asset] = await setup.db
        .select()
        .from(storedImages)
        .where(eq(storedImages.generationJobId, submitted.jobId))
        .limit(1);
      expect(asset?.readyAt).not.toBeNull();
      expect(asset?.title).toBe("Potret Elara");
      expect(asset?.folder).toBe("AI Characters");
      expect(asset?.originPrompt).toContain("amber lantern");
      expect(asset?.originProvider).toBe("mock");
    } finally {
      // Restore explorer plan defaults
      await updatePlanFeatures(admin.id, explorer.id, { limits: originalLimits });
    }
  });

  it("previews and commits a grounded multi-shot AI Scene with dialogue into the storyboard", async () => {
    const { account: owner, project } = await fixture(setup.db);

    const char = await createCharacter(owner.id, project.id, {
      name: "Elara",
      identity: "Arsiparis hutan pembawa lentera",
      appearance: "Jubah hijau zamrud dan lentera kuningan",
      imageId: null,
      profile: {},
    });
    await approveCharacter(owner.id, char.versionId, char.revision);

    const loc = await createLocation(owner.id, project.id, {
      name: "Menara Kaca",
      description: "Menara kristal kuno di atas tebing berkabut",
      imageId: null,
      details: {},
    });
    await approveLocation(owner.id, loc.versionId, loc.revision);

    const story = await createStory(owner.id, project.id, {
      title: "Episode 1",
      synopsis: "",
      season: 1,
      episode: 1,
    });

    const quote = await quoteGeneratedScene(owner.id, story.id, {
      prompt: "Elara menyusup ke Menara Kaca saat hujan badai untuk mengambil Kunci Lentera.",
      modelCode: "llm-deepseek-v3",
      shotCount: 4,
      tone: "fantasy",
      pacing: "balanced",
      language: "id",
      locationVersionId: loc.versionId,
      characterVersionIds: [char.versionId],
      includeDialogue: true,
    });

    const accepted = await enqueueScene(owner.id, story.id, quote.quoteId, "scene-flow-regression");
    expect((await enqueueScene(owner.id, story.id, quote.quoteId, "scene-flow-regression")).jobId).toBe(accepted.jobId);
    const { processGeneration } = await import("@/modules/generation/worker");
    await processGeneration(setup.db, accepted.jobId);
    const { getJob } = await import("@/modules/generation/service");
    const { sceneResultSchema } = await import("@/modules/generation/scene-contracts");
    const preview = sceneResultSchema.parse((await getJob(setup.db, owner.id, accepted.jobId)).result);
    expect(preview.provider).toBe("mock");
    expect(preview.blueprint.shots).toHaveLength(4);
    expect(preview.blueprint.locationVersionId).toBe(loc.versionId);
    expect(preview.blueprint.shots[0].characterVersionId).toBe(char.versionId);
    expect(preview.blueprint.shots.some((shot) => shot.dialogue.length > 0)).toBe(true);

    // User edits the previewed title before committing
    const edited = {
      ...preview.blueprint,
      title: "Penyusupan Menara Kaca",
    };
    const committed = await commitGeneratedScene(owner.id, story.id, { blueprint: edited, jobId: accepted.jobId });
    expect(await commitGeneratedScene(owner.id, story.id, { blueprint: edited, jobId: accepted.jobId })).toEqual(committed);
    expect(committed.title).toBe("Penyusupan Menara Kaca");
    expect(committed.shotIds).toHaveLength(4);

    const board = await readStoryboard(owner.id, story.id);
    const createdScene = board.scenes.find((scene) => scene.id === committed.sceneId);
    expect(createdScene).toBeTruthy();
    expect(createdScene?.locationVersionId).toBe(loc.versionId);
    expect(createdScene?.shots).toHaveLength(4);
    expect(createdScene?.shots.some((shot) => shot.dialogue.length > 0)).toBe(true);
  });

  it("B-2 & B-13: enforces owner/archived/billing-review guards, reaps stale LLM jobs, and commits after scene delete", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const [reviewer] = await setup.db
      .insert(user)
      .values({ name: "Reviewer", email: "b2-reviewer@example.test", emailVerified: true, role: "user" })
      .returning({ id: user.id });
    await setup.db.insert(universeMembers).values({
      universeId: project.id, userId: reviewer!.id, role: "reviewer", invitedBy: owner.id,
    });
    const story = await createStory(owner.id, project.id, {
      title: "Guarded Episode", synopsis: "", season: 1, episode: 2,
    });

    // Reviewer cannot call previewGeneratedScene
    await expect(previewGeneratedScene(reviewer!.id, story.id, {
      prompt: "Reviewer attempt", modelCode: "llm-deepseek-v3", shotCount: 2,
      tone: "cinematic", pacing: "balanced", language: "en",
      locationVersionId: null, characterVersionIds: [], includeDialogue: false,
    })).rejects.toMatchObject({ status: 404 });

    // Open billing review blocks previewGeneratedScene with 403 BILLING_REVIEW
    await setup.db.insert(billingReviews).values({
      ownerUserId: owner.id, providerPaymentId: "pay-b2-open", paymentMode: "mock",
    });
    await expect(previewGeneratedScene(owner.id, story.id, {
      prompt: "Blocked by review", modelCode: "llm-deepseek-v3", shotCount: 2,
      tone: "cinematic", pacing: "balanced", language: "en",
      locationVersionId: null, characterVersionIds: [], includeDialogue: false,
    })).rejects.toMatchObject({ status: 403, code: "BILLING_REVIEW" });
    await setup.db.delete(billingReviews).where(eq(billingReviews.ownerUserId, owner.id));

    // Archived universe blocks previewGeneratedScene with 404
    await setup.db.update(universes).set({ archivedAt: new Date() }).where(eq(universes.id, project.id));
    await expect(previewGeneratedScene(owner.id, story.id, {
      prompt: "Archived attempt", modelCode: "llm-deepseek-v3", shotCount: 2,
      tone: "cinematic", pacing: "balanced", language: "en",
      locationVersionId: null, characterVersionIds: [], includeDialogue: false,
    })).rejects.toMatchObject({ status: 404 });
    await setup.db.update(universes).set({ archivedAt: null }).where(eq(universes.id, project.id));

    // Normal preview + commit after soft-deleting previous scene records history & avoids scenes_order_idx collision
    const preview1 = await previewGeneratedScene(owner.id, story.id, {
      prompt: "First scene", modelCode: "llm-deepseek-v3", shotCount: 2,
      tone: "cinematic", pacing: "balanced", language: "en",
      locationVersionId: null, characterVersionIds: [], includeDialogue: false,
    });
    const first = await commitGeneratedScene(owner.id, story.id, { blueprint: preview1.blueprint });
    await setup.db.update(scenes).set({ deletedAt: new Date() }).where(eq(scenes.id, first.sceneId));
    const second = await commitGeneratedScene(owner.id, story.id, { blueprint: preview1.blueprint });
    expect(second.sceneId).not.toBe(first.sceneId);

    const histRows = await setup.db.select().from(entityHistory)
      .where(and(eq(entityHistory.entityType, "story"), eq(entityHistory.entityId, story.id)));
    expect(histRows.length).toBeGreaterThanOrEqual(2);

    // Stale LLM PROCESSING job (attempts = 0, no outbox) is reaped and releases credits
    const beforeBal = await setup.db.transaction((tx) => expireAndReadCredit(tx, owner.id, new Date()));
    const [staleQuote] = await setup.db.insert(generationQuotes).values({
      ownerUserId: owner.id, universeId: project.id, modelCode: "llm-deepseek-v3", modelVersion: 1,
      kind: "llm", providerMode: "mock", parameters: { prompt: "stale" }, prompt: "stale",
      credits: 2, estimatedStorageBytes: 1024, expiresAt: new Date(Date.now() + 60_000),
    }).returning({ id: generationQuotes.id });
    const [staleJob] = await setup.db.insert(generationJobs).values({
      ownerUserId: owner.id, universeId: project.id, quoteId: staleQuote!.id,
      idempotencyKey: `stale-llm-${staleQuote!.id}`, status: "PROCESSING",
      attempts: 0, leaseUntil: new Date(Date.now() - 10_000),
    }).returning({ id: generationJobs.id });
    const { reserveCredits } = await import("@/modules/credit/ledger");
    await setup.db.transaction((tx) => reserveCredits(tx, owner.id, staleJob!.id, 2, new Date()));

    await recoverGeneration(setup.db, new Date());

    const [reaped] = await setup.db.select().from(generationJobs).where(eq(generationJobs.id, staleJob!.id));
    expect(reaped?.status).toBe("FAILED");
    expect(reaped?.errorCode).toBe("LLM_GENERATION_TIMEOUT");
    const afterBal = await setup.db.transaction((tx) => expireAndReadCredit(tx, owner.id, new Date()));
    expect(afterBal.available).toBe(beforeBal.available);
    expect(afterBal.reserved).toBe(beforeBal.reserved);

    // Live LLM providerMode ('openrouter' / 'direct') must serialize cleanly in listJobs without ZodError
    const { listJobs } = await import("@/modules/generation/service");
    const [openRouterQuote] = await setup.db.insert(generationQuotes).values({
      ownerUserId: owner.id, universeId: project.id, modelCode: "llm-deepseek-v3", modelVersion: 1,
      kind: "llm", providerMode: "openrouter", parameters: { prompt: "live" }, prompt: "live",
      credits: 2, estimatedStorageBytes: 1024, expiresAt: new Date(Date.now() + 60_000),
    }).returning({ id: generationQuotes.id });
    const [openRouterJob] = await setup.db.insert(generationJobs).values({
      ownerUserId: owner.id, universeId: project.id, quoteId: openRouterQuote!.id,
      idempotencyKey: `live-llm-${openRouterQuote!.id}`, status: "COMPLETED",
    }).returning({ id: generationJobs.id });
    const listed = await listJobs(setup.db, owner.id, { limit: 20 });
    expect(listed.items.find((j) => j.id === openRouterJob!.id)?.provider).toBe("openrouter");
  });
});
