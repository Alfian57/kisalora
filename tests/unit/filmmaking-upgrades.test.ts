import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { compilePromptWithHarness, expandAbstractPropAction } from "@/modules/ai/prompt-harness";
import type { UniverseRagContext } from "@/modules/ai/rag";
import { castReferencesForShot } from "@/modules/ai/reference-caster";
import { portableAssetReferences } from "@/modules/export/portable-coverage";
import {
  compositeFacePatchZeroDrift,
  compositeMaskInpaintZeroDrift,
  createCosineEllipticalFeatherMask,
  cropTelephotoBuffer,
  extractAboveNeckFaceBuffer,
  extractSquarePatchBuffer,
  findOptimalBorderRingOffset,
} from "@/modules/generation/face-patch-core";
import { videoEffectFilters } from "@/modules/render/filters";
import {
  reconcileScriptedAgainstSpoken,
  wordSimilarity,
} from "@/modules/story/dialogue-reconcile-core";
import { evaluateKeyframeQaDeterministic } from "@/modules/story/keyframe-qa-core";
import {
  analyzeSpatialShot,
  checkAxisLineCrossed,
  type ShotSpatialBlocking,
  type SpatialStageLayout,
} from "@/modules/story/spatial-math";
import {
  checkUpscaleFlickerRisk,
  detectHiddenPropExtraction,
  detectLocationDetailConflict,
  detectOneChangeRuleViolation,
  detectPostureScaleDrift,
  estimateActionDensity,
} from "@/modules/story/video-guardrails";
import {
  analyzeVideoQualityDeep,
  computeTemporalFlicker,
  detectCatchUpSpikes,
  detectVisualTailFreezeMs,
  parseFreezedetectStderr,
  parseScdetStderr,
} from "@/modules/story/video-quality";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { applyRoughCutTransforms } from "@/modules/timeline/rough-cut";

const execFile = promisify(execFileCallback);

function makeBaseContext(overrides: Partial<UniverseRagContext> = {}): UniverseRagContext {
  return {
    universeName: "Verdant Chronicle",
    universeGenre: "Cinematic Fantasy",
    projectLanguage: "en",
    characters: [
      {
        id: "char-1",
        versionId: "cv-1",
        name: "Bram",
        identity: "Weathered expedition scout",
        appearance: "Tall lean frame, scarred jaw, dark braided hair, olive wool coat",
        profile: {
          outfit: "Olive wool expedition coat with leather strap",
          accessories: "Brass compass, weathered satchel",
          _activeVariantMasterSheetId: "img-master-early",
          _excludedAccessories: ["glowing artifact", "golden amulet"],
          _variantNegativeLock: "no glowing artifact, no golden amulet",
          accessorySlices: [
            { label: "weathered satchel", assetId: "img-slice-satchel", row: 0, col: 0 },
            { label: "glowing artifact", assetId: "img-slice-artifact", row: 0, col: 1 },
          ],
        },
        persona: {},
        imageId: "img-char-base",
        slots: [
          { slot: "faceOnly", assetId: "img-face-only", notes: "" },
          { slot: "masterSheet", assetId: "img-master", notes: "" },
          { slot: "accessoriesSheet", assetId: "img-acc-sheet", notes: "" },
        ],
        relationships: [],
      },
    ],
    locations: [
      {
        id: "loc-1",
        versionId: "lv-1",
        name: "Stone Courtyard",
        description: "Open cobblestone plaza bordered by iron fence and tall cypress trees",
        imageId: "img-loc",
        details: {
          space: "exterior",
          landmarks: "Central stone fountain and north iron gate",
          lighting: "Overcast silver morning sky",
          spatialAnchor: "Central stone fountain",
          motivatedLightSource: "Soft diffused overcast northern skylight",
        },
        placeProfile: {},
        connections: [],
      },
    ],
    props: [],
    worldLore: [],
    previousBeats: [],
    recommendedReferenceAssetIds: ["img-face-only", "img-master-early"],
    recommendedReferences: [],
    sources: [],
    ...overrides,
  };
}

