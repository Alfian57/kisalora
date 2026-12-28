import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  assetDependencies,
  characterReferenceSlots,
  characterVersions,
  dialogueLines,
  generationJobs,
  generationQuotes,
  scenes,
  shots,
  storedImages,
  stories,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { approveImage } from "@/modules/asset/service";
import { grantCredit } from "@/modules/credit/ledger";
import {
  generateCharacterLookbookSheet,
  generateCharacterReferenceSlot,
} from "@/modules/generation/character-slot";
import {
  promoteShotPreviewToProduction,
  queueSceneDialogueBatch,
  quoteAndQueueScenePreviewSheet,
  quoteAndQueueShotDraftMotion,
  quoteAndQueueWorldPropsSheet,
} from "@/modules/generation/scene-preview";
import { createQuote, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { createCharacter } from "@/modules/story/references";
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

describe("Cheap Scene Preview, Consolidated 1-Image Sheets & Reuse Guard Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    vi.stubEnv("AI_PROVIDER_MODE", "mock");
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    state.db = null;
    await setup?.close();
  });

  it("generates a 1-image Scene Storyboard Sheet, auto-slices 4 shots at 0 credits without clobbering pictureId, and runs 1-call Scene Dialogue Batch", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "creator");
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `seed-${randomUUID()}`, 1000),
    );

    const [story] = await db
      .insert(stories)
      .values({ universeId: project.id, title: "Chronicle Ep 1", language: "en" })
      .returning({ id: stories.id });
    const [scene] = await db
      .insert(scenes)
      .values({ storyId: story!.id, position: 1, title: "Bridge Encounter", summary: "Meet on bridge" })
      .returning({ id: scenes.id });

    // Pre-existing approved canonical frame on shot 1 to verify slicing NEVER clobbers pictureId
    const [canonicalFrame] = await db
      .insert(storedImages)
      .values({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        originalName: "canonical.png",
        mime: "image/png",
        bytes: 1024,
        sha256: "a".repeat(64),
        width: 128,
        height: 128,
        readyAt: new Date(),
        approvedAt: new Date(),
      })
      .returning({ id: storedImages.id });

    const insertedShots = await db
      .insert(shots)
      .values([
        {
          sceneId: scene!.id,
          position: 1,
          title: "Wide Bridge",
          action: "Hero steps onto misty bridge",
          durationMs: 3000,
          production: { pictureId: canonicalFrame!.id, cameraAngle: "establishing" },
        },
        {
          sceneId: scene!.id,
          position: 2,
          title: "Close Reaction",
          action: "Hero grips silver lantern",
          durationMs: 2500,
          production: { cameraAngle: "close_up" },
        },
        {
          sceneId: scene!.id,
          position: 3,
          title: "Over Shoulder",
          action: "Shadow appears at far end",
          durationMs: 3500,
          production: { cameraAngle: "over_the_shoulder" },
        },
        {
          sceneId: scene!.id,
          position: 4,
          title: "Low Heroic",
          action: "Hero raises lantern high",
          durationMs: 3000,
          production: { cameraAngle: "low_angle" },
        },
      ])
      .returning({ id: shots.id, position: shots.position });

    await db.insert(dialogueLines).values([
      {
        storyId: story!.id,
        shotId: insertedShots[0]!.id,
        speaker: "Alya",
        text: "Who goes there in the fog?",
        spokenLanguage: "en",
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
        startMs: 200,
        endMs: 2200,
      },
      {
        storyId: story!.id,
        shotId: insertedShots[2]!.id,
        speaker: "Raka",
        text: "Only a friend bearing news.",
        spokenLanguage: "en",
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
        startMs: 300,
        endMs: 2500,
      },
    ]);

    const sheetRes = await quoteAndQueueScenePreviewSheet(
      db,
      owner.id,
      scene!.id,
      {},
      randomUUID(),
    );
    if (!("jobId" in sheetRes) || !sheetRes.jobId) throw new Error("Expected queued sheet job");
    expect(sheetRes.grid).toEqual({ cols: 2, rows: 2 });
    expect(sheetRes.shotIds).toHaveLength(4);

    // Execute worker on the single sheet job
    await processGeneration(db, sheetRes.jobId);

    const [jobRow] = await db
      .select({ status: generationJobs.status })
      .from(generationJobs)
      .where(eq(generationJobs.id, sheetRes.jobId));
    expect(jobRow?.status).toBe("COMPLETED");

    const [sheetAsset] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.generationJobId, sheetRes.jobId));
    expect(sheetAsset?.id).toBeTruthy();

    // All 4 shots must receive distinct previewPictureIds; shot 1's canonical pictureId must remain intact
    const updatedShots = await db
      .select({ id: shots.id, position: shots.position, production: shots.production })
      .from(shots)
      .where(inArray(shots.id, insertedShots.map((s) => s.id)));
    const byPos = new Map(updatedShots.map((s) => [s.position, s]));
    const previewIds = updatedShots.map((s) => s.production.previewPictureId).filter(Boolean);
    expect(previewIds).toHaveLength(4);
    expect(new Set(previewIds).size).toBe(4);
    expect(byPos.get(1)!.production.pictureId).toBe(canonicalFrame!.id);
    expect(byPos.get(2)!.production.previewSource).toBe("animatic_sheet");

    // Verify provenance edges sheet -> sliced panels
    const deps = await db
      .select()
      .from(assetDependencies)
      .where(
        and(
          eq(assetDependencies.universeId, project.id),
          eq(assetDependencies.sourceAssetId, sheetAsset!.id),
        ),
      );
    expect(deps).toHaveLength(4);
    expect(deps.every((d) => d.relation === "reference_to_output")).toBe(true);

    // 1-Call Scene Dialogue Batch covers both spoken lines in ONE audio-dialogue job
    const dlgRes = await queueSceneDialogueBatch(db, owner.id, scene!.id, {}, randomUUID());
    if (!("jobId" in dlgRes) || !dlgRes.jobId) throw new Error("Expected queued dialogue batch job");
    expect(dlgRes.modelCode).toBe("audio-dialogue");
    expect(dlgRes.lineCount).toBe(2);
  });

  it("generates low-cost Draft Motion 480p video (44 cr), attaches previewVideoId, and promotes to final at 0 credits", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "starter");
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `draft-seed-${randomUUID()}`, 400),
    );

    const [story] = await db
      .insert(stories)
      .values({ universeId: project.id, title: "Draft Motion Test", language: "en" })
      .returning({ id: stories.id });
    const [scene] = await db
      .insert(scenes)
      .values({ storyId: story!.id, position: 1, title: "Opening", summary: "Intro" })
      .returning({ id: scenes.id });
    const [shot] = await db
      .insert(shots)
      .values({
        sceneId: scene!.id,
        position: 1,
        title: "Lantern Walk",
        action: "Walking slowly across misty courtyard",
        durationMs: 4000,
        production: { cameraAngle: "medium_shot", cameraMovement: "dolly_in" },
      })
      .returning({ id: shots.id });

    const draftRes = await quoteAndQueueShotDraftMotion(
      db,
      owner.id,
      shot!.id,
      { durationSeconds: 4 },
      randomUUID(),
    );
    if (!("jobId" in draftRes) || !draftRes.jobId) throw new Error("Expected draft job");
    expect(draftRes.modelCode).toBe("video-preview-4s");
    expect(draftRes.creditsReserved).toBe(44);

    await processGeneration(db, draftRes.jobId);

    const [afterWorker] = await db
      .select({ production: shots.production })
      .from(shots)
      .where(eq(shots.id, shot!.id));
    expect(afterWorker?.production.previewVideoId).toBeTruthy();
    expect(afterWorker?.production.previewSource).toBe("draft_video");
    expect(afterWorker?.production.videoId).toBeUndefined();

    // Promote draft preview to canonical production video at 0 credits
    const promoted = await promoteShotPreviewToProduction(owner.id, shot!.id, "video");
    expect(promoted.promoted).toBe(true);
    expect(promoted.assetId).toBe(afterWorker!.production.previewVideoId);

    const [afterPromote] = await db
      .select({ production: shots.production })
      .from(shots)
      .where(eq(shots.id, shot!.id));
    expect(afterPromote?.production.videoId).toBe(promoted.assetId);

    const [promotedAsset] = await db
      .select({ approvedAt: storedImages.approvedAt })
      .from(storedImages)
      .where(eq(storedImages.id, promoted.assetId));
    expect(promotedAsset?.approvedAt).not.toBeNull();
  });

  it("creates 1-image Master Character Sheet + Consolidated Multi-Accessory Sheet, Lookbook Sheet, World Props Sheet, and detects 0-credit reusable approved asset", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "creator");
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `sheet-seed-${randomUUID()}`, 600),
    );

    const char = await createCharacter(owner.id, project.id, {
      name: "Sora",
      identity: "Sky navigator",
      appearance: "Indigo coat, braided dark hair",
      imageId: null,
      profile: {
        outfit: "Indigo navigator coat",
        accessoryItems: ["Brass Sextant", "Emerald Compass", "Leather Flight Goggles", "Silver Whistle"],
        gallery: [
          { kind: "wardrobe", name: "Storm Gear", notes: "Waterproof waxed cloak" },
          { kind: "formal", name: "Academy Uniform", notes: "Gold trim jacket" },
        ],
      },
    });

    // 1. Generate Master Character Sheet (1 image 16:9 2K)
    const masterJob = await generateCharacterReferenceSlot(db, owner.id, {
      versionId: char.versionId,
      slot: "masterSheet",
      idempotencyKey: randomUUID(),
    });
    expect(masterJob.modelCode).toBe("image-seedream-lite");
    expect(masterJob.creditsReserved).toBe(8);
    await processGeneration(db, masterJob.jobId);

    const [masterAsset] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.generationJobId, masterJob.jobId));
    expect(masterAsset?.id).toBeTruthy();

    // Approve Master Sheet -> links masterSheet slot AND sets characterVersions.imageId automatically
    await approveImage(owner.id, masterAsset!.id);
    const [slotRow] = await db
      .select()
      .from(characterReferenceSlots)
      .where(
        and(
          eq(characterReferenceSlots.versionId, char.versionId),
          eq(characterReferenceSlots.slot, "masterSheet"),
        ),
      );
    expect(slotRow?.assetId).toBe(masterAsset!.id);

    const [verRow] = await db
      .select({ imageId: characterVersions.imageId })
      .from(characterVersions)
      .where(eq(characterVersions.id, char.versionId));
    expect(verRow?.imageId).toBe(masterAsset!.id);

    // 2. Generate Consolidated Accessories Sheet (all 4 accessories in ONE photo, referencing ONLY masterSheet!)
    const accJob = await generateCharacterReferenceSlot(db, owner.id, {
      versionId: char.versionId,
      slot: "accessoriesSheet",
      idempotencyKey: randomUUID(),
    });
    expect(accJob.referenceCount).toBe(1);
    const [accQuote] = await db
      .select({ prompt: generationQuotes.prompt, params: generationQuotes.parameters })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(eq(generationJobs.id, accJob.jobId));
    expect(accQuote?.prompt).toContain("Brass Sextant");
    expect(accQuote?.prompt).toContain("Emerald Compass");
    expect(accQuote?.prompt).toContain("Leather Flight Goggles");
    expect(accQuote?.prompt).toContain("Silver Whistle");
    expect(accQuote?.params.aspectRatio).toBe("16:9");

    // 3. Generate 1-Image Lookbook Sheet for 2 looks + 0-credit Sharp slice into gallery[i].imageId
    const lookbookRes = await generateCharacterLookbookSheet(db, owner.id, {
      versionId: char.versionId,
      idempotencyKey: randomUUID(),
    });
    if (!("jobId" in lookbookRes) || !lookbookRes.jobId) throw new Error("Expected lookbook job");
    await processGeneration(db, lookbookRes.jobId);

    const [updatedVer] = await db
      .select({ profile: characterVersions.profile })
      .from(characterVersions)
      .where(eq(characterVersions.id, char.versionId));
    expect(updatedVer?.profile?.gallery?.[0]?.imageId).toBeTruthy();
    expect(updatedVer?.profile?.gallery?.[1]?.imageId).toBeTruthy();
    expect(updatedVer?.profile?.gallery?.[0]?.imageId).not.toBe(
      updatedVer?.profile?.gallery?.[1]?.imageId,
    );

    // 4. Generate 1-Image World Props Consolidated Sheet for 3 props + 0-credit Sharp slice
    const propIds: string[] = [];
    for (const title of ["Sun Medallion", "Obsidian Key", "Map Tube"]) {
      const [rec] = await db
        .insert(worldRecords)
        .values({ universeId: project.id, kind: "prop" })
        .returning({ id: worldRecords.id });
      await db.insert(worldRecordVersions).values({
        recordId: rec!.id,
        version: 1,
        title,
        description: `Detailed ${title}`,
      });
      propIds.push(rec!.id);
    }
    const propsSheetRes = await quoteAndQueueWorldPropsSheet(
      db,
      owner.id,
      project.id,
      { propIds },
      randomUUID(),
    );
    if (!("jobId" in propsSheetRes) || !propsSheetRes.jobId) throw new Error("Expected props sheet job");
    await processGeneration(db, propsSheetRes.jobId);

    const updatedPropVersions = await db
      .select({ recordId: worldRecordVersions.recordId, referenceId: worldRecordVersions.referenceId })
      .from(worldRecordVersions)
      .where(inArray(worldRecordVersions.recordId, propIds));
    expect(updatedPropVersions.every((p) => Boolean(p.referenceId))).toBe(true);
    expect(new Set(updatedPropVersions.map((p) => p.referenceId)).size).toBe(3);

    // 5. Zero-Credit Exact-Match Duplicate Asset Reuse Guard
    const generalQuote1 = await createQuote(db, owner.id, {
      universeId: project.id,
      modelCode: "image-draft",
      kind: "image",
      referenceSelection: "manual",
      referenceVersionIds: [],
      parameters: {
        feature: "general",
        aspectRatio: "16:9",
        prompt: "Golden forest temple sunrise cinematic wide shot",
      },
    });
    expect(generalQuote1.reusableAsset).toBeNull();
    expect(generalQuote1.tokenMetrics.compactMode).toBe(true);
    expect(generalQuote1.tokenMetrics.estimatedPromptTokens).toBeGreaterThan(0);

    const genJob1 = await submitJob(
      db,
      owner.id,
      { quoteId: generalQuote1.quoteId, acknowledgedWarningIds: [] },
      `reuse-check-${randomUUID()}`,
    );
    await processGeneration(db, genJob1.jobId);
    const [genAsset1] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.generationJobId, genJob1.jobId));
    await approveImage(owner.id, genAsset1!.id);

    const generalQuote2 = await createQuote(db, owner.id, {
      universeId: project.id,
      modelCode: "image-draft",
      kind: "image",
      referenceSelection: "manual",
      referenceVersionIds: [],
      parameters: {
        feature: "general",
        aspectRatio: "16:9",
        prompt: "Golden forest temple sunrise cinematic wide shot",
      },
    });
    expect(generalQuote2.reusableAsset?.id).toBe(genAsset1!.id);
  });
});
