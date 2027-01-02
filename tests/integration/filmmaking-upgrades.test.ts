import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characterReferenceSlots,
  creditGrants,
  creditLedger,
  dialogueLines,
  locationVersions,
  shots,
  storedImages,
} from "@/db/schema";
import { assetFiles } from "@/modules/asset/storage";
import { buildNleExportZip } from "@/modules/export/nle-export";
import { MOCK_SYNTHETIC_POLICY } from "@/modules/generation/content-policy";
import { quoteInput } from "@/modules/generation/contracts";
import { createCosineEllipticalFeatherMask } from "@/modules/generation/face-patch-core";
import { queueAssetOutpaint } from "@/modules/generation/outpaint";
import {
  cropAssetTelephoto,
  extractCharacterFaceOnlyCrop,
  queueFaceDetailerPatch,
  queueKeyframeVariants,
  sliceCharacterAccessoriesGrid,
} from "@/modules/generation/pixel-tools";
import { createQuote } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { auditShotAudioVideo } from "@/modules/story/audio-audit";
import { reconcileShotSpokenDialogue } from "@/modules/story/dialogue-reconcile";
import { runShotKeyframeQa } from "@/modules/story/keyframe-qa";
import {
  approveCharacter,
  approveLocation,
  createCharacter,
  createLocation,
} from "@/modules/story/references";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { runTimelineAutoReframe } from "@/modules/timeline/auto-reframe";
import { applyBeatGridToComposition } from "@/modules/timeline/beat-grid";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { inspectNeighborCut } from "@/modules/timeline/cut-inspect";
import { queueEpisodeDubbing } from "@/modules/timeline/dub-episode";
import { queueContinuousRoomToneBed } from "@/modules/timeline/room-tone";
import { generateSeamlessLoopAsset } from "@/modules/timeline/seamless-loop";
import { saveTimeline } from "@/modules/timeline/service";
import { fixture, grantPlan, startTestDatabase } from "./database";

const execFile = promisify(execFileCallback);

vi.mock("server-only", () => ({}));
const dbState = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!dbState.db) throw new Error("Test database not started.");
    return dbState.db;
  },
}));