describe("Pillar 1-2: Prompt Compiler v6 & Video Guardrails v2", () => {
  it("strips physical character appearance blocks in start_frame I2V mode (anti-duplication)", () => {
    const ctx = makeBaseContext();
    const res = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      modelCode: "video-veo-fast-8s",
      userPrompt: "Bram opens the journal resting on the fountain rim.",
      context: ctx,
      hasSceneFrame: true,
      videoInputMode: "start_frame",
      audioMode: "diegetic_only",
      nativeAudio: true,
      characterPosture: "kneeling",
      scaleAnchorNote: "kneeling eye-level with the fountain rim",
      imageEngineColorProfile: "Warm filmic Kodak 2383 soft grain",
      multiAnglePlan: [
        { index: 0, startSec: 0, endSec: 3, cameraAngle: "medium_shot", action: "Bram kneels by the fountain" },
        { index: 1, startSec: 3, endSec: 6, cameraAngle: "close_up", action: "Hands unfold the parchment map" },
      ],
      referenceRoles: [
        { assetId: "img-start", role: "start_frame", label: "Shot start keyframe" },
      ],
    });

    expect(res.harnessVersion).toBe("kisalora-harness-v6");
    // Anti-duplication: character appearance text must NOT be repeated when animating a start_frame
    expect(res.compiledPrompt).not.toContain("scarred jaw");
    expect(res.compiledPrompt).not.toContain("dark braided hair");
    expect(res.compiledPrompt).toContain("already depicted in start frame");
    // Clean Diegetic Audio default: strict anti-music directive & negative tokens
    expect(res.compiledPrompt.toLowerCase()).toContain("silent of any background music");
    expect(res.negativePrompt.toLowerCase()).toContain("background music");
    // Posture & scale lock
    expect(res.compiledPrompt).toContain("kneeling");
    expect(res.compiledPrompt).toContain("fountain rim");
    // Multi-angle plan compiled with timestamps
    expect(res.compiledPrompt).toContain("[0s-3s]");
    expect(res.compiledPrompt).toContain("[3s-6s]");
    // Hand choreography auto-expansion for abstract prop verb
    expect(res.compiledPrompt.toLowerCase()).toContain("fingertips");
    // Anti-spoiler negative lock propagated
    expect(res.negativePrompt.toLowerCase()).toContain("glowing artifact");
    // Reference roles map compiled
    expect(res.compiledPrompt).toContain("Image 1 = start_frame");
  });

  it("allows music ONLY when audioMode is full_score and expands abstract prop verbs deterministically", () => {
    const expanded = expandAbstractPropAction("She opens the leather journal carefully");
    expect(expanded).not.toBeNull();
    expect(expanded!.toLowerCase()).toContain("fingertips");

    const fullScore = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      modelCode: "video-veo-fast-8s",
      userPrompt: "Sweeping aerial sunrise over the valley",
      context: makeBaseContext(),
      nativeAudio: true,
      audioMode: "full_score",
    });
    expect(fullScore.compiledPrompt.toLowerCase()).not.toContain("no background music");
    expect(fullScore.negativePrompt.toLowerCase()).not.toContain("background music");
  });

  it("detects hidden-prop extraction, action density overload, one-change rule, location conflict, posture drift, and upscale flicker risk", () => {
    expect(detectHiddenPropExtraction("He pulls out the crystal vial from his coat pocket").risky).toBe(true);
    expect(detectHiddenPropExtraction("He grips the crystal vial already held in his right hand").risky).toBe(false);

    const overload = estimateActionDensity(
      "She walks past the statue, turns left around the pillar, then crosses the bridge, and then climbs the stairs",
      6,
      { hasStartEndFrames: false },
    );
    expect(overload.multiTurnPathRisk).toBe(true);
    expect(overload.recommendedMinSeconds).toBeGreaterThanOrEqual(10);

    const staticCatchup = estimateActionDensity(
      "Bram stands still staring at the archway, then suddenly turns and walks toward the fountain",
      6,
      { hasStartEndFrames: true },
    );
    expect(staticCatchup.staticHoldCatchupRisk).toBe(true);

    expect(
      detectOneChangeRuleViolation(
        "Crane dolly-in as she walks across the hall, opens the heavy chest, while storm breaks and lights flicker",
      ).violated,
    ).toBe(true);
    expect(detectOneChangeRuleViolation("Slow gentle smile while standing near the window").violated).toBe(false);

    const locConflict = detectLocationDetailConflict(
      "Standing at midnight under a starry night sky on a wooden bridge",
      { description: "Ancient stone bridge in mountain pass", details: { time: "bright morning", space: "exterior" } },
    );
    expect(locConflict.conflict).toBe(true);

    expect(
      detectPostureScaleDrift(
        { action: "Bram stands by the gate", visualPrompt: "", production: { characterPosture: "standing" } },
        { action: "Bram looks up at the sky", visualPrompt: "", production: { characterPosture: "kneeling" } },
      ).drifted,
    ).toBe(true);
    expect(
      detectPostureScaleDrift(
        { action: "Bram stands by the gate", visualPrompt: "", production: { characterPosture: "standing" } },
        { action: "Bram nods calmly", visualPrompt: "", production: { characterPosture: "standing" } },
      ).drifted,
    ).toBe(false);

    expect(checkUpscaleFlickerRisk("video-veo-fast-8s", "1080p")).toBe(true);
    expect(checkUpscaleFlickerRisk("video-veo-fast-8s", "720p")).toBe(false);
  });
});

