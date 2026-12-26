import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  characterReferenceSlots,
  characters,
  characterVersions,
  generationModelCatalog,
  generationQuotes,
  plans,
  storedImages,
  universes,
  user,
} from "@/db/schema";
import { retrieveUniverseContext } from "@/modules/ai/rag";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import { modelRegistry } from "@/modules/generation/model-registry";
import { createQuote, listModelsForAccount } from "@/modules/generation/service";
import { grantCredit } from "@/modules/credit/ledger";
import { mockSubscriptions } from "@/db/schema";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("grouped AI models, RAG grounding, and multi-angle character refs", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let explorerId: string;
  let studioId: string;
  let explorerUniverseId: string;
  let studioUniverseId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;

    // Migrations already seed the grouped model catalog (21 models).
    for (const m of modelRegistry) {
      await setup.db
        .insert(generationModelCatalog)
        .values({
          code: m.code,
          version: 1,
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
        })
        .onConflictDoNothing();
    }

    const [explorer, studio] = await setup.db
      .insert(user)
      .values([
        { name: "Explorer User", email: "explorer-ai@example.test", emailVerified: true },
        { name: "Studio User", email: "studio-ai@example.test", emailVerified: true },
      ])
      .returning({ id: user.id });
    explorerId = explorer!.id;
    studioId = studio!.id;

    const [studioPlan] = await setup.db.select().from(plans).where(eq(plans.code, "studio")).limit(1);
    const now = new Date();
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: studioId,
      planId: studioPlan!.id,
      paymentMode: "mock",
      periodStart: now,
      periodEnd: new Date(now.getTime() + 30 * 86_400_000),
    });

    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, explorerId, "WELCOME", "welcome-exp", 30, null, "mock");
      await grantCredit(tx, studioId, "SUBSCRIPTION", "sub-studio", 3000, null, "mock");
    });

    const [eu, su] = await setup.db
      .insert(universes)
      .values([
        { ownerUserId: explorerId, name: "Explorer World", projectLanguage: "en" },
        { ownerUserId: studioId, name: "Studio World", projectLanguage: "en" },
      ])
      .returning({ id: universes.id });
    explorerUniverseId = eu!.id;
    studioUniverseId = su!.id;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("groups models by kind and enforces Explorer vs Studio plan entitlements", async () => {
    const expModels = await listModelsForAccount(setup.db, explorerId);
    expect(expModels.groups.image.length).toBeGreaterThanOrEqual(2);
    expect(expModels.groups.video.length).toBeGreaterThanOrEqual(2);
    expect(expModels.groups.llm.length).toBeGreaterThanOrEqual(2);
    expect(expModels.groups.audio.length).toBeGreaterThanOrEqual(2);

    const draft = expModels.models.find((m) => m.code === "image-draft");
    const premiumVideo = expModels.models.find((m) => m.code === "video-premium-10s");
    expect(draft?.allowedByPlan).toBe(true);
    expect(premiumVideo?.allowedByPlan).toBe(false);

    // Explorer blocked from premium model quote
    await expect(
      createQuote(setup.db, explorerId, {
        universeId: explorerUniverseId,
        kind: "video",
        modelCode: "video-premium-10s",
        referenceVersionIds: [],
        parameters: { prompt: "Aerial castle flyover", feature: "shot" },
      }),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Explorer allowed draft image quote with harness + compiled prompt saved
    const quote = await createQuote(setup.db, explorerId, {
      universeId: explorerUniverseId,
      kind: "image",
      modelCode: "image-draft",
      referenceVersionIds: [],
      parameters: { prompt: "Forest gate at dawn", feature: "general" },
    });
    const [savedQuote] = await setup.db
      .select()
      .from(generationQuotes)
      .where(eq(generationQuotes.id, quote.quoteId));
    expect(savedQuote?.compiledPrompt).toContain("Forest gate at dawn");
  });

  it("rejects context identifiers from another universe even with a valid own story", async () => {
    const { stories, scenes, shots } = await import("@/db/schema");
    const [own] = await setup.db.insert(stories).values({ universeId: studioUniverseId, title: "Own", language: "en" }).returning();
    const [foreign] = await setup.db.insert(stories).values({ universeId: explorerUniverseId, title: "Private foreign", language: "en" }).returning();
    const [scene] = await setup.db.insert(scenes).values({ storyId: foreign.id, title: "Hidden", position: 1 }).returning();
    const [shot] = await setup.db.insert(shots).values({ sceneId: scene.id, title: "Hidden shot", action: "Private action", position: 1, durationMs: 3000 }).returning();
    await expect(retrieveUniverseContext(setup.db, { universeId: studioUniverseId, storyId: own.id, sceneId: scene.id })).rejects.toMatchObject({ status: 404 });
    await expect(retrieveUniverseContext(setup.db, { universeId: studioUniverseId, shotId: shot.id })).rejects.toMatchObject({ status: 404 });
  });

  it("retrieves multi-angle character reference notes into RAG context and harness", async () => {
    const [asset] = await setup.db
      .insert(storedImages)
      .values({
        ownerUserId: studioId,
        universeId: studioUniverseId,
        assetType: "image",
        originalName: "lyra-front.webp",
        mime: "image/webp",
        bytes: 1024,
        sha256: "b".repeat(64),
        width: 512,
        height: 768,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning({ id: storedImages.id });

    const [char] = await setup.db
      .insert(characters)
      .values({ universeId: studioUniverseId, name: "Lyra Vance" })
      .returning({ id: characters.id });
    const [ver] = await setup.db
      .insert(characterVersions)
      .values({
        characterId: char!.id,
        version: 1,
        identity: "Lantern bearer",
        appearance: "Emerald cloak with brass trim",
        imageId: asset!.id,
        approvedAt: new Date(),
      })
      .returning({ id: characterVersions.id });

    await setup.db.insert(characterReferenceSlots).values([
      { versionId: ver!.id, slot: "front", assetId: asset!.id, notes: "Neutral A-pose front view" },
      { versionId: ver!.id, slot: "bodyDetail", assetId: asset!.id, notes: "Crescent scar on left wrist" },
    ]);

    const rag = await retrieveUniverseContext(setup.db, {
      universeId: studioUniverseId,
      userPrompt: "Lyra holding a lantern",
      characterVersionIds: [ver!.id],
    });
    expect(rag.characters).toHaveLength(1);
    expect(rag.characters[0]?.slots).toHaveLength(2);
    expect(rag.recommendedReferenceAssetIds).toContain(asset!.id);

    const compiled = compilePromptWithHarness({
      feature: "character",
      kind: "image",
      targetSlot: "back",
      userPrompt: "Back view in mist",
      context: rag,
    });
    expect(compiled.compiledPrompt).toContain("Lyra Vance");
    expect(compiled.compiledPrompt).toContain("Crescent scar on left wrist");
    expect(compiled.compiledPrompt).toContain("rear back view turnaround");
  });
});