describe("26-Issue Filmmaking Upgrades (PostgreSQL + Storage + Worker Integration)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    dbState.db = setup.db;
  });

  afterAll(async () => {
    dbState.db = null;
    await setup?.close();
  });

  async function seedRealImageAsset(
    ownerUserId: string,
    universeId: string,
    width: number,
    height: number,
    bg: { r: number; g: number; b: number },
    title = "test-image.png",
  ) {
    const raw = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        raw[i] = (bg.r + (x % 32)) % 256;
        raw[i + 1] = (bg.g + (y % 32)) % 256;
        raw[i + 2] = bg.b;
      }
    }
    const png = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const id = randomUUID();
    const files = await assetFiles(ownerUserId, universeId, "image", id, true);
    await writeFile(files.original, png);
    const sha256 = createHash("sha256").update(png).digest("hex");
    await setup.db.insert(storedImages).values({
      id,
      ownerUserId,
      universeId,
      assetType: "image",
      originalName: title,
      mime: "image/png",
      bytes: png.length,
      sha256,
      width,
      height,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    return { id, path: files.original, buffer: png };
  }

  async function seedMockVideoAsset(ownerUserId: string, universeId: string) {
    const id = randomUUID();
    const files = await assetFiles(ownerUserId, universeId, "video", id, true);
    await execFile("ffmpeg", [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=1.2:size=160x90:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1.2",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-f",
      "mp4",
      files.original,
    ]);
    const videoBytes = await readFile(files.original);
    await setup.db.insert(storedImages).values({
      id,
      ownerUserId,
      universeId,
      assetType: "video",
      renderSource: "mock",
      originalName: "mock-shot.mp4",
      mime: "video/mp4",
      bytes: videoBytes.length,
      sha256: createHash("sha256").update(videoBytes).digest("hex"),
      width: 160,
      height: 90,
      durationMs: 1200,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    return id;
  }

  it("persists faceOnly slot in PostgreSQL, runs 0-cr above-neck extraction & accessories slicing, and enforces Explorer vs Pro 4-up gating", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const masterSheet = await seedRealImageAsset(account.id, project.id, 960, 540, { r: 70, g: 100, b: 80 }, "master.png");
    const accSheet = await seedRealImageAsset(account.id, project.id, 640, 360, { r: 120, g: 90, b: 60 }, "acc.png");

    const char = await createCharacter(account.id, project.id, {
      name: "Bram",
      identity: "Scout",
      appearance: "Dark hair, olive cloak",
      imageId: masterSheet.id,
      slots: { masterSheet: masterSheet.id, accessoriesSheet: accSheet.id },
      profile: {
        accessoryItems: ["Leather satchel", "Brass compass", "Iron key", "Glow amulet"],
      },
    });
    await approveCharacter(account.id, char.versionId);

    // 1. 0-credit Face-Only extraction persists `slot = 'faceOnly'` directly in PostgreSQL
    const faceRes = await extractCharacterFaceOnlyCrop(db, account.id, char.versionId);
    expect(faceRes.assetId).toBeTruthy();
    const [faceSlot] = await db
      .select()
      .from(characterReferenceSlots)
      .where(eq(characterReferenceSlots.assetId, faceRes.assetId));
    expect(faceSlot?.slot).toBe("faceOnly");

    // 2. 0-credit Accessories Grid Slicer creates 4 individual slices
    const sliced = await sliceCharacterAccessoriesGrid(db, account.id, char.versionId, { cols: 2, rows: 2 });
    expect(sliced.slices).toHaveLength(4);
    expect(sliced.slices[0]!.label).toBe("Leather satchel");

    // 3. 0-credit Telephoto Punch-In Crop allowed for Explorer (0 credits)
    const cropped = await cropAssetTelephoto(db, account.id, masterSheet.id, {
      left: 100,
      top: 50,
      width: 320,
      height: 180,
      outputWidth: 640,
      outputHeight: 360,
    });
    expect(cropped.width).toBe(640);
    expect(cropped.height).toBe(360);

    // 4. 4-Up Keyframe Variants: Explorer blocked from `pro`, allowed on `budget`
    const story = await createStory(account.id, project.id, { title: "Ep 1", synopsis: "Test" });
    const scene = await createScene(account.id, story.id, { title: "Scene 1", summary: "Courtyard" });
    const shot = await createShot(account.id, scene.id, {
      title: "Shot 1",
      action: "Bram checks the courtyard",
      camera: "medium",
      characterVersionId: null,
      durationMs: 5000,
    });

    await expect(
      queueKeyframeVariants(db, account.id, shot.id, { mode: "pro", variantCount: 2 }, randomUUID()),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    const budgetRes = await queueKeyframeVariants(
      db,
      account.id,
      shot.id,
      { mode: "budget", prompt: "Bram in courtyard" },
      randomUUID(),
    );
    expect(budgetRes.mode).toBe("budget");
    expect(budgetRes.queued).toHaveLength(1);
  });

  it("hard-blocks Vertex Veo mixing >1 referenceImages with lastFrame (422 INVALID_VIDEO_INPUT_MODE)", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    const [topupGrant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId: account.id,
        source: "TOPUP",
        mode: "mock",
        sourceEvent: `manual:${account.id}:upgrades`,
        totalCredits: 500,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId: account.id,
      grantId: topupGrant!.id,
      eventKey: `grant:${topupGrant!.id}`,
      type: "GRANT",
      availableDelta: 500,
      reservedDelta: 0,
    });
    const ref1 = await seedRealImageAsset(account.id, project.id, 320, 180, { r: 60, g: 80, b: 70 });
    const ref2 = await seedRealImageAsset(account.id, project.id, 320, 180, { r: 90, g: 80, b: 70 });
    const endRef = await seedRealImageAsset(account.id, project.id, 320, 180, { r: 100, g: 120, b: 80 });

    await expect(
      createQuote(
        db,
        account.id,
        quoteInput.parse({
          universeId: project.id,
          kind: "video",
          modelCode: "video-veo-fast-8s",
          referenceVersionIds: [ref1.id, ref2.id],
          parameters: {
            prompt: "Walk across the stone courtyard",
            endReferenceId: endRef.id,
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 422, code: "INVALID_VIDEO_INPUT_MODE" });
  });

  it("executes Zero-Drift Face-Detailer through worker with diff === 0 outside ellipse, plus 10-Point QA, Audio Audit, Dialogue Reconcile & Cut Inspector", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    const [topupGrant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId: account.id,
        source: "TOPUP",
        mode: "mock",
        sourceEvent: `manual:${account.id}:upgrades`,
        totalCredits: 500,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId: account.id,
      grantId: topupGrant!.id,
      eventKey: `grant:${topupGrant!.id}`,
      type: "GRANT",
      availableDelta: 500,
      reservedDelta: 0,
    });

    const img1 = await seedRealImageAsset(account.id, project.id, 256, 256, { r: 50, g: 90, b: 60 }, "shot1.png");
    const img2 = await seedRealImageAsset(account.id, project.id, 256, 256, { r: 190, g: 80, b: 50 }, "shot2.png");
    const faceRef = await seedRealImageAsset(account.id, project.id, 256, 256, { r: 130, g: 100, b: 80 }, "face.png");
    const mockVidId = await seedMockVideoAsset(account.id, project.id);

    // 1. Queue & process Zero-Drift Face-Detailer Patch in worker
    const box = { x: 80, y: 80, size: 96, featherPx: 12 };
    const queued = await queueFaceDetailerPatch(
      db,
      account.id,
      img1.id,
      { box, faceReferenceAssetId: faceRef.id, prompt: "Restore natural eyes and expression" },
      randomUUID(),
    );
    await processGeneration(db, queued.jobId);

    const [outAsset] = await db
      .select()
      .from(storedImages)
      .where(eq(storedImages.generationJobId, queued.jobId));
    expect(outAsset?.readyAt).toBeTruthy();

    const outFiles = await assetFiles(account.id, project.id, "image", outAsset!.id, false);
    const [origRaw, outRaw] = await Promise.all([
      sharp(img1.path).removeAlpha().raw().toBuffer(),
      sharp(outFiles.original).removeAlpha().raw().toBuffer(),
    ]);
    const mask = createCosineEllipticalFeatherMask(box.size, box.featherPx);
    let maxOutsideDiff = 0;
    for (let y = 0; y < 256; y += 1) {
      for (let x = 0; x < 256; x += 1) {
        const inBox = x >= box.x && x < box.x + box.size && y >= box.y && y < box.y + box.size;
        const m = inBox ? mask[(y - box.y) * box.size + (x - box.x)]! : 0;
        if (m === 0) {
          const i = (y * 256 + x) * 3;
          const d =
            Math.abs(origRaw[i]! - outRaw[i]!)
            + Math.abs(origRaw[i + 1]! - outRaw[i + 1]!)
            + Math.abs(origRaw[i + 2]! - outRaw[i + 2]!);
          if (d > maxOutsideDiff) maxOutsideDiff = d;
        }
      }
    }
    expect(maxOutsideDiff).toBe(0);

    // 2. Spatial Stage + 10-Point Keyframe QA + Audio Audit + Spoken Dialogue Reconcile + Cut Inspector
    const loc = await createLocation(account.id, project.id, {
      name: "Courtyard",
      description: "Stone courtyard",
      imageId: null,
      details: {
        spatialStage: {
          widthMeters: 20,
          depthMeters: 20,
          defaultAxisSide: "left",
          paths: [],
          landmarks: [
            { id: "rear", name: "Rear Arch", kind: "doorway", x: 50, y: 92, width: 8, depth: 6, height: 4, blocksCamera: false },
          ],
        },
      },
    });
    await approveLocation(account.id, loc.versionId);

    const story = await createStory(account.id, project.id, { title: "Ep 2", synopsis: "QA test" });
    const scene = await createScene(account.id, story.id, {
      title: "Courtyard Scene",
      summary: "Test",
      locationVersionId: loc.versionId,
    });
    const shot1 = await createShot(account.id, scene.id, {
      title: "Shot A",
      action: "Bram walks toward Rear Arch",
      camera: "medium",
      characterVersionId: null,
      durationMs: 5000,
      production: {
        status: "approved",
        pictureId: img1.id,
        videoId: mockVidId,
        screenDirection: "left-to-right",
        spatialBlocking: {
          cameraX: 50,
          cameraY: 70,
          targetX: 50,
          targetY: 30,
          fovDeg: 60,
          actors: [{ name: "Bram", x: 50, y: 40, facingDeg: 90, posture: "standing", satchelSide: "right" }],
        },
      },
    });
    const shot2 = await createShot(account.id, scene.id, {
      title: "Shot B",
      action: "Reverse view",
      camera: "medium",
      characterVersionId: null,
      durationMs: 4000,
      production: {
        status: "approved",
        pictureId: img2.id,
        screenDirection: "right-to-left",
      },
    });
    await db.insert(dialogueLines).values({
      storyId: story.id,
      shotId: shot1.id,
      speaker: "Bram",
      text: "We must leave before dawn",
      spokenLanguage: "en",
      voiceProfileCode: "default",
      voiceProfileVersion: 1,
      startMs: 0,
      endMs: 2500,
    });

    // Run 10-Point Keyframe QA & confirm DB persistence on shots.production.keyframeQaSummary
    const qa = await runShotKeyframeQa(account.id, shot1.id, { useVision: false });
    expect(qa.totalChecks).toBe(10);
    expect(qa.verdict).toBe("fail"); // Rear Arch is off-screen behind camera!
    const [reloadedShot] = await db.select().from(shots).where(eq(shots.id, shot1.id));
    expect(reloadedShot?.production.keyframeQaSummary?.verdict).toBe("fail");
    expect(reloadedShot?.production.keyframeQaSummary?.failedCodes).toContain("spatial_landmark_accuracy");

    // Verify locationVersions persisted spatialStage
    const [reloadedLoc] = await db.select().from(locationVersions).where(eq(locationVersions.id, loc.versionId));
    expect(reloadedLoc?.details?.spatialStage?.landmarks).toHaveLength(1);

    // Run Semantic Audio-Visual Audit in 0-credit FFmpeg deep QC mode
    const audioAudit = await auditShotAudioVideo(account.id, shot1.id, { useMultimodal: false });
    expect(audioAudit.shotId).toBe(shot1.id);
    expect(audioAudit.mode).toBe("ffmpeg_deep");
    expect(audioAudit.deepQc.audioScan.hasAudioStream).toBe(true);

    // Run Spoken Dialogue Auto-Reconcile in mock mode
    const reconciled = await reconcileShotSpokenDialogue(account.id, shot1.id, { applyToScript: false });
    expect(reconciled.shotId).toBe(shot1.id);
    expect(reconciled.provider).toBe("mock");

    // Run Side-by-Side Neighbor Cut Inspector on 2-clip V1 timeline
    const c1 = { ...createClip("V1", 0, 5000, img1.id), shotId: shot1.id };
    const c2 = { ...createClip("V1", 5000, 4000, img2.id), shotId: shot2.id };
    await saveTimeline(account.id, story.id, {
      revision: 0,
      composition: { ...emptyComposition(), clips: [c1, c2] },
    });
    const inspected = await inspectNeighborCut(account.id, story.id, c2.id);
    expect(inspected.prev?.clipId).toBe(c1.id);
    expect(inspected.currentFirst.clipId).toBe(c2.id);
    expect(inspected.prev?.thumbnailDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(inspected.boundaryBefore?.axisLineCrossed).toBe(true); // left-to-right -> right-to-left!
    expect(inspected.boundaryBefore?.colorDriftWarning).toBe(true); // green vs orange!
  }, 45_000);

  it("exercises Seamless Loop, NLE Pro Export ZIP, Auto-Reframe, Outpaint, Room-Tone, Dubbing, Beat-Grid & Mock Multimodal Audits end-to-end", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    const [topupGrant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId: account.id,
        source: "TOPUP",
        mode: "mock",
        sourceEvent: `manual:${account.id}:upgrades`,
        totalCredits: 500,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId: account.id,
      grantId: topupGrant!.id,
      eventKey: `grant:${topupGrant!.id}`,
      type: "GRANT",
      availableDelta: 500,
      reservedDelta: 0,
    });

    const wideImg = await seedRealImageAsset(account.id, project.id, 320, 180, { r: 80, g: 110, b: 140 }, "wide.png");
    const vidId = await seedMockVideoAsset(account.id, project.id);

    // 1. 0-credit Seamless Crossfade Loop & Boomerang MP4 persisted to PostgreSQL + storage
    const crossfade = await generateSeamlessLoopAsset(db, account.id, vidId, {
      mode: "crossfade",
      crossfadeSeconds: 0.3,
      title: "Harbor Loop",
    });
    expect(crossfade.creditsUsed).toBe(0);
    expect(crossfade.bytes).toBeGreaterThan(1000);

    const boomerang = await generateSeamlessLoopAsset(db, account.id, vidId, {
      mode: "boomerang",
    });
    expect(boomerang.durationMs).toBeGreaterThanOrEqual(2000);

    // 2. Story, Scene (with Location sound details), Shot with video & dialogue
    const loc = await createLocation(account.id, project.id, {
      name: "Mist Pier",
      description: "Quiet wooden pier in dawn fog",
      imageId: null,
      details: { weather: "light fog", sound: "distant harbor waves", space: "exterior" },
    });
    await approveLocation(account.id, loc.versionId);

    const story = await createStory(account.id, project.id, { title: "Ep 3", synopsis: "Full suite" });
    const scene = await createScene(account.id, story.id, {
      title: "Pier Dawn",
      summary: "Opening",
      locationVersionId: loc.versionId,
    });
    const shot = await createShot(account.id, scene.id, {
      title: "Dawn Shot",
      action: "Elara stands on the wooden pier",
      camera: "wide",
      characterVersionId: null,
      durationMs: 4000,
      production: {
        status: "approved",
        pictureId: wideImg.id,
        videoId: vidId,
        keyframeQaSummary: {
          assetId: wideImg.id,
          checkedAt: new Date().toISOString(),
          mode: "deterministic",
          passedCount: 10,
          totalChecks: 10,
          verdict: "pass",
          score: 95,
          failedCodes: [],
          faceBox2d: [150, 300, 450, 500],
        },
      },
    });

    // 3. Beat-Grid + Auto-Reframe (16:9 -> 9:16) using faceBox2d focal point
    const v1Clip = { ...createClip("V1", 0, 2300, wideImg.id), shotId: shot.id };
    const c1Clip = {
      ...createClip("C1", 0, 2000, null),
      text: "Listen to the tide.",
    };
    const beatRes = applyBeatGridToComposition(
      { ...emptyComposition(), clips: [v1Clip, c1Clip] },
      { bpm: 120, beatsPerBar: 4, offsetMs: 0, snapV1Cuts: true },
      new Map([[wideImg.id, 4000]]),
    );
    expect(beatRes.markersAdded).toBeGreaterThan(0);

    await saveTimeline(account.id, story.id, {
      revision: 0,
      composition: beatRes.composition,
    });
    const reframed = await runTimelineAutoReframe(account.id, story.id, {
      revision: 1,
      targetAspect: "9:16",
    });
    expect(reframed.targetAspect).toBe("9:16");
    expect(reframed.reframedCount).toBe(1);

    // 4. NLE Pro Export ZIP (FCPXML + EDL + SRT + media + stems)
    const nlePack = await buildNleExportZip(account.id, story.id, {
      includeMedia: true,
      includeAudioStems: true,
    });
    expect(nlePack.fileName).toMatch(/-nle-pack\.zip$/);
    expect(nlePack.buffer.byteLength).toBeGreaterThan(500);

    // 5. Outpainting (16:9 -> 9:16) queued and processed through worker
    const outpaintJob = await queueAssetOutpaint(
      db,
      account.id,
      wideImg.id,
      { targetAspect: "9:16", prompt: "Extend misty harbor sky and wooden planks" },
      randomUUID(),
    );
    await processGeneration(db, outpaintJob.jobId);
    const [outpainted] = await db
      .select()
      .from(storedImages)
      .where(eq(storedImages.generationJobId, outpaintJob.jobId));
    expect(outpainted?.readyAt).toBeTruthy();

    // 6. Continuous Room-Tone Bed & Episode Dubbing queueing in mock mode
    const roomTone = await queueContinuousRoomToneBed(account.id, story.id, {
      sceneId: scene.id,
      durationSeconds: 10,
      customAmbienceNote: "subtle creaking wood",
      idempotencyKey: randomUUID(),
    });
    expect(roomTone.jobId).toBeTruthy();
    expect(roomTone.prompt).toContain("distant harbor waves");

    // Rejects non-synthetic source media for audio-dubbing (anti-deepfake content policy)
    await expect(
      queueEpisodeDubbing(account.id, story.id, {
        targetLanguage: "id",
        sourceAssetId: vidId,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 422, code: "CONTENT_POLICY_VIOLATION" });

    // Synthetic-provenance loop derived via 0-credit Seamless Loop passes policy and queues dubbing
    await db
      .update(storedImages)
      .set({ syntheticPolicyVersion: MOCK_SYNTHETIC_POLICY })
      .where(eq(storedImages.id, crossfade.assetId));

    const dubbed = await queueEpisodeDubbing(account.id, story.id, {
      targetLanguage: "id",
      sourceAssetId: crossfade.assetId,
      idempotencyKey: randomUUID(),
    });
    expect(dubbed.jobId).toBeTruthy();
    expect(dubbed.targetLanguage).toBe("id");

    // 7. Mock Multimodal Audio Audit & Vision Keyframe QA branches
    const audioMock = await auditShotAudioVideo(account.id, shot.id, { useMultimodal: true });
    expect(audioMock.mode).toBe("mock");

    const qaVisionMock = await runShotKeyframeQa(account.id, shot.id, { useVision: true });
    expect(qaVisionMock.mode).toBe("vision");
  }, 60_000);

  it("IT2-01, IT2-10, IT2-14: hardens dialogue reconcile live gate/clamping, cleans orphan outpaint/face-patch assets, and keeps archived keyframe QA read-only", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    await grantPlan(db, account.id, "creator");
    const [topupGrant] = await db
      .insert(creditGrants)
      .values({
        ownerUserId: account.id,
        source: "TOPUP",
        mode: "mock",
        sourceEvent: `it2-filmmaking:${account.id}`,
        totalCredits: 500,
      })
      .returning();
    await db.insert(creditLedger).values({
      ownerUserId: account.id,
      grantId: topupGrant!.id,
      eventKey: `grant:${topupGrant!.id}`,
      type: "GRANT",
      availableDelta: 500,
      reservedDelta: 0,
    });
    const story = await createStory(account.id, project.id, { title: "IT2 Story", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "IT2 Scene" });
    const shot = await createShot(account.id, scene.id, {
      title: "Short Shot",
      action: "Speaks quickly",
      camera: "medium",
      durationMs: 2000,
      characterVersionId: null,
    });

    const imgBuf = await sharp({
      create: { width: 640, height: 360, channels: 3, background: { r: 24, g: 72, b: 48 } },
    }).png().toBuffer();
    const imgId = randomUUID();
    await db.insert(storedImages).values({
      id: imgId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "it2-frame.png",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: createHash("sha256").update(imgBuf).digest("hex"),
      width: 640,
      height: 360,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    const imgPaths = await assetFiles(account.id, project.id, "image", imgId, true);
    await writeFile(imgPaths.original, imgBuf);

    // Unapproved image must be rejected by queueAssetOutpaint (IT2-10)
    const unapprovedId = randomUUID();
    await db.insert(storedImages).values({
      id: unapprovedId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "unapproved.png",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: createHash("sha256").update(imgBuf).digest("hex"),
      width: 640,
      height: 360,
      readyAt: new Date(),
      approvedAt: null,
    });
    await expect(
      queueAssetOutpaint(db, account.id, unapprovedId, { targetAspect: "9:16" }, randomUUID()),
    ).rejects.toMatchObject({ status: 404 });

    // Outpaint idempotency dedup: retry MUST NOT create duplicate padded/mask assets (IT2-10)
    const outpaintKey = randomUUID();
    const out1 = await queueAssetOutpaint(db, account.id, imgId, { targetAspect: "9:16" }, outpaintKey);
    const derivedAfterFirst = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.parentAssetId, imgId));
    expect(derivedAfterFirst).toHaveLength(2);
    const out2 = await queueAssetOutpaint(db, account.id, imgId, { targetAspect: "9:16" }, outpaintKey);
    expect(out2.jobId).toBe(out1.jobId);
    expect(out2.paddedAssetId).toBeNull();
    expect(out2.maskAssetId).toBeNull();
    const derivedAfterRetry = await db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.parentAssetId, imgId));
    expect(derivedAfterRetry).toHaveLength(2);

    // Outpaint & Face Patch cleanup when quote/submit fails (insufficient credits) (IT2-10)
    const { account: poorAccount, project: poorProject } = await fixture(db);
    await grantPlan(db, poorAccount.id, "creator");
    await db.insert(creditGrants).values({
      ownerUserId: poorAccount.id,
      source: "WELCOME",
      mode: "mock",
      sourceEvent: `kisalora:mock:welcome:${poorAccount.id}`,
      totalCredits: 1,
      revokedAt: new Date(),
    });
    const poorImgId = randomUUID();
    await db.insert(storedImages).values({
      id: poorImgId,
      ownerUserId: poorAccount.id,
      universeId: poorProject.id,
      assetType: "image",
      originalName: "poor.png",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: createHash("sha256").update(imgBuf).digest("hex"),
      width: 640,
      height: 360,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    const poorPaths = await assetFiles(poorAccount.id, poorProject.id, "image", poorImgId, true);
    await writeFile(poorPaths.original, imgBuf);
    await expect(
      queueAssetOutpaint(db, poorAccount.id, poorImgId, { targetAspect: "9:16" }, randomUUID()),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_CREDITS" });
    expect(await db.select().from(storedImages).where(eq(storedImages.parentAssetId, poorImgId))).toHaveLength(0);

    await expect(
      queueFaceDetailerPatch(
        db,
        poorAccount.id,
        poorImgId,
        { faceReferenceAssetId: poorImgId, box: { x: 0.2, y: 0.2, size: 0.3, featherPx: 24 } },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_CREDITS" });
    expect(await db.select().from(storedImages).where(eq(storedImages.parentAssetId, poorImgId))).toHaveLength(0);

    // Dialogue reconcile: live mode blocks Explorer before calling ElevenLabs, and clamping prevents DB check crash (IT2-01)
    const { account: expAccount, project: expProject } = await fixture(db);
    const expStory = await createStory(expAccount.id, expProject.id, { title: "Exp Story", synopsis: "" });
    const expScene = await createScene(expAccount.id, expStory.id, { title: "Exp Scene" });
    const expShot = await createShot(expAccount.id, expScene.id, {
      title: "Exp Shot",
      action: "Speaks",
      camera: "medium",
      durationMs: 2000,
      characterVersionId: null,
    });
    const expVidId = randomUUID();
    await db.insert(storedImages).values({
      id: expVidId,
      ownerUserId: expAccount.id,
      universeId: expProject.id,
      assetType: "video",
      originalName: "exp-vid.mp4",
      mime: "video/mp4",
      bytes: 1024,
      sha256: "0".repeat(64),
      width: 640,
      height: 360,
      durationMs: 5000,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await db.update(shots).set({ production: { videoId: expVidId, status: "approved" } }).where(eq(shots.id, expShot.id));
    await db.insert(dialogueLines).values({
      storyId: expStory.id,
      shotId: expShot.id,
      speaker: "Narrator",
      text: "Blocked live reconcile on Explorer",
      spokenLanguage: "en",
      startMs: 0,
      endMs: 1500,
      voiceProfileCode: "default",
      voiceProfileVersion: 1,
      revision: 1,
    });

    const vidId = randomUUID();
    await db.insert(storedImages).values({
      id: vidId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "video",
      originalName: "long-vid.mp4",
      mime: "video/mp4",
      bytes: 1024,
      sha256: "f".repeat(64),
      width: 640,
      height: 360,
      durationMs: 9000,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await db.update(shots).set({ production: { pictureId: imgId, videoId: vidId, status: "approved" } }).where(eq(shots.id, shot.id));
    await db.insert(dialogueLines).values([
      {
        storyId: story.id,
        shotId: shot.id,
        speaker: "Narrator",
        text: "One two three four five six seven eight",
        spokenLanguage: "en",
        startMs: 0,
        endMs: 1400,
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
        revision: 1,
      },
      {
        storyId: story.id,
        shotId: shot.id,
        speaker: "Hero",
        text: "Final words",
        spokenLanguage: "en",
        startMs: 1500,
        endMs: 1990,
        voiceProfileCode: "default",
        voiceProfileVersion: 1,
        revision: 1,
      },
    ]);
    const prevAiMode = process.env.AI_PROVIDER_MODE;
    process.env.AI_PROVIDER_MODE = "live";
    try {
      await expect(
        reconcileShotSpokenDialogue(expAccount.id, expShot.id, { providerProcessingAccepted: true }),
      ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });
    } finally {
      if (prevAiMode === undefined) delete process.env.AI_PROVIDER_MODE;
      else process.env.AI_PROVIDER_MODE = prevAiMode;
    }
    const clampedReport = await reconcileShotSpokenDialogue(account.id, shot.id, { applyToScript: true });
    expect(clampedReport.shotId).toBe(shot.id);
    const afterLines = await db.select().from(dialogueLines).where(eq(dialogueLines.shotId, shot.id));
    expect(afterLines).toHaveLength(2);
    for (const ln of afterLines) {
      expect(ln.startMs).toBeGreaterThanOrEqual(0);
      expect(ln.endMs).toBeGreaterThan(ln.startMs);
      expect(ln.endMs).toBeLessThanOrEqual(2000);
    }

    // Archived universe: runShotKeyframeQa must NOT mutate shots.production (IT2-14)
    const { universes } = await import("@/db/schema");
    await db.update(universes).set({ archivedAt: new Date() }).where(eq(universes.id, project.id));
    const [beforeShot] = await db.select({ production: shots.production }).from(shots).where(eq(shots.id, shot.id));
    const archivedQa = await runShotKeyframeQa(account.id, shot.id, { useVision: false });
    expect(archivedQa.shotId).toBe(shot.id);
    const [afterShot] = await db.select({ production: shots.production }).from(shots).where(eq(shots.id, shot.id));
    expect(afterShot?.production?.keyframeQaSummary).toEqual(beforeShot?.production?.keyframeQaSummary);
  }, 60_000);
});
