import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characters,
  generationJobs,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  storyTimelines,
  universes,
  worldRecords,
  worldRecordVersions,
} from "@/db/schema";
import { commitStagedAsset, createScratchFilePath } from "@/modules/asset/storage";
import { grantCredit } from "@/modules/credit/ledger";
import {
  generateCharacterCastingFunnel,
  generateSupportingCastLineup,
  translateStoryboardSketchToShots,
} from "@/modules/generation/casting-funnel";
import { buildAndPersistReferenceCollage } from "@/modules/generation/collage-builder";
import { inspectAssetEditLineage } from "@/modules/generation/character-slot";
import { queueShotMultiTakeOrChunk } from "@/modules/generation/multi-take";
import { runPreProductionConsistencyTest } from "@/modules/generation/scene-preview";
import { createQuote } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { createCharacter } from "@/modules/story/references";
import { getStoryScriptSupervisorBoard } from "@/modules/story/script-supervisor";
import { applyTimelineColorMatch } from "@/modules/timeline/color-match";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { runAutomatedRoughCut } from "@/modules/timeline/rough-cut";
import {
  bindDesignedVoiceToCharacter,
  designVoiceFromCharacterPersona,
} from "@/modules/voice/service";
import { writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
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

async function createCommittedTestImage(
  db: Database,
  ownerUserId: string,
  universeId: string,
  opts: { r: number; g: number; b: number; title: string; parentAssetId?: string | null },
): Promise<string> {
  const buf = await sharp({
    create: { width: 256, height: 144, channels: 3, background: { r: opts.r, g: opts.g, b: opts.b } },
  })
    .png()
    .toBuffer();
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const [row] = await db
    .insert(storedImages)
    .values({
      ownerUserId,
      universeId,
      assetType: "image",
      renderSource: "upload",
      originalName: `${opts.title.toLowerCase().replace(/\s+/g, "-")}.png`,
      title: opts.title,
      parentAssetId: opts.parentAssetId ?? null,
      mime: "image/png",
      bytes: buf.length,
      sha256,
      width: 256,
      height: 144,
      readyAt: new Date(),
      approvedAt: new Date(),
    })
    .returning({ id: storedImages.id });
  const tmp = await createScratchFilePath(`test-img-${row!.id}.png`);
  await writeFile(tmp, buf);
  await commitStagedAsset(ownerUserId, universeId, "image", row!.id, tmp, buf.length, sha256, "image/png");
  return row!.id;
}

describe("Long-Form Filmmaking Pipeline Integration (Phases 1-3)", () => {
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

  it("propagates Master Style Anchor, flags stacked One-Pass edits, builds 0-cr Collage, and slices 4-Face Casting Funnel", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "creator");
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `lf-seed-${randomUUID()}`, 1200),
    );

    const styleAnchorId = await createCommittedTestImage(db, owner.id, project.id, {
      r: 18,
      g: 42,
      b: 34,
      title: "Hero Master Style Anchor",
    });
    const edit1Id = await createCommittedTestImage(db, owner.id, project.id, {
      r: 30,
      g: 50,
      b: 40,
      title: "Edit Pass 1",
      parentAssetId: styleAnchorId,
    });
    const edit2Id = await createCommittedTestImage(db, owner.id, project.id, {
      r: 45,
      g: 60,
      b: 48,
      title: "Edit Pass 2",
      parentAssetId: edit1Id,
    });

    // Lock Master Style Anchor on universe
    await db
      .update(universes)
      .set({ creativeConfig: { masterStyleAssetId: styleAnchorId } })
      .where(eq(universes.id, project.id));

    // One-Pass Edit Lineage check
    const lineage = await inspectAssetEditLineage(db, edit2Id);
    expect(lineage.editDepth).toBe(2);
    expect(lineage.rootBaseAssetId).toBe(styleAnchorId);

    // Quote referencing depth-2 asset must warn multiPassDegradation
    const stackedQuote = await createQuote(db, owner.id, {
      universeId: project.id,
      modelCode: "image-reference",
      kind: "image",
      referenceSelection: "manual",
      referenceVersionIds: [edit2Id],
      parameters: { feature: "character", prompt: "Add raincoat" },
    });
    expect(stackedQuote.warnings.some((w) => w.code === "multiPassDegradation")).toBe(true);

    // 0-Credit Smart Collage packs 2 images into private stored_images
    const collage = await buildAndPersistReferenceCollage(db, owner.id, project.id, {
      assetIds: [styleAnchorId, edit1Id],
      title: "Scene 1 Cast + Anchor Collage",
    });
    expect(collage.collageAssetId).toBeTruthy();
    expect(collage.sourceAssetIds).toHaveLength(2);

    // 4-Face Casting Funnel generates 1 image-draft sheet (5 cr) and auto-slices 4 face crops at 0 credits
    const funnel = await generateCharacterCastingFunnel(
      owner.id,
      project.id,
      {
        mode: "face_funnel",
        characterName: "Sena",
        archetypeNotes: "Sharp-eyed river courier with faint cheek scar",
        organicRealism: true,
      },
      randomUUID(),
    );
    expect(funnel.estimatedCredits).toBe(7);
    expect(funnel.usedMasterStyleAnchor).toBe(true);

    await processGeneration(db, funnel.jobId);
    const [sheetAsset] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.generationJobId, funnel.jobId));
    expect(sheetAsset?.id).toBeTruthy();

    const slicedFaces = await db
      .select({ id: storedImages.id, tags: storedImages.tags })
      .from(storedImages)
      .where(and(eq(storedImages.parentAssetId, sheetAsset!.id), eq(storedImages.renderSource, "extract")));
    expect(slicedFaces).toHaveLength(4);

    // Supporting Cast Lineup (8 cr, anchored to Master Style Anchor)
    const lineup = await generateSupportingCastLineup(
      owner.id,
      project.id,
      {
        mode: "supporting_lineup",
        groupName: "Harbor Watch",
        members: [
          { name: "Dara", role: "Captain" },
          { name: "Joko", role: "Lantern bearer" },
        ],
      },
      randomUUID(),
    );
    expect(lineup.estimatedCredits).toBe(7);
    expect(lineup.referenceCount).toBeGreaterThanOrEqual(1);
  });

  it("runs Script Supervisor Board, Rule of 2+ Prop Audit, Pre-Prod Consistency Test, Multi-Take & Auto-Chunk relay", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "creator");
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `sup-seed-${randomUUID()}`, 2000),
    );

    const frameImg = await createCommittedTestImage(db, owner.id, project.id, {
      r: 25,
      g: 48,
      b: 38,
      title: "Observatory Keyframe",
    });

    const [loc] = await db
      .insert(locations)
      .values({ universeId: project.id, name: "Observatory" })
      .returning({ id: locations.id });
    const [locVer] = await db
      .insert(locationVersions)
      .values({
        locationId: loc!.id,
        version: 1,
        description: "Glass dome observatory",
        imageId: frameImg,
        details: {
          spatialAnchor: "Brass astrolabe",
          motivatedLightSource: "Upper-left skylight",
          perspectiveMode: "three_quarter",
          environmentState: "base",
        },
        approvedAt: new Date(),
      })
      .returning({ id: locationVersions.id });

    const [propRec] = await db
      .insert(worldRecords)
      .values({ universeId: project.id, kind: "prop" })
      .returning({ id: worldRecords.id });
    const [propVer] = await db
      .insert(worldRecordVersions)
      .values({
        recordId: propRec!.id,
        version: 1,
        title: "Obsidian Key",
        description: "Ancient black stone key",
      })
      .returning({ id: worldRecordVersions.id });

    const [story] = await db
      .insert(stories)
      .values({ universeId: project.id, title: "Long Form Ep 1", language: "en" })
      .returning({ id: stories.id });
    const [scene] = await db
      .insert(scenes)
      .values({
        storyId: story!.id,
        position: 1,
        title: "Dome Confrontation",
        locationVersionId: locVer!.id,
      })
      .returning({ id: scenes.id });
    const insertedShots = await db
      .insert(shots)
      .values([
        {
          sceneId: scene!.id,
          position: 1,
          title: "Enter Dome",
          action: "Hero enters and examines brass astrolabe",
          durationMs: 12000,
          production: {
            pictureId: frameImg,
            contactShotLead: true,
            props: [{ versionId: propVer!.id }],
          },
        },
        {
          sceneId: scene!.id,
          position: 2,
          title: "Unlock Vault",
          action: "Hero inserts Obsidian Key",
          durationMs: 5000,
          production: {
            pictureId: frameImg,
            props: [{ versionId: propVer!.id }],
          },
        },
      ])
      .returning({ id: shots.id });

    // Visual Script Supervisor Board + Rule of 2+ Prop Audit
    const supervisor = await getStoryScriptSupervisorBoard(owner.id, story!.id);
    expect(supervisor.scenes).toHaveLength(1);
    expect(supervisor.scenes[0]?.location?.goldenRulesReady).toBe(true);
    expect(supervisor.scenes[0]?.shotsSummary.contactShotLeads).toBe(1);
    expect(supervisor.ruleOfTwoProps).toHaveLength(1);
    expect(supervisor.ruleOfTwoProps[0]?.title).toBe("Obsidian Key");

    // Pre-Production Consistency Smoke Test (480p · 44 cr)
    const smoke = await runPreProductionConsistencyTest(
      db,
      owner.id,
      project.id,
      { locationVersionId: locVer!.id, durationSeconds: 4 },
      randomUUID(),
    );
    expect("jobId" in smoke && smoke.jobId).toBeTruthy();

    // Multi-Take 2x Batch
    const multi = await queueShotMultiTakeOrChunk(
      db,
      owner.id,
      insertedShots[1]!.id,
      { mode: "multi_take", takeCount: 2, durationSeconds: 5 },
      randomUUID(),
    );
    expect(multi.queued).toHaveLength(2);
    await processGeneration(db, multi.queued[0]!.jobId);
    const [afterMulti] = await db
      .select({ production: shots.production })
      .from(shots)
      .where(eq(shots.id, insertedShots[1]!.id));
    expect((afterMulti?.production.takeIds ?? []).length).toBeGreaterThanOrEqual(1);

    // Auto-Chunk Long Shot (12s -> multiple beats, beat 1 completion chains beat 2 via 0-cr tail frame)
    const chunked = await queueShotMultiTakeOrChunk(
      db,
      owner.id,
      insertedShots[0]!.id,
      { mode: "auto_chunk" },
      randomUUID(),
    );
    expect(chunked.mode).toBe("auto_chunk");
    if (chunked.mode === "auto_chunk") {
      expect(chunked.segmentsSeconds.length).toBeGreaterThanOrEqual(2);
    }
    await processGeneration(db, chunked.queued[0]!.jobId);
    const [chunkJobRow] = await db
      .select({ status: generationJobs.status })
      .from(generationJobs)
      .where(eq(generationJobs.id, chunked.queued[0]!.jobId));
    expect(chunkJobRow?.status).toBe("COMPLETED");

    // Sketch-to-Shots LLM (mock deterministic structured translation)
    const sketchPng = await sharp({
      create: { width: 320, height: 180, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .png()
      .toBuffer();
    const sketchResult = await translateStoryboardSketchToShots(owner.id, story!.id, {
      sketchDataUrl: `data:image/png;base64,${sketchPng.toString("base64")}`,
      spatialAnchor: "Brass astrolabe",
      sceneNotes: "Two characters circle the table",
      desiredShotCount: 3,
    });
    expect(sketchResult.mode).toBe("mock");
    expect(sketchResult.suggestedShots).toHaveLength(3);
    expect(sketchResult.suggestedShots[0]?.blocking).toContain("Brass astrolabe");
  });

  it("designs & binds Persona Vibe Voice, runs 0-cr Color Match/Global LUT, and runs 0-cr Automated Rough-Cut", async () => {
    const db = setup.db;
    const { account: owner, project } = await fixture(db);
    await grantPlan(db, owner.id, "creator");

    const createdChar = await createCharacter(owner.id, project.id, {
      name: "Klara",
      identity: "Calm archive keeper with dry wit",
      appearance: "Dark emerald wool coat",
      imageId: null,
    });
    await db.transaction((tx) =>
      grantCredit(tx, owner.id, "SUBSCRIPTION", `voice-seed-${randomUUID()}`, 200),
    );

    const designed = await designVoiceFromCharacterPersona(
      owner.id,
      createdChar.id,
      {
        customVibe: "Warm measured alto, thoughtful storyteller cadence",
      },
      randomUUID(),
    );
    expect("jobId" in designed && designed.jobId).toBeTruthy();
    expect(designed.voiceDescription).toContain("Warm measured alto");

    // Arbitrary unverified provider voice IDs without a completed synthetic voice-design sample must be rejected.
    await expect(
      bindDesignedVoiceToCharacter(owner.id, createdChar.id, {
        providerVoiceId: "ELdesignedKlaraV1928",
        vibeNotes: designed.voiceDescription,
      }),
    ).rejects.toMatchObject({ status: 422, code: "UNSUPPORTED_VOICE" });

    // Process the queued voice-design job so Kisalora records synthetic provenance + generatedVoiceId.
    if (!("jobId" in designed) || !designed.jobId) {
      throw new Error("Expected queued voice-design jobId");
    }
    const designJobId = designed.jobId;
    await processGeneration(db, designJobId);
    const [designedJob] = await db
      .select({ result: generationJobs.result })
      .from(generationJobs)
      .where(eq(generationJobs.id, designJobId));
    const [designedSample] = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.generationJobId, designJobId));
    const generatedVoiceId = (designedJob?.result as { generatedVoiceId?: string } | null)?.generatedVoiceId;
    expect(generatedVoiceId).toBeTruthy();
    expect(designedSample?.id).toBeTruthy();

    const bound = await bindDesignedVoiceToCharacter(owner.id, createdChar.id, {
      providerVoiceId: generatedVoiceId!,
      sampleAssetId: designedSample!.id,
      vibeNotes: designed.voiceDescription,
    });
    expect(bound.profileId).toBeTruthy();

    const [charRow] = await db
      .select({ voiceProfileId: characters.voiceProfileId })
      .from(characters)
      .where(eq(characters.id, createdChar.id));
    expect(charRow?.voiceProfileId).toBe(bound.profileId);

    // Timeline Color Match (Global LUT + Reference) & Automated Rough-Cut
    const imgWarm = await createCommittedTestImage(db, owner.id, project.id, {
      r: 180,
      g: 135,
      b: 90,
      title: "Warm Ref",
    });
    const imgCool = await createCommittedTestImage(db, owner.id, project.id, {
      r: 80,
      g: 110,
      b: 165,
      title: "Cool Shot",
    });

    const [story] = await db
      .insert(stories)
      .values({ universeId: project.id, title: "Post-Prod Test", language: "en" })
      .returning({ id: stories.id });

    const comp = emptyComposition();
    const c1 = createClip("V1", 0, 4000, imgWarm);
    const c2 = createClip("V1", 5500, 3500, imgCool);
    comp.clips = [c1, c2];

    await db.insert(storyTimelines).values({
      storyId: story!.id,
      revision: 1,
      composition: comp,
      updatedBy: owner.id,
    });

    const matched = await applyTimelineColorMatch(owner.id, story!.id, {
      revision: 1,
      mode: "match_reference",
      referenceClipId: c1.id,
    });
    expect(matched.revision).toBe(2);
    expect(matched.matchedCount).toBe(1);

    const lutted = await applyTimelineColorMatch(owner.id, story!.id, {
      revision: 2,
      mode: "global_lut",
      filter: "cinematic",
      filterStrength: 0.7,
    });
    expect(lutted.revision).toBe(3);
    expect(lutted.matchedCount).toBe(2);

    const rough = await runAutomatedRoughCut(owner.id, story!.id, {
      revision: 3,
      trimContactShotLead: true,
      trimDeadSpace: false,
      tightenV1Gaps: true,
      duckBgmUnderDialogue: true,
      applyActionSpeedRamp: true,
    });
    expect(rough.revision).toBe(4);
    expect(rough.summary.gapsClosed).toBe(1);
  });
});