describe("Pillar 3: Persistent 2D/3D Spatial Stage Math", () => {
  const stage: SpatialStageLayout = {
    widthMeters: 30,
    depthMeters: 30,
    defaultAxisSide: "left",
    axisLine: { x1: 50, y1: 10, x2: 50, y2: 90 },
    paths: [],
    landmarks: [
      { id: "gate", name: "North Iron Gate", kind: "doorway", x: 50, y: 12, width: 10, depth: 6, height: 4, blocksCamera: false },
      { id: "statue", name: "South Marble Statue", kind: "prop", x: 50, y: 92, width: 8, depth: 8, height: 4, blocksCamera: false },
      { id: "pillar", name: "Thick Oak Pillar", kind: "structure", x: 50, y: 52, width: 10, depth: 10, height: 5, blocksCamera: true },
    ],
  };

  it("classifies visible vs off-screen landmarks, foreground occlusion, anatomical satchel flip, destination direction, and 180° axis crossing", () => {
    // Camera at (50, 75) looking NORTH (toward y=30, negative Y on 2D map)
    // Actor at (50, 35) facing SOUTH (facingDeg = 90 -> +Y toward camera!)
    const blocking: ShotSpatialBlocking = {
      cameraX: 50,
      cameraY: 75,
      targetX: 50,
      targetY: 30,
      fovDeg: 60,
      actors: [
        {
          name: "Bram",
          x: 50,
          y: 35,
          facingDeg: 90, // Facing +Y (TOWARD camera at y=75)
          posture: "standing",
          satchelSide: "right", // Anatomical RIGHT shoulder -> FRAME-LEFT when facing camera!
          destinationLandmarkId: "gate",
        },
      ],
    };

    const analysis = analyzeSpatialShot(
      stage,
      blocking,
      "Bram stands facing camera with South Marble Statue visible behind him, leather satchel on frame-right",
    );

    expect(analysis.visibleLandmarks.some((l) => l.name === "North Iron Gate")).toBe(true);
    expect(analysis.offScreenLandmarks.some((l) => l.name === "South Marble Statue")).toBe(true);
    expect(analysis.promptMentionsOffScreen).toContain("South Marble Statue");
    // Thick Oak Pillar at (50, 52) sits right between camera (50, 75) and Bram (50, 35)
    expect(analysis.occlusionRisks.length).toBe(1);
    expect(analysis.occlusionRisks[0]!.occluderName).toBe("Thick Oak Pillar");
    // Facing camera -> anatomical right shoulder appears on frame-left; prompt contradicted with frame-right!
    expect(analysis.anatomicalHints[0]!.screenSide).toBe("frame-left");
    expect(analysis.anatomyMismatches.length).toBe(1);
    expect(analysis.promptDirectives).toContain("OFF-SCREEN");

    // 180° axis line crossing across x=50
    const leftSideShot: ShotSpatialBlocking = { cameraX: 30, cameraY: 50, targetX: 50, targetY: 50, fovDeg: 50, actors: [] };
    const rightSideShot: ShotSpatialBlocking = { cameraX: 70, cameraY: 50, targetX: 50, targetY: 50, fovDeg: 50, actors: [] };
    expect(checkAxisLineCrossed(stage, leftSideShot, rightSideShot).crossed).toBe(true);
    expect(checkAxisLineCrossed(stage, leftSideShot, leftSideShot).crossed).toBe(false);
  });

  it("maps anatomical right to frame-right when actor faces AWAY from camera", () => {
    const blocking: ShotSpatialBlocking = {
      cameraX: 50,
      cameraY: 75,
      targetX: 50,
      targetY: 30,
      fovDeg: 60,
      actors: [
        {
          name: "Bram",
          x: 50,
          y: 35,
          facingDeg: 270, // Facing -Y (AWAY from camera toward North Iron Gate)
          posture: "walking",
          satchelSide: "right",
        },
      ],
    };
    const analysis = analyzeSpatialShot(stage, blocking, "Bram walks away toward the north iron gate");
    expect(analysis.anatomicalHints[0]!.screenSide).toBe("frame-right");
    expect(analysis.anatomyMismatches).toHaveLength(0);
  });
});

