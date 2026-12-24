import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { auditLogs, generationModelCatalog, plans, storedImages } from "@/db/schema";
import { planFeaturesInput, updatePlanFeatures } from "@/modules/admin/plans";
import { createQuote, getGenerationWorkspaceStatus, submitJob } from "@/modules/generation/service";
import { commitGeneratedScene, previewGeneratedScene } from "@/modules/generation/scene-generator";
import { processGeneration } from "@/modules/generation/worker";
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
      expect(asset?.folder).toBe("Karakter AI");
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

    const preview = await previewGeneratedScene(owner.id, story.id, {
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
    const committed = await commitGeneratedScene(owner.id, story.id, { blueprint: edited });
    expect(committed.title).toBe("Penyusupan Menara Kaca");
    expect(committed.shotIds).toHaveLength(4);

    const board = await readStoryboard(owner.id, story.id);
    const createdScene = board.scenes.find((scene) => scene.id === committed.sceneId);
    expect(createdScene).toBeTruthy();
    expect(createdScene?.locationVersionId).toBe(loc.versionId);
    expect(createdScene?.shots).toHaveLength(4);
    expect(createdScene?.shots.some((shot) => shot.dialogue.length > 0)).toBe(true);
  });
});
