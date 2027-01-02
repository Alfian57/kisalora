import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characters,
  characterVersions,
  creditGrants,
  creditLedger,
  dialogueLines,
  generationModelCatalog,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
} from "@/db/schema";
import { getAdminAiProvidersOverview } from "@/modules/admin/ai-providers";
import { listModelVersions } from "@/modules/admin/models";
import { expandPromptWithModelSkill } from "@/modules/ai/model-prompt-skills";
import { resolveSmartAuto } from "@/modules/ai/smart-auto";
import { imageFiles } from "@/modules/asset/storage";
import { readUsage } from "@/modules/credit/usage";
import { generateAutoCaptions, quoteAutoCaption } from "@/modules/generation/auto-caption-service";
import {
  generateCharacterCastingFunnel,
  generateSupportingCastLineup,
  translateStoryboardSketchToShots,
} from "@/modules/generation/casting-funnel";
import { generateCharacterVideoId } from "@/modules/generation/character-slot";
import { quoteInput } from "@/modules/generation/contracts";
import { getModelRegistryEntry } from "@/modules/generation/model-registry";
import { renderMockImage } from "@/modules/generation/mock-image";
import { queueAssetMaskInpaint, queueShotMultiTakeOrChunk } from "@/modules/generation/multi-take";
import { queueAssetOutpaint } from "@/modules/generation/outpaint";
import { updateProviderConfig } from "@/modules/generation/providers/config-store";
import { quoteGeneratedScene } from "@/modules/generation/scene-generator";
import {
  queueSceneDialogueBatch,
  quoteAndQueueShotDraftMotion,
  runPreProductionConsistencyTest,
} from "@/modules/generation/scene-preview";
import {
  createQuote,
  getGenerationWorkspaceStatus,
  getJob,
  listModels,
  listModelsForAccount,
  submitJob,
} from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { analyzeShotVisualConsistency } from "@/modules/story/visual-consistency";
import { getSupportKnowledgeBase } from "@/modules/support/knowledge";
import {
  getSupportChatSettings,
  listActiveLlmModels,
  resolveSupportChatRuntimeModel,
  updateSupportChatSettings,
} from "@/modules/support/settings";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { queueContinuousRoomToneBed } from "@/modules/timeline/room-tone";
import {
  bindDesignedVoiceToCharacter,
  designVoiceFromCharacterPersona,
  quoteDialogueAudio,
} from "@/modules/voice/service";
import { fixture, grantPlan, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));
const dbState = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!dbState.db) throw new Error("Test database not started.");
    return dbState.db;
  },
}));