describe("Pillar 4: Anti-Spoiler Reference Caster & Zero-Drift Pixel Tools", () => {
  it("prioritizes faceOnly + spoiler-free variant masterSheet, blocks raw accessoriesSheet when exclusions active, and picks clean accessory slices", () => {
    const ctx = makeBaseContext();
    const cast = castReferencesForShot({
      directionText: "Close-up of Bram gripping his weathered satchel",
      maxReferences: 4,
      characters: ctx.characters,
      locations: ctx.locations,
      props: [],
    });

    expect(cast.assetIds).toContain("img-face-only");
    expect(cast.assetIds).toContain("img-master-early");
    expect(cast.assetIds).toContain("img-slice-satchel");
    // Must NEVER inject raw full accessoriesSheet or the spoiler slice when excludedAccessories is active!
    expect(cast.assetIds).not.toContain("img-acc-sheet");
    expect(cast.assetIds).not.toContain("img-slice-artifact");
  });

  it("extracts above-neck face crop & telephoto crop accurately with Sharp", async () => {
    // 16:9 3-panel master sheet (960x540)
    const sheetBuf = await sharp({
      create: { width: 960, height: 540, channels: 3, background: { r: 80, g: 110, b: 90 } },
    }).png().toBuffer();

    const faceCrop = await extractAboveNeckFaceBuffer(sheetBuf);
    expect(faceCrop.width).toBe(1024);
    expect(faceCrop.height).toBe(1024);
    expect(faceCrop.mime).toBe("image/webp");
    expect(faceCrop.bytes).toBeGreaterThan(0);

    const teleCrop = await cropTelephotoBuffer(
      sheetBuf,
      { left: 200, top: 100, width: 320, height: 180 },
      { outputWidth: 1280, outputHeight: 720 },
    );
    expect(teleCrop.width).toBe(1280);
    expect(teleCrop.height).toBe(720);
  });

  it("recovers known sub-patch shift via border-ring MAD and guarantees ZERO outside-pixel drift (diff === 0) on face patch & mask inpaint", async () => {
    const W = 256;
    const H = 256;
    const origRaw = Buffer.alloc(W * H * 3);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 3;
        origRaw[i] = (x * 3 + y) % 256;
        origRaw[i + 1] = (y * 2 + ((x >> 3) * 29)) % 256;
        origRaw[i + 2] = ((x ^ y) * 2) % 256;
      }
    }
    const origPng = await sharp(origRaw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();

    // 1. Border-ring MAD offset recovery on 96x96 patch shifted by (dx=+3, dy=-2)
    const size = 96;
    const origPatch = Buffer.alloc(size * size * 3);
    const shiftedPatch = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = (y * size + x) * 3;
        origPatch[i] = (x * 7 + y * 5) % 255;
        origPatch[i + 1] = (x * 3 + y * 11) % 255;
        origPatch[i + 2] = ((x + y) * 9) % 255;
      }
    }
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const sx = Math.max(0, Math.min(size - 1, x - 3));
        const sy = Math.max(0, Math.min(size - 1, y + 2));
        const di = (y * size + x) * 3;
        const si = (sy * size + sx) * 3;
        shiftedPatch[di] = origPatch[si]!;
        shiftedPatch[di + 1] = origPatch[si + 1]!;
        shiftedPatch[di + 2] = origPatch[si + 2]!;
      }
    }
    const offset = findOptimalBorderRingOffset(origPatch, shiftedPatch, size, 6);
    expect(offset).toEqual({ dx: 3, dy: -2 });

    // 2. Zero-Drift Face Patch Composite: outside feathered ellipse MUST have exact diff === 0
    const box = { x: 80, y: 80, size: 96, featherPx: 14 };
    const extracted = await extractSquarePatchBuffer(origPng, box, 256);
    expect(extracted.width).toBe(256);

    const redPatchPng = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 245, g: 20, b: 20 } },
    }).png().toBuffer();

    const composited = await compositeFacePatchZeroDrift(origPng, redPatchPng, box, { maxShift: 0 });
    expect(composited.width).toBe(W);
    expect(composited.height).toBe(H);

    const [origCheck, compCheck] = await Promise.all([
      sharp(origPng).removeAlpha().raw().toBuffer(),
      sharp(composited.buffer).removeAlpha().raw().toBuffer(),
    ]);

    const mask = createCosineEllipticalFeatherMask(box.size, box.featherPx);
    let maxOutsideDiff = 0;
    let centerChanged = false;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const inBox = x >= box.x && x < box.x + box.size && y >= box.y && y < box.y + box.size;
        const maskVal = inBox ? mask[(y - box.y) * box.size + (x - box.x)]! : 0;
        const idx = (y * W + x) * 3;
        const d =
          Math.abs(origCheck[idx]! - compCheck[idx]!)
          + Math.abs(origCheck[idx + 1]! - compCheck[idx + 1]!)
          + Math.abs(origCheck[idx + 2]! - compCheck[idx + 2]!);
        if (maskVal === 0) {
          if (d > maxOutsideDiff) maxOutsideDiff = d;
        } else if (maskVal === 255 && d > 20) {
          centerChanged = true;
        }
      }
    }
    expect(maxOutsideDiff).toBe(0);
    expect(centerChanged).toBe(true);

    // 3. Zero-Drift Mask Inpaint Composite: far unmasked pixels MUST have exact diff === 0
    const maskRaw = Buffer.alloc(W * H, 0);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        maskRaw[y * W + x] = 255;
      }
    }
    const maskPng = await sharp(maskRaw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
    const blueEditedPng = await sharp({
      create: { width: W, height: H, channels: 3, background: { r: 10, g: 30, b: 240 } },
    }).png().toBuffer();

    const inpainted = await compositeMaskInpaintZeroDrift(origPng, blueEditedPng, maskPng);
    const inpCheck = await sharp(inpainted.buffer).removeAlpha().raw().toBuffer();
    let maxFarOutsideDiff = 0;
    for (let y = 100; y < H; y += 1) {
      for (let x = 100; x < W; x += 1) {
        const idx = (y * W + x) * 3;
        const d =
          Math.abs(origCheck[idx]! - inpCheck[idx]!)
          + Math.abs(origCheck[idx + 1]! - inpCheck[idx + 1]!)
          + Math.abs(origCheck[idx + 2]! - inpCheck[idx + 2]!);
        if (d > maxFarOutsideDiff) maxFarOutsideDiff = d;
      }
    }
    expect(maxFarOutsideDiff).toBe(0);
  });
});

describe("Pillar 5-8: 10-Point Keyframe QA, Deep FFmpeg QC, Dialogue Reconcile & Sequencer Upgrades", () => {
  it("flags spoiler prop leaks, off-screen landmarks, posture drift, and hidden-prop extraction in 10-Point Keyframe QA", () => {
    const stage: SpatialStageLayout = {
      widthMeters: 20,
      depthMeters: 20,
      defaultAxisSide: "left",
      paths: [],
      landmarks: [
        { id: "l1", name: "Rear Archway", kind: "doorway", x: 50, y: 92, width: 8, depth: 6, height: 4, blocksCamera: false },
      ],
    };
    const blocking: ShotSpatialBlocking = {
      cameraX: 50,
      cameraY: 70,
      targetX: 50,
      targetY: 30,
      fovDeg: 60,
      actors: [{ name: "Bram", x: 50, y: 40, facingDeg: 90, posture: "kneeling", satchelSide: "left" }],
    };
    const spatial = analyzeSpatialShot(stage, blocking, "Bram kneels showing Rear Archway behind him");

    const report = evaluateKeyframeQaDeterministic({
      shotId: "shot-1",
      assetId: "11111111-1111-4111-8111-111111111111",
      width: 1280,
      height: 720,
      paletteScore: 84,
      lightingScore: 82,
      sharpnessMetric: 28,
      hasFaceOnlyRef: true,
      hasApprovedRefs: true,
      excludedAccessories: ["golden amulet"],
      promptText: "Bram wears the golden amulet and pulls a hidden map from his pocket while Rear Archway looms behind",
      hiddenPropExtractionRisk: true,
      locationConflict: { conflict: false },
      postureDrift: { drifted: true, before: "standing", after: "kneeling" },
      spatialAnalysis: spatial,
      isPostEditAsset: true,
    });

    expect(report.totalChecks).toBe(10);
    expect(report.verdict).toBe("fail");
    expect(report.summary.failedCodes).toContain("anti_spoiler_prop_lock");
    expect(report.summary.failedCodes).toContain("spatial_landmark_accuracy");
    expect(report.postEditNotice).toBeTruthy();
  });

  it("parses FFmpeg freezedetect/scdet logs, detects catch-up spikes & background flicker, and runs real Deep QC on a tail-frozen MP4", async ({ skip }) => {
    const freezeLog = [
      "[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 1.500",
      "[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 2.000",
      "[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 3.500",
    ].join("\n");
    const intervals = parseFreezedetectStderr(freezeLog, 3.6);
    expect(intervals).toHaveLength(1);
    expect(intervals[0]!.position).toBe("tail");
    expect(intervals[0]!.durationSec).toBe(2);

    const scdetLog = "[scdet @ 0x1] lavfi.scd.score: 42.1, lavfi.scd.time: 2.040\n";
    expect(parseScdetStderr(scdetLog)).toEqual([2040]);

    const spikes = detectCatchUpSpikes([0.004, 0.003, 0.005, 0.004, 0.003, 0.004, 0.005, 0.003, 0.18, 0.02], 4);
    expect(spikes.length).toBe(1);
    expect(spikes[0]!.ratio).toBeGreaterThanOrEqual(3);

    const frameSize = 32 * 32 * 3;
    const f1 = Buffer.alloc(frameSize, 128);
    const f2 = Buffer.alloc(frameSize, 128);
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        if (x < 4 || x >= 28 || y < 4 || y >= 28) {
          const i = (y * 32 + x) * 3;
          f1[i] = f1[i + 1] = f1[i + 2] = 30;
          f2[i] = f2[i + 1] = f2[i + 2] = 220;
        }
      }
    }
    const flicker = computeTemporalFlicker([f1, f2, f1, f2, f1, f2]);
    expect(flicker.backgroundFlicker).toBe(true);
    expect(flicker.flickerScore).toBeGreaterThan(20);

    try {
      await execFile("ffmpeg", ["-version"]);
    } catch {
      skip();
      return;
    }
    const dir = await mkdtemp(join(tmpdir(), "kisalora-deep-qc-"));
    try {
      const mp4 = join(dir, "tail-freeze.mp4");
      await execFile(
        "ffmpeg",
        [
          "-y",
          "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=12:duration=1.2",
          "-f", "lavfi", "-i", "color=c=#3a5a40:size=160x90:rate=12:duration=1.8",
          "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=3.0",
          "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
          "-map", "[v]", "-map", "2:a",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", mp4,
        ],
        { timeout: 20_000 },
      );

      const trimMs = await detectVisualTailFreezeMs(mp4, 3000);
      expect(trimMs).not.toBeNull();
      expect(trimMs!).toBeGreaterThanOrEqual(1100);
      expect(trimMs!).toBeLessThan(2100);

      const deep = await analyzeVideoQualityDeep(mp4, 3000);
      expect(deep.issues).toContain("frozenEnding");
      expect(deep.tailFreezeTrimMs).not.toBeNull();
      expect(deep.audioScan.hasAudioStream).toBe(true);
      expect(deep.audioScan.mostlySilent).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("reconciles ad-libbed spoken transcript against scripted dialogue lines", () => {
    expect(wordSimilarity("We must leave before dawn", "We must leave before dawn.")).toBe(1);
    const res = reconcileScriptedAgainstSpoken(
      [{ id: "d1", speaker: "Bram", text: "We must leave before dawn breaks", startMs: 0, endMs: 2500 }],
      "We have to go right now before sunrise",
      [
        { text: "We", startMs: 120, endMs: 280 },
        { text: "have", startMs: 290, endMs: 450 },
        { text: "to", startMs: 460, endMs: 560 },
        { text: "go", startMs: 570, endMs: 720 },
        { text: "right", startMs: 730, endMs: 920 },
        { text: "now", startMs: 930, endMs: 1120 },
        { text: "before", startMs: 1130, endMs: 1420 },
        { text: "sunrise", startMs: 1430, endMs: 1890 },
      ],
      4000,
    );
    expect(res.changedLines).toBe(1);
    expect(res.diffs[0]!.matched).toBe(false);
    expect(res.diffs[0]!.startMs).toBe(120);
    expect(res.diffs[0]!.endMs).toBe(1890);
  });

  it("trims visual tail-freeze clips in Auto Rough-Cut, compiles deflicker FFmpeg filter, and tracks new portable export asset IDs", () => {
    const base = emptyComposition();
    const clip1 = createClip("V1", 0, 5000, "asset-v1");
    const clip2 = createClip("V1", 5000, 3000, "asset-v2");
    const { composition: cut, summary } = applyRoughCutTransforms(
      { ...base, clips: [clip1, clip2] },
      {
        trimContactShotLead: false,
        trimDeadSpace: false,
        trimVisualTailFreeze: true,
        tightenV1Gaps: true,
        duckBgmUnderDialogue: false,
        tailFreezeTrimByClipId: new Map([[clip1.id, 3400]]),
      },
    );

    expect(summary.tailFreezeTrimmedClips).toBe(1);
    const out1 = cut.clips.find((c) => c.id === clip1.id)!;
    const out2 = cut.clips.find((c) => c.id === clip2.id)!;
    expect(out1.durationMs).toBe(3400);
    expect(out2.startMs).toBe(3400);

    const filters = videoEffectFilters(
      [{ id: "fx-1", kind: "deflicker", intensity: 0.5, enabled: true }],
      { width: 1280, height: 720 },
    );
    expect(filters).toEqual(["deflicker=size=7:mode=am"]);

    const portableIds = [...portableAssetReferences({
      universe: { creativeConfig: { masterStyleAssetId: "u-style" } },
      characterVersions: [{
        imageId: null,
        profile: {
          stateVariants: [{ masterSheetAssetId: "v-master" }],
          accessorySlices: [{ assetId: "v-slice" }],
        },
      }],
      shots: [{
        tailFrameAssetId: null,
        production: {
          multiAnglePlan: [{ startAnchorAssetId: "s-start", endAnchorAssetId: "s-end" }],
        },
      }],
    }).keys()];
    expect(portableIds).toContain("u-style");
    expect(portableIds).toContain("v-master");
    expect(portableIds).toContain("v-slice");
    expect(portableIds).toContain("s-start");
    expect(portableIds).toContain("s-end");
  });
});