describe("dynamic AI provider kill-switch & cross-provider adaptation", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let adminActorId: string;

  beforeAll(async () => {
    setup = await startTestDatabase(false);
    dbState.db = setup.db;
    const admin = await fixture(setup.db);
    adminActorId = admin.account.id;
  });

  afterAll(async () => {
    dbState.db = null;
    await setup?.close();
  });

  beforeEach(async () => {
    const { db } = setup;
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: true });
    await updateProviderConfig(db, adminActorId, "alibaba", { enabled: true });
    await updateProviderConfig(db, adminActorId, "elevenlabs", { enabled: true });
    await updateProviderConfig(db, adminActorId, "nexabot", { enabled: false });
  });

  async function addTopupCredits(ownerUserId: string, amount: number) {
    const { db } = setup;
    const [grant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId,
        source: "TOPUP",
        mode: "mock",
        sourceEvent: `provider-toggle-test:${randomUUID()}`,
        totalCredits: amount,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId,
      grantId: grant.id,
      eventKey: `grant:${grant.id}`,
      type: "GRANT",
      availableDelta: amount,
      reservedDelta: 0,
    });
  }

  async function createApprovedImage(ownerUserId: string, universeId: string, label = "Ref") {
    const { db } = setup;
    const [img] = await db
      .insert(storedImages)
      .values({
        ownerUserId,
        universeId,
        assetType: "image",
        title: label,
        originalName: `${label.toLowerCase().replace(/\s+/g, "-")}.png`,
        mime: "image/png",
        bytes: 2048,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "a"),
        width: 768,
        height: 768,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning();
    const paths = await imageFiles(ownerUserId, universeId, img.id, true);
    await writeFile(paths.original, await renderMockImage(label));
    return img.id;
  }

  async function createStoryFixture(
    universeId: string,
    imageId: string,
    options?: { characterVersionId?: string; locationVersionId?: string },
  ) {
    const { db } = setup;
    const [story] = await db
      .insert(stories)
      .values({ universeId, title: "Test Episode", language: "en" })
      .returning();
    const [scene] = await db
      .insert(scenes)
      .values({
        storyId: story.id,
        title: "Opening",
        position: 0,
        locationVersionId: options?.locationVersionId ?? null,
      })
      .returning();
    const [shot] = await db
      .insert(shots)
      .values({
        sceneId: scene.id,
        title: "Hero Reveal",
        action: "Hero steps forward through mist",
        camera: "medium shot",
        durationMs: 4000,
        position: 0,
        characterVersionId: options?.characterVersionId ?? null,
        production: { status: "approved", pictureId: imageId },
      })
      .returning();
    const [dialogue] = await db
      .insert(dialogueLines)
      .values({
        storyId: story.id,
        shotId: shot.id,
        speaker: "Kael",
        text: "We move before dawn.",
        spokenLanguage: "en",
        startMs: 0,
        endMs: 3000,
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
      })
      .returning();
    return { story, scene, shot, dialogue };
  }

  async function createCharacterFixture(universeId: string, imageId: string) {
    const { db } = setup;
    const [char] = await db
      .insert(characters)
      .values({ universeId, name: "Kael" })
      .returning();
    const [ver] = await db
      .insert(characterVersions)
      .values({
        characterId: char.id,
        version: 1,
        identity: "Calm forest ranger",
        appearance: "Dark emerald cloak, weathered boots",
        imageId,
        approvedAt: new Date(),
      })
      .returning();
    await db
      .update(characters)
      .set({ activeVersionId: ver.id })
      .where(eq(characters.id, char.id));
    return { char, ver };
  }

  async function createLocationFixture(universeId: string, imageId: string) {
    const { db } = setup;
    const [loc] = await db
      .insert(locations)
      .values({ universeId, name: "Emerald Gate" })
      .returning();
    const [ver] = await db
      .insert(locationVersions)
      .values({
        locationId: loc.id,
        version: 1,
        description: "Moss-covered stone archway in mist",
        imageId,
        approvedAt: new Date(),
      })
      .returning();
    return { loc, ver };
  }

  async function tinyPngDataUrl() {
    const buf = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    return `data:image/png;base64,${buf.toString("base64")}`;
  }

  it("Scenario 1 — Google Vertex AI disabled: filters catalog, blocks direct Vertex quotes, activates Explorer video fallback, and adapts all pipelines to Alibaba", async () => {
    const { db } = setup;
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });

    // 1. Model catalog & workspace status filter out all Vertex models
    const activeModels = await listModels(db);
    expect(activeModels.length).toBeGreaterThan(0);
    expect(activeModels.some((m) => getModelRegistryEntry(m.code)?.provider === "vertex")).toBe(false);
    expect(activeModels.some((m) => getModelRegistryEntry(m.code)?.provider === "alibaba")).toBe(true);
    expect(activeModels.some((m) => getModelRegistryEntry(m.code)?.provider === "elevenlabs")).toBe(true);

    // 2. Explorer user gets Option B fallback (video-happywan-draft) with welcome credits & cap=1
    const explorer = await fixture(db);
    const explorerImg = await createApprovedImage(explorer.account.id, explorer.project.id, "Explorer Keyframe");
    const explorerCatalog = await listModelsForAccount(db, explorer.account.id);
    expect(explorerCatalog.disabledProviders).toContain("vertex");
    expect(explorerCatalog.enabledProviders).toEqual(expect.arrayContaining(["alibaba", "elevenlabs"]));
    expect(explorerCatalog.models.some((m) => getModelRegistryEntry(m.code)?.provider === "vertex")).toBe(false);

    const fallbackVideo = explorerCatalog.models.find((m) => m.code === "video-happywan-draft");
    expect(fallbackVideo).toBeDefined();
    expect(fallbackVideo?.allowedByPlan).toBe(true);
    expect(fallbackVideo?.monthlyCap).toBe(1);

    // Direct Vertex quote is rejected with 503 PROVIDER_DISABLED
    await expect(
      createQuote(
        db,
        explorer.account.id,
        quoteInput.parse({
          universeId: explorer.project.id,
          kind: "video",
          modelCode: "video-preview-4s",
          parameters: { prompt: "Camera slowly pans across valley" },
          referenceVersionIds: [explorerImg],
        }),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Explorer can quote & submit video-happywan-draft (3s = 30 cr <= 45 welcome credits!)
    const explorerQuote = await createQuote(
      db,
      explorer.account.id,
      quoteInput.parse({
        universeId: explorer.project.id,
        kind: "video",
        modelCode: "video-happywan-draft",
        parameters: { prompt: "Camera glides over lantern lit bridge", durationSeconds: 3 },
        referenceVersionIds: [explorerImg],
      }),
    );
    expect(explorerQuote.creditAmount).toBe(30);
    expect(explorerQuote.canGenerate).toBe(true);
    const explorerJob = await submitJob(
      db,
      explorer.account.id,
      { quoteId: explorerQuote.quoteId, acknowledgedWarningIds: [] },
      randomUUID(),
    );
    await processGeneration(db, explorerJob.jobId);
    expect(await getJob(db, explorer.account.id, explorerJob.jobId)).toMatchObject({
      status: "COMPLETED",
      modelCode: "video-happywan-draft",
    });

    // Monthly cap (1) is enforced on the fallback video-happywan-draft AND shared when Vertex is re-enabled!
    await addTopupCredits(explorer.account.id, 100);
    await expect(
      createQuote(
        db,
        explorer.account.id,
        quoteInput.parse({
          universeId: explorer.project.id,
          kind: "video",
          modelCode: "video-happywan-draft",
          parameters: { prompt: "Second video attempt", durationSeconds: 3 },
          referenceVersionIds: [explorerImg],
        }),
      ),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Re-enable Vertex temporarily to verify Explorer cannot double-dip video-preview-4s in the same month!
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: true });
    await expect(
      createQuote(
        db,
        explorer.account.id,
        quoteInput.parse({
          universeId: explorer.project.id,
          kind: "video",
          modelCode: "video-preview-4s",
          parameters: { prompt: "Double-dip attempt after re-enable" },
          referenceVersionIds: [explorerImg],
        }),
      ),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });

    // 3. Creator user workflows seamlessly adapt to Alibaba when Vertex is off
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    await addTopupCredits(creator.account.id, 500);
    const creatorImg = await createApprovedImage(creator.account.id, creator.project.id, "Creator Frame");
    const charRefImg = await createApprovedImage(creator.account.id, creator.project.id, "Character Portrait");
    const { ver: charVer } = await createCharacterFixture(creator.project.id, charRefImg);
    const { ver: locVer } = await createLocationFixture(creator.project.id, creatorImg);
    const { story, shot } = await createStoryFixture(creator.project.id, creatorImg, {
      characterVersionId: charVer.id,
      locationVersionId: locVer.id,
    });

    const status = await getGenerationWorkspaceStatus(db, creator.account.id, creator.project.id);
    expect(status.disabledProviders).toContain("vertex");
    expect(status.capabilities.video).toBe(true);
    expect(status.capabilities.maskInpaint).toBe(true);
    expect(status.capabilities.visionLlm).toBe(true);

    // Draft Motion Preview -> Alibaba video-happywan-draft
    const draftMotion = await quoteAndQueueShotDraftMotion(
      db,
      creator.account.id,
      shot.id,
      { durationSeconds: 4, quoteOnly: true },
    );
    expect(draftMotion.modelCode).toBe("video-happywan-draft");

    // Pre-Prod Consistency Smoke Test -> Alibaba video-happywan-draft
    const smoke = await runPreProductionConsistencyTest(
      db,
      creator.account.id,
      creator.project.id,
      { locationVersionId: locVer.id, durationSeconds: 4, quoteOnly: true },
    );
    expect(smoke.modelCode).toBe("video-happywan-draft");

    // Character Video ID -> Alibaba video-happywan-draft
    const videoIdQuote = await generateCharacterVideoId(db, creator.account.id, {
      versionId: charVer.id,
      durationSeconds: 4,
      quoteOnly: true,
    });
    expect(videoIdQuote.modelCode).toBe("video-happywan-draft");

    // Multi-Take -> Alibaba video model
    const multiTake = await queueShotMultiTakeOrChunk(
      db,
      creator.account.id,
      shot.id,
      { mode: "multi_take", takeCount: 2, durationSeconds: 4 },
      randomUUID(),
    );
    expect(multiTake.queued.length).toBeGreaterThan(0);
    const firstTakeJob = await getJob(db, creator.account.id, multiTake.queued[0]!.jobId);
    expect(firstTakeJob.modelCode).toBe("video-happywan-draft");

    // Localized Mask Inpainting (no modelCode specified) -> Alibaba image-wan-pro
    const maskPng = await tinyPngDataUrl();
    const inpaint = await queueAssetMaskInpaint(
      db,
      creator.account.id,
      creatorImg,
      { maskBase64Png: maskPng, prompt: "Remove stray lantern" },
      randomUUID(),
    );
    expect(inpaint.modelCode).toBe("image-wan-pro");

    // Explicit Vertex mask inpaint model -> 503 PROVIDER_DISABLED
    await expect(
      queueAssetMaskInpaint(
        db,
        creator.account.id,
        creatorImg,
        { maskBase64Png: maskPng, prompt: "Remove stray lantern", modelCode: "image-nano-banana-3" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Sketch-to-Shots -> Alibaba Vision LLM works without Vertex
    const sketchRes = await translateStoryboardSketchToShots(creator.account.id, story.id, {
      sketchDataUrl: maskPng,
      desiredShotCount: 2,
    });
    expect(sketchRes.suggestedShots.length).toBeGreaterThan(0);

    // Visual Consistency QA works without Vertex (computes Sharp palette/lighting heuristics cleanly)
    const vc = await analyzeShotVisualConsistency(creator.account.id, shot.id);
    expect(vc.paletteScore).not.toBeNull();
    expect(vc.lightingScore).not.toBeNull();

    // Smart Auto picks Alibaba video model, never Vertex
    const autoVideo = await resolveSmartAuto(creator.account.id, creator.project.id, {
      surface: "video",
      intentText: "Hero walks through forest mist",
      locale: "en",
    });
    expect(autoVideo.modelCode).toBe("video-happywan-draft");

    // Support Chat: configuring Vertex model fails; failover from Vertex -> Alibaba works (Option A)
    await expect(
      updateSupportChatSettings(adminActorId, { mode: "catalog", modelCode: "llm-gemini-flash-lite", maxOutputTokens: 450, temperature: 0.2 }),
    ).rejects.toMatchObject({ status: 400, code: "PROVIDER_DISABLED" });

    // Simulate previously-saved Vertex support chat model before Vertex outage
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: true });
    await updateSupportChatSettings(adminActorId, { mode: "catalog", modelCode: "llm-gemini-flash-lite", maxOutputTokens: 450, temperature: 0.2 });
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });

    const runtimeSupport = await resolveSupportChatRuntimeModel();
    expect(runtimeSupport.mode).toBe("catalog");
    if (runtimeSupport.mode === "catalog") {
      expect(runtimeSupport.provider).toBe("alibaba");
      expect(runtimeSupport.modelCode).toBe("llm-qwen-flash");
      expect(runtimeSupport.fallbackFromModelCode).toBe("llm-gemini-flash-lite");
    }

    const supportSummary = await getSupportChatSettings();
    expect(supportSummary.effectiveRuntime?.modelCode).toBe("llm-qwen-flash");
    expect(supportSummary.effectiveRuntime?.fallbackFromModelCode).toBe("llm-gemini-flash-lite");
    const activeSupportModels = await listActiveLlmModels();
    const geminiEntry = activeSupportModels.find((m) => m.code === "llm-gemini-flash-lite");
    expect(geminiEntry?.providerEnabled).toBe(false);
    expect(geminiEntry?.effectiveEnabled).toBe(false);

    // Admin Models & AI Providers overview reflect effective status
    const adminModels = await listModelVersions();
    const veoRow = adminModels.find((m) => m.code === "video-preview-4s");
    expect(veoRow?.enabled).toBe(true); // Per-model override preserved!
    expect(veoRow?.providerEnabled).toBe(false);
    expect(veoRow?.effectiveEnabled).toBe(false);

    const overview = await getAdminAiProvidersOverview(db);
    const vertexSummary = overview.providers.find((p) => p.provider === "vertex");
    expect(vertexSummary?.config.enabled).toBe(false);
    expect(vertexSummary?.models.enabled).toBe(0);
    expect(vertexSummary?.models.configuredEnabled).toBeGreaterThan(0);
  });

  it("Scenario 2 — Alibaba Cloud disabled: falls back Prompt Expander, Scene Generator, Casting Funnel, Lineup, and Support Chat to Vertex", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    await addTopupCredits(creator.account.id, 300);
    const img = await createApprovedImage(creator.account.id, creator.project.id, "Style Anchor");
    const { story } = await createStoryFixture(creator.project.id, img);

    // Save Alibaba model in support chat, then disable Alibaba
    await updateSupportChatSettings(adminActorId, { mode: "catalog", modelCode: "llm-qwen-flash", maxOutputTokens: 450, temperature: 0.2 });
    await updateProviderConfig(db, adminActorId, "alibaba", { enabled: false });

    // Direct Alibaba quote blocked
    await expect(
      createQuote(
        db,
        creator.account.id,
        quoteInput.parse({
          universeId: creator.project.id,
          kind: "image",
          modelCode: "image-wan-standard",
          parameters: { prompt: "Emerald tower at sunset" },
        }),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Support Chat fails over to Vertex llm-gemini-flash-lite
    const supportRuntime = await resolveSupportChatRuntimeModel();
    expect(supportRuntime.mode).toBe("catalog");
    if (supportRuntime.mode === "catalog") {
      expect(supportRuntime.provider).toBe("vertex");
      expect(supportRuntime.modelCode).toBe("llm-gemini-flash-lite");
      expect(supportRuntime.fallbackFromModelCode).toBe("llm-qwen-flash");
    }

    // Prompt Expander works via Vertex LLM fallback
    const expanded = await expandPromptWithModelSkill({
      db,
      modelCode: "video-preview-4s",
      kind: "video",
      brief: "Hero opens ancient gate in golden dawn light",
      locale: "en",
    });
    expect(expanded.expandedPrompt.length).toBeGreaterThan(10);

    // Scene Generator omitting modelCode resolves to Vertex llm-gemini-flash-lite!
    const sceneQuote = await quoteGeneratedScene(creator.account.id, story.id, {
      prompt: "Kael negotiates safe passage at the bridge",
      shotCount: 3,
    });
    expect(sceneQuote.quoteId).toBeTruthy();

    // Scene Generator explicitly requesting Alibaba model -> 503 PROVIDER_DISABLED
    await expect(
      quoteGeneratedScene(creator.account.id, story.id, {
        prompt: "Kael negotiates safe passage at the bridge",
        modelCode: "llm-qwen-flash",
        shotCount: 3,
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Casting Funnel & Supporting Lineup fall back to Vertex image models
    const funnel = await generateCharacterCastingFunnel(
      creator.account.id,
      creator.project.id,
      { mode: "face_funnel", characterName: "Lyra", archetypeNotes: "Sharp jawline, amber eyes, braided dark hair" },
      randomUUID(),
    );
    const funnelJob = await getJob(db, creator.account.id, funnel.jobId);
    expect(funnelJob.modelCode).toMatch(/^image-(reference|nano-banana-3)$/);

    const lineup = await generateSupportingCastLineup(
      creator.account.id,
      creator.project.id,
      {
        mode: "supporting_lineup",
        groupName: "Forest Wardens",
        members: [
          { name: "Bram", role: "Scout" },
          { name: "Sera", role: "Archivist" },
        ],
      },
      randomUUID(),
    );
    const lineupJob = await getJob(db, creator.account.id, lineup.jobId);
    expect(lineupJob.modelCode).toMatch(/^image-(reference|nano-banana-3)$/);

    // Smart Auto picks Vertex image models
    const autoImg = await resolveSmartAuto(creator.account.id, creator.project.id, {
      surface: "image",
      intentText: "Golden fortress",
      locale: "en",
    });
    expect(autoImg.modelCode).toMatch(/^image-(reference|nano-banana-3)$/);
  });

  it("Scenario 3 — ElevenLabs disabled: hides all audio & lip-sync models, blocks TTS/Voice Design/Bind/Auto-Caption cleanly, and keeps visual/LLM alive", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    await addTopupCredits(creator.account.id, 300);
    const img = await createApprovedImage(creator.account.id, creator.project.id, "Audio Test Ref");
    const { story, scene, dialogue } = await createStoryFixture(creator.project.id, img);
    const { char } = await createCharacterFixture(creator.project.id, img);

    const [audioAsset] = await db
      .insert(storedImages)
      .values({
        ownerUserId: creator.account.id,
        universeId: creator.project.id,
        assetType: "audio",
        title: "Narration",
        originalName: "narration.mp3",
        mime: "audio/mpeg",
        bytes: 4096,
        durationMs: 5000,
        sha256: randomUUID().replaceAll("-", "").padEnd(64, "b"),
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning();
    const comp = emptyComposition();
    comp.clips = [createClip("A1", 0, 5000, audioAsset.id)];
    await db.insert(storyTimelines).values({
      storyId: story.id,
      revision: 1,
      composition: comp,
      updatedBy: creator.account.id,
    });

    await updateProviderConfig(db, adminActorId, "elevenlabs", { enabled: false });

    const activeModels = await listModels(db);
    expect(activeModels.some((m) => m.provider === "elevenlabs")).toBe(false);
    expect(activeModels.some((m) => m.code === "video-lipsync")).toBe(false);
    expect(activeModels.some((m) => m.kind === "audio")).toBe(false);

    const status = await getGenerationWorkspaceStatus(db, creator.account.id, creator.project.id);
    expect(status.capabilities.audio).toBe(false);
    expect(status.capabilities.lipSync).toBe(false);
    expect(status.capabilities.autoCaption).toBe(false);
    expect(status.capabilities.dialogueTts).toBe(false);
    expect(status.capabilities.voiceDesign).toBe(false);
    expect(status.capabilities.audioIsolation).toBe(false);
    expect(status.capabilities.image).toBe(true);
    expect(status.capabilities.video).toBe(true);

    // Auto-caption quote returns reason: "provider_disabled"
    const captionQuote = await quoteAutoCaption(creator.account.id, story.id, {
      scope: "timeline",
      clipIds: [],
      language: "en",
      stylePreset: "subtitle",
      maxWordsPerCue: 6,
      replaceExisting: true,
    });
    expect(captionQuote.allowed).toBe(false);
    expect(captionQuote.reason).toBe("provider_disabled");

    // Auto-caption execution rejects with 503 PROVIDER_DISABLED
    await expect(
      generateAutoCaptions(creator.account.id, story.id, {
        scope: "timeline",
        clipIds: [],
        language: "en",
        stylePreset: "subtitle",
        maxWordsPerCue: 6,
        replaceExisting: true,
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Dialogue TTS, Batch Dialogue, Voice Design, and Voice Bind all reject with 503 PROVIDER_DISABLED
    await expect(
      quoteDialogueAudio(creator.account.id, dialogue.id, { quoteOnly: true }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    await expect(
      queueSceneDialogueBatch(db, creator.account.id, scene.id, {}, randomUUID()),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    await expect(
      designVoiceFromCharacterPersona(creator.account.id, char.id, { customVibe: "warm narrator", quoteOnly: true }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    await expect(
      bindDesignedVoiceToCharacter(creator.account.id, char.id, { providerVoiceId: "Rachel" }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Smart Auto audio returns modelCode: null safely
    const autoAudio = await resolveSmartAuto(creator.account.id, creator.project.id, {
      surface: "audio_tts",
      intentText: "Warm opening narration",
      locale: "en",
    });
    expect(autoAudio.modelCode).toBeNull();
  });

  it("Scenario 4 — Non-destructive toggle preserves individual generation_model_catalog.enabled overrides & invalidates Support Knowledge cache", async () => {
    const { db } = setup;

    await db
      .update(generationModelCatalog)
      .set({ enabled: false })
      .where(eq(generationModelCatalog.code, "video-veo-pro-8s"));

    try {
      const kbBefore = await getSupportKnowledgeBase();
      const kbVideoBefore = kbBefore.find((c) => c.id === "models:video:en")?.text ?? "";
      const kbCreatorBefore = kbBefore.find((c) => c.id === "plan:creator:en")?.text ?? "";
      expect(kbVideoBefore).toContain("Veo");

      await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });
      const modelsWhileOff = await listModels(db);
      expect(modelsWhileOff.some((m) => getModelRegistryEntry(m.code)?.provider === "vertex")).toBe(false);

      const kbWhileOff = await getSupportKnowledgeBase();
      const kbVideoWhileOff = kbWhileOff.find((c) => c.id === "models:video:en")?.text ?? "";
      const kbCreatorWhileOff = kbWhileOff.find((c) => c.id === "plan:creator:en")?.text ?? "";
      expect(kbVideoWhileOff).not.toContain("Veo");
      expect(kbCreatorWhileOff).not.toEqual(kbCreatorBefore);

      await updateProviderConfig(db, adminActorId, "vertex", { enabled: true });
      const modelsAfterOn = await listModels(db);
      expect(modelsAfterOn.some((m) => m.code === "video-preview-4s")).toBe(true);
      // Individual per-model override MUST still be disabled!
      expect(modelsAfterOn.some((m) => m.code === "video-veo-pro-8s")).toBe(false);
    } finally {
      await db
        .update(generationModelCatalog)
        .set({ enabled: true })
        .where(eq(generationModelCatalog.code, "video-veo-pro-8s"));
    }
  });

  it("Scenario 5 (Adversarial) — Quote-to-Submit race rejects with 503 PROVIDER_DISABLED and reserves 0 credits", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    const img = await createApprovedImage(creator.account.id, creator.project.id, "Race Ref");

    // Quote created while Vertex is enabled
    const quote = await createQuote(
      db,
      creator.account.id,
      quoteInput.parse({
        universeId: creator.project.id,
        kind: "video",
        modelCode: "video-preview-4s",
        parameters: { prompt: "Mist clears over golden bridge" },
        referenceVersionIds: [img],
      }),
    );

    const usageBefore = await readUsage(db, creator.account.id);

    // Admin disables Vertex BEFORE user confirms submit
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });

    await expect(
      submitJob(db, creator.account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID()),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Zero credits reserved or deducted!
    const usageAfter = await readUsage(db, creator.account.id);
    expect(usageAfter.available).toBe(usageBefore.available);
    expect(usageAfter.reserved).toBe(0);
  });

  it("Scenario 6 (Adversarial) — Worker job queued before provider disable fails immediately on attempt 1 with PROVIDER_DISABLED and releases all reserved credits", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    const img = await createApprovedImage(creator.account.id, creator.project.id, "Queued Ref");

    // Submit while Vertex is still enabled
    const quote = await createQuote(
      db,
      creator.account.id,
      quoteInput.parse({
        universeId: creator.project.id,
        kind: "video",
        modelCode: "video-preview-4s",
        parameters: { prompt: "Golden lantern rises in evening sky" },
        referenceVersionIds: [img],
      }),
    );
    const { jobId } = await submitJob(
      db,
      creator.account.id,
      { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
      randomUUID(),
    );
    const usageDuringReserve = await readUsage(db, creator.account.id);
    expect(usageDuringReserve.reserved).toBe(quote.creditAmount);

    // Admin disables Vertex BEFORE worker picks up the job
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });

    // Process ONCE -> must fail immediately (NOT retry 3x, NOT enter RECONCILIATION) and release credits!
    await processGeneration(db, jobId);
    const jobAfter = await getJob(db, creator.account.id, jobId);
    expect(jobAfter.status).toBe("FAILED");
    expect(jobAfter.errorCode).toBe("PROVIDER_DISABLED");
    expect(jobAfter.creditsReserved).toBe(0);

    const usageAfter = await readUsage(db, creator.account.id);
    expect(usageAfter.reserved).toBe(0);
    expect(usageAfter.available).toBe(usageDuringReserve.available + quote.creditAmount);
  });

  it("Scenario 7 (Adversarial) — Multi-provider outage matrix (Vertex+Alibaba OFF, and ALL 3 OFF) degrades cleanly with zero 500s", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    const img = await createApprovedImage(creator.account.id, creator.project.id, "Outage Ref");
    const charRefImg = await createApprovedImage(creator.account.id, creator.project.id, "Outage Char Ref");
    const { ver: charVer } = await createCharacterFixture(creator.project.id, charRefImg);
    const { story, shot } = await createStoryFixture(creator.project.id, img, {
      characterVersionId: charVer.id,
    });

    // Sub-case A: Vertex + Alibaba OFF (only ElevenLabs ON)
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });
    await updateProviderConfig(db, adminActorId, "alibaba", { enabled: false });

    const supportOnlyEleven = await resolveSupportChatRuntimeModel();
    expect(supportOnlyEleven.mode).toBe("rag_only");
    expect(supportOnlyEleven.fallbackReason).toBe("provider_disabled");

    // Visual Consistency QA gracefully degrades to deterministic sharp_heuristic even in live mode!
    vi.stubEnv("AI_LLM_PROVIDER_MODE", "live");
    try {
      const vcFallback = await analyzeShotVisualConsistency(creator.account.id, shot.id, {
        providerProcessingAccepted: true,
      });
      expect(vcFallback.mode).toBe("sharp_heuristic");
      expect(vcFallback.paletteScore).not.toBeNull();
      expect(vcFallback.lightingScore).not.toBeNull();
    } finally {
      vi.stubEnv("AI_LLM_PROVIDER_MODE", "mock");
    }

    // Sketch-to-Shots & Prompt Expander return 503 PROVIDER_DISABLED cleanly
    await expect(
      translateStoryboardSketchToShots(creator.account.id, story.id, {
        sketchDataUrl: await tinyPngDataUrl(),
        desiredShotCount: 2,
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    await expect(
      expandPromptWithModelSkill({
        db,
        modelCode: "video-happywan-draft",
        kind: "video",
        brief: "Hero runs through ancient forest",
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Smart Auto video never leaks video-lipsync when both visual providers are off!
    const autoVideo = await resolveSmartAuto(creator.account.id, creator.project.id, {
      surface: "video",
      intentText: "Fast chase scene",
      locale: "en",
    });
    expect(autoVideo.modelCode).toBeNull();

    // Sub-case B: ALL 4 providers OFF
    await updateProviderConfig(db, adminActorId, "elevenlabs", { enabled: false });
    expect(await listModels(db)).toEqual([]);

    const allOffStatus = await getGenerationWorkspaceStatus(db, creator.account.id, creator.project.id);
    expect(allOffStatus.enabledProviders).toEqual([]);
    expect([...allOffStatus.disabledProviders].sort()).toEqual(["alibaba", "elevenlabs", "nexabot", "vertex"]);
    expect(Object.values(allOffStatus.capabilities).every((v) => v === false)).toBe(true);
  });

  it("Scenario 8 — NexaBot dynamic opt-in, cross-provider failover (TTS/SFX/LLM/Explorer), zero-orphan Outpaint guard, and worker kill-switch", async () => {
    const { db } = setup;
    const creator = await fixture(db);
    await grantPlan(db, creator.account.id, "creator");
    await addTopupCredits(creator.account.id, 300);
    const img = await createApprovedImage(creator.account.id, creator.project.id, "NexaBot Ref");
    const { story, scene, dialogue } = await createStoryFixture(creator.project.id, img);

    // 1. NexaBot is disabled by default -> hidden from listModels and direct quote rejected with 503 PROVIDER_DISABLED
    expect((await listModels(db)).some((m) => m.provider === "nexabot")).toBe(false);
    await expect(
      createQuote(
        db,
        creator.account.id,
        quoteInput.parse({
          universeId: creator.project.id,
          kind: "video",
          modelCode: "video-nexabot-muse2",
          parameters: { prompt: "Blocked while NexaBot disabled", durationSeconds: 10 },
        }),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // 2. Outpaint fails over cleanly to Alibaba when Vertex is OFF (never crashes on hardcoded Vertex model!)
    await updateProviderConfig(db, adminActorId, "vertex", { enabled: false });
    const outpaintRes = await queueAssetOutpaint(
      db,
      creator.account.id,
      img,
      { targetAspect: "9:16", prompt: "Extend lush canopy skyward" },
      randomUUID(),
    );
    const outpaintJob = await getJob(db, creator.account.id, outpaintRes.jobId);
    expect(outpaintJob.modelCode).toBe("image-wan-pro");

    // 3. Enable NexaBot and disable Vertex + Alibaba + ElevenLabs -> NexaBot becomes sole active provider!
    await updateProviderConfig(db, adminActorId, "nexabot", { enabled: true });
    await updateProviderConfig(db, adminActorId, "alibaba", { enabled: false });
    await updateProviderConfig(db, adminActorId, "elevenlabs", { enabled: false });

    // Outpaint rejects BEFORE persisting any derived canvas/mask assets (0 orphaned files!)
    const assetsBeforeOutpaint = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.universeId, creator.project.id));
    await expect(
      queueAssetOutpaint(
        db,
        creator.account.id,
        img,
        { targetAspect: "9:16" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });
    const assetsAfterOutpaint = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.universeId, creator.project.id));
    expect(assetsAfterOutpaint).toHaveLength(assetsBeforeOutpaint.length);

    // Capability flags reflect NexaBot-only reality (no visionLlm, no maskInpaint, no autoCaption; yes image/video/audio/sfx/music/dialogueTts/llm)
    const nexaOnlyStatus = await getGenerationWorkspaceStatus(db, creator.account.id, creator.project.id);
    expect(nexaOnlyStatus.enabledProviders).toEqual(["nexabot"]);
    expect(nexaOnlyStatus.capabilities).toMatchObject({
      image: true,
      video: true,
      audio: true,
      sfx: true,
      music: true,
      llm: true,
      dialogueTts: true,
      promptExpand: true,
      visionLlm: false,
      maskInpaint: false,
      lipSync: false,
      autoCaption: false,
    });

    // Explorer automatically receives video-nexabot-omni (6 cr flat!) and image-nexabot-muse2 (3 cr)
    const explorer = await fixture(db);
    const explorerCatalog = await listModelsForAccount(db, explorer.account.id);
    expect(explorerCatalog.models.find((m) => m.code === "video-nexabot-omni")?.allowedByPlan).toBe(true);
    expect(explorerCatalog.models.find((m) => m.code === "image-nexabot-muse2")?.allowedByPlan).toBe(true);

    const flatMuseQuote = await createQuote(
      db,
      creator.account.id,
      quoteInput.parse({
        universeId: creator.project.id,
        kind: "video",
        modelCode: "video-nexabot-muse2",
        parameters: { prompt: "30-second emerald temple sweep", durationSeconds: 30 },
      }),
    );
    expect(flatMuseQuote.creditAmount).toBe(10);

    // Dialogue TTS fails over to voice-nexabot when ElevenLabs is disabled!
    const ttsQuote = await quoteDialogueAudio(creator.account.id, dialogue.id, { quoteOnly: true });
    expect(ttsQuote.modelCode).toBe("voice-nexabot");

    // Room-Tone SFX fails over to audio-nexabot-sfx!
    const roomTone = await queueContinuousRoomToneBed(creator.account.id, story.id, {
      sceneId: scene.id,
      durationSeconds: 10,
      idempotencyKey: randomUUID(),
    });
    const roomToneJob = await getJob(db, creator.account.id, roomTone.jobId);
    expect(roomToneJob.modelCode).toBe("audio-nexabot-sfx");

    // Support Chat & Scene Generator fail over to llm-nexabot-chat, while Vision Sketch-to-Shots stays blocked (supportsVision: false)
    const supportRuntime = await resolveSupportChatRuntimeModel();
    expect(supportRuntime.mode).toBe("catalog");
    if (supportRuntime.mode === "catalog") {
      expect(supportRuntime.provider).toBe("nexabot");
      expect(supportRuntime.modelCode).toBe("llm-nexabot-chat");
    }

    const sceneQuote = await quoteGeneratedScene(creator.account.id, story.id, {
      prompt: "Kael meets the archivist at dawn",
      shotCount: 2,
    });
    expect(sceneQuote.quoteId).toBeTruthy();

    await expect(
      translateStoryboardSketchToShots(creator.account.id, story.id, {
        sketchDataUrl: await tinyPngDataUrl(),
        desiredShotCount: 2,
      }),
    ).rejects.toMatchObject({ status: 503, code: "PROVIDER_DISABLED" });

    // Worker pre-dispatch fresh DB check fails queued NexaBot job immediately if admin disables NexaBot mid-flight
    const queuedNexa = await submitJob(
      db,
      creator.account.id,
      { quoteId: flatMuseQuote.quoteId, acknowledgedWarningIds: [] },
      randomUUID(),
    );
    await updateProviderConfig(db, adminActorId, "nexabot", { enabled: false });
    await processGeneration(db, queuedNexa.jobId);
    const failedJob = await getJob(db, creator.account.id, queuedNexa.jobId);
    expect(failedJob.status).toBe("FAILED");
    expect(failedJob.errorCode).toBe("PROVIDER_DISABLED");
    expect(failedJob.creditsReserved).toBe(0);
  });

  it("IT2-13: does not count failed LLM jobs or unsubmitted LLM quotes against monthlyLlmCalls", async () => {
    const db = setup.db;
    const { countMonthlyLlmUsage } = await import("@/modules/generation/budget");
    const { generationJobs, generationQuotes } = await import("@/db/schema");
    const { account, project } = await fixture(db);
    const now = new Date();
    const periodStart = new Date(now.getTime() - 60_000);

    // Unsubmitted expired LLM quote
    await db.insert(generationQuotes).values({
      ownerUserId: account.id,
      universeId: project.id,
      modelCode: "llm-qwen-flash",
      modelVersion: 1,
      kind: "llm",
      providerMode: "mock",
      parameters: {},
      prompt: "Expired preview quote",
      credits: 1,
      estimatedStorageBytes: 1024,
      expiresAt: new Date(now.getTime() - 1000),
      createdAt: now,
    });

    // Submitted FAILED LLM job
    const [failedQuote] = await db.insert(generationQuotes).values({
      ownerUserId: account.id,
      universeId: project.id,
      modelCode: "llm-qwen-flash",
      modelVersion: 1,
      kind: "llm",
      providerMode: "mock",
      parameters: {},
      prompt: "Failed LLM job quote",
      credits: 1,
      estimatedStorageBytes: 1024,
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: now,
    }).returning({ id: generationQuotes.id });
    await db.insert(generationJobs).values({
      ownerUserId: account.id,
      universeId: project.id,
      quoteId: failedQuote!.id,
      modelCode: "llm-qwen-flash",
      modelVersion: 1,
      provider: "mock",
      status: "FAILED",
      idempotencyKey: `it2-failed-llm-${randomUUID()}`,
      createdAt: now,
    });

    // Submitted COMPLETED LLM job (SHOULD count as 1!)
    const [okQuote] = await db.insert(generationQuotes).values({
      ownerUserId: account.id,
      universeId: project.id,
      modelCode: "llm-qwen-flash",
      modelVersion: 1,
      kind: "llm",
      providerMode: "mock",
      parameters: {},
      prompt: "Completed LLM job quote",
      credits: 1,
      estimatedStorageBytes: 1024,
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: now,
    }).returning({ id: generationQuotes.id });
    await db.insert(generationJobs).values({
      ownerUserId: account.id,
      universeId: project.id,
      quoteId: okQuote!.id,
      modelCode: "llm-qwen-flash",
      modelVersion: 1,
      provider: "mock",
      status: "COMPLETED",
      idempotencyKey: `it2-ok-llm-${randomUUID()}`,
      createdAt: now,
    });

    expect(await countMonthlyLlmUsage(db, account.id, periodStart)).toBe(1);
  });
});
