import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { compilePromptWithHarness, computeRelativeHeightDirective } from "@/modules/ai/prompt-harness";
import type { UniverseRagContext } from "@/modules/ai/rag";
import { buildCmx3600Edl, buildFcpxmlV110, type NleAssetMeta } from "@/modules/export/nle-export-core";
import { compositeMaskInpaintZeroDrift } from "@/modules/generation/face-patch-core";
import { prepareOutpaintCanvasAndMask } from "@/modules/generation/outpaint-core";
import { videoEffectFilters } from "@/modules/render/filters";
import { computeProvenanceSummary } from "@/modules/render/provenance-report";
import { scanProviderFilterRisk } from "@/modules/story/provider-filter-safety";
import {
  analyzeSpatialShot,
  checkShotReverseShotEyeline,
  type ShotSpatialBlocking,
  type SpatialStageLayout,
} from "@/modules/story/spatial-math";
import {
  detectCrowdMeltingRisk,
  detectFluidCollisionPhysicsRisk,
  detectLipSyncAngleRisk,
  detectReflectionPhysicsRisk,
} from "@/modules/story/video-guardrails";
import { detectBottomBandTextArtifact } from "@/modules/story/video-quality";
import { applyAutoReframeComposition } from "@/modules/timeline/auto-reframe-core";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { applyRoughCutTransforms } from "@/modules/timeline/rough-cut";
import { normalizeCreativeConfig, resolveCulturalGroundingDirective } from "@/modules/universe/creative-config";

function makeTwoCharContext(): UniverseRagContext {
  return {
    universeName: "Nusantara Nocturne",
    universeGenre: "Drama Thriller",
    projectLanguage: "id",
    characters: [
      {
        id: "c1",
        versionId: "cv1",
        name: "Bram",
        identity: "Veteran courier",
        appearance: "Tall broad shoulders, dark rain jacket",
        profile: { heightCm: 184, age: "36" },
        persona: {},
        imageId: "img-c1",
        slots: [],
        relationships: [],
      },
      {
        id: "c2",
        versionId: "cv2",
        name: "Sari",
        identity: "Young apprentice",
        appearance: "Small nimble frame, woven scarf",
        profile: { heightCm: 132, age: "10 year old child" },
        persona: {},
        imageId: "img-c2",
        slots: [],
        relationships: [],
      },
    ],
    locations: [],
    props: [],
    worldLore: [],
    previousBeats: [],
    recommendedReferenceAssetIds: [],
    recommendedReferences: [],
    sources: [],
  };
}

describe("15 Community AI Filmmaking Solutions (Waves A-C)", () => {
  it("#1 #2 #3 #4 #6: compiles multi-char isolation, relative child/adult height lock, anti-fourth-wall, negative-only subtitle suppression & cultural grounding", () => {
    const ctx = makeTwoCharContext();
    const cfg = normalizeCreativeConfig({ culturalGroundingPreset: "nusantara_urban" });
    const cultural = resolveCulturalGroundingDirective(cfg);
    expect(cultural).toContain("Indonesian");

    const heightLock = computeRelativeHeightDirective(ctx.characters);
    expect(heightLock).toContain("184cm");
    expect(heightLock).toContain("132cm");
    expect(heightLock).toContain("NOT a shrunken adult");

    const compiled = compilePromptWithHarness({
      feature: "shot",
      kind: "video",
      modelCode: "video-veo-fast-8s",
      userPrompt: "Bram hands a lantern to Sari under the eaves during monsoon rain.",
      context: ctx,
      supportsNegativePrompt: false,
      culturalGrounding: cultural,
    });

    // #1 Multi-character isolation
    expect(compiled.compiledPrompt).toContain("Multi-character isolation");
    // #2 Anti-fourth-wall camera stare lock
    expect(compiled.compiledPrompt).toContain("NEVER abruptly turn to stare blankly into the camera lens");
    // #3 Negative prompt blocks subtitles, while inline positive prompt avoids repeating trigger noun "subtitles"
    expect(compiled.negativePrompt).toContain("subtitles");
    expect(compiled.negativePrompt).toContain("gibberish signage");
    expect(compiled.compiledPrompt.toLowerCase()).not.toContain("subtitles");
    expect(compiled.compiledPrompt).toContain("Clean frameless cinema plate");
    // #4 Relative height proportion lock
    expect(compiled.compiledPrompt).toContain("184cm");
    // #6 Cultural grounding directive
    expect(compiled.compiledPrompt).toContain("Indonesian");
  });

  it("#1 #2: computes multi-character regional Frame-Left/Right separation and Shot-Reverse-Shot eyeline vectors", () => {
    const stage: SpatialStageLayout = {
      widthMeters: 20,
      depthMeters: 20,
      defaultAxisSide: "left",
      paths: [],
      landmarks: [],
    };
    // Camera at (50, 80) looking north (toward y=30): frame-left is smaller X, frame-right is larger X
    const shot1Blocking: ShotSpatialBlocking = {
      cameraX: 50,
      cameraY: 80,
      targetX: 50,
      targetY: 30,
      fovDeg: 60,
      actors: [
        { name: "Bram", x: 30, y: 40, facingDeg: 0, lookAtActorName: "Sari" }, // looking right (+X) toward Sari
        { name: "Sari", x: 70, y: 40, facingDeg: 180, lookAtActorName: "Bram" }, // looking left (-X) toward Bram
      ],
    };
    const a1 = analyzeSpatialShot(stage, shot1Blocking, "Bram looks left away from Sari");
    expect(a1.regionalBindings).toEqual([
      { actorName: "Bram", region: "frame-left" },
      { actorName: "Sari", region: "frame-right" },
    ]);
    expect(a1.promptDirectives).toContain("Multi-character regional separation");
    expect(a1.eyelineHints.find((e) => e.actorName === "Bram")?.expectedGaze).toBe("off-screen-right");
    expect(a1.eyelineMismatches.length).toBeGreaterThan(0);

    // Shot-Reverse-Shot eyeline reciprocity check: both looking off-screen-right = mismatch!
    const badSrs = checkShotReverseShotEyeline(
      { eyelineHints: [{ actorName: "Bram", targetName: "Sari", expectedGaze: "off-screen-right", aligned: true, directive: "" }] },
      { eyelineHints: [{ actorName: "Sari", targetName: "Bram", expectedGaze: "off-screen-right", aligned: true, directive: "" }] },
    );
    expect(badSrs.mismatched).toBe(true);
  });

  it("#3 #4 #5 #8 #13: detects burned-in subtitle bottom band, crowd/reflection/fluid physics, lip-sync side-profile angle, and provider false-positive risks", () => {
    // #3 Bottom-band high-contrast edge spike (synthetic white text bars on dark background at rows 26..29)
    const frame = Buffer.alloc(32 * 32 * 3, 25);
    for (let y = 26; y <= 29; y += 1) {
      for (let x = 5; x < 26; x += 2) {
        const i = (y * 32 + x) * 3;
        frame[i] = frame[i + 1] = frame[i + 2] = 240;
      }
    }
    expect(detectBottomBandTextArtifact([frame, frame, frame, frame])).toBe(true);

    // #4 Crowd melting
    expect(detectCrowdMeltingRisk("A bustling crowd of hundreds of people in a packed market").risky).toBe(true);
    // #5 Reflection & fluid physics
    expect(detectReflectionPhysicsRisk("She stares at her reflection in the mirror").risky).toBe(true);
    expect(detectFluidCollisionPhysicsRisk("He pours tea and the cup shatters into pieces").risky).toBe(true);
    // #8 Lip-sync angle guard
    expect(detectLipSyncAngleRisk("over_the_shoulder", "OTS shot").risky).toBe(true);
    expect(detectLipSyncAngleRisk("medium_close_up", "frontal 3/4").risky).toBe(false);
    // #13 False-positive provider filter scanner & safe cinematographic rephraser
    const scan = scanProviderFilterRisk("The wounded child stands near a bloody sword after he stabs the dummy");
    expect(scan.risky).toBe(true);
    expect(scan.findings.length).toBeGreaterThanOrEqual(2);
    expect(scan.suggestedRewrite).not.toContain("bloody");
    expect(scan.suggestedRewrite).not.toContain("stabs");
  });

  it("#7 #12: applies audio crossfades, 106% burned-text clean crop, Cinema Polish pass, and compiles slowPanSmooth filter", () => {
    const base = emptyComposition();
    const v1 = createClip("V1", 0, 4000, "vid-1");
    const a1 = createClip("A1", 0, 4000, "aud-1");
    const { composition, summary } = applyRoughCutTransforms(
      { ...base, clips: [v1, a1] },
      {
        trimContactShotLead: false,
        trimDeadSpace: false,
        tightenV1Gaps: true,
        duckBgmUnderDialogue: false,
        applyAudioCrossfades: true,
        cleanCropBurnedText: true,
        applyCinemaPolish: true,
      },
    );

    expect(summary.audioCrossfadesApplied).toBe(2);
    expect(summary.burnedTextCroppedClips).toBe(1);
    expect(summary.cinemaPolishApplied).toBe(true);
    expect(composition.fps).toBe(24);
    expect(composition.clips.find((c) => c.id === v1.id)?.scale).toBe(1.07);
    expect(composition.clips.find((c) => c.id === a1.id)?.fadeInMs).toBe(45);
    expect(composition.clips.some((c) => c.isAdjustmentLayer && c.effects.some((e) => e.kind === "deflicker"))).toBe(true);

    const smoothFilter = videoEffectFilters(
      [{ id: "fx-pan", kind: "slowPanSmooth", intensity: 0.7, enabled: true }],
      { width: 1280, height: 720 },
    );
    expect(smoothFilter[0]).toContain("minterpolate=fps=24:mi_mode=mci");
  });

  it("#10: generates valid FCPXML v1.10 and CMX 3600 EDL for DaVinci Resolve / Premiere Pro", () => {
    const comp = emptyComposition();
    comp.fps = 24;
    const v1 = createClip("V1", 0, 4000, "asset-vid-1");
    v1.sourceMs = 1000;
    const a1 = createClip("A1", 500, 3000, "asset-dlg-1");
    comp.clips = [v1, a1];
    comp.markers = [{ id: "m1", timeMs: 1000, label: "Act 1 Beat", color: "#c9a24b" }];

    const meta = new Map<string, NleAssetMeta>([
      ["asset-vid-1", { id: "asset-vid-1", fileName: "shot1.mp4", title: "Shot 1", assetType: "video", durationMs: 8000 }],
      ["asset-dlg-1", { id: "asset-dlg-1", fileName: "line1.mp3", title: "Bram Line 1", assetType: "audio", durationMs: 3000 }],
    ]);

    const xml = buildFcpxmlV110({ storyTitle: "Courtyard Cut", composition: comp, assetMetaById: meta });
    expect(xml).toContain('<fcpxml version="1.10">');
    expect(xml).toContain('file://./media/shot1.mp4');
    expect(xml).toContain('lane="-1"');
    expect(xml).toContain('value="Act 1 Beat"');

    const edl = buildCmx3600Edl({ storyTitle: "Courtyard Cut", composition: comp, assetMetaById: meta });
    expect(edl).toContain("TITLE: Courtyard Cut");
    expect(edl).toContain("001  ");
    expect(edl).toContain("00:00:01:00 00:00:05:00 00:00:00:00 00:00:04:00");
    expect(edl).toContain("* FROM CLIP NAME: shot1.mp4");
  });

  it("#11: prepares 16:9 -> 9:16 outpaint canvas/mask with zero-drift interior preservation AND runs Smart Auto-Reframe", async () => {
    // 16:9 source image (320x180)
    const srcPng = await sharp({
      create: { width: 320, height: 180, channels: 3, background: { r: 44, g: 92, b: 64 } },
    }).png().toBuffer();

    const prep = await prepareOutpaintCanvasAndMask(srcPng, "9:16", { maxLongEdge: 640 });
    expect(prep.height).toBeGreaterThan(prep.width);
    expect(prep.padTop).toBeGreaterThan(0);
    expect(prep.padBottom).toBeGreaterThan(0);

    // Paint entire outpaint canvas bright gold and composite through zero-drift mask inpaint:
    // Center original region MUST retain exact diff === 0!
    const painted = await sharp({
      create: { width: prep.width, height: prep.height, channels: 3, background: { r: 220, g: 180, b: 60 } },
    }).png().toBuffer();
    const out = await compositeMaskInpaintZeroDrift(prep.paddedImagePng, painted, prep.maskPng);
    const [baseRaw, outRaw] = await Promise.all([
      sharp(prep.paddedImagePng).removeAlpha().raw().toBuffer(),
      sharp(out.buffer).removeAlpha().raw().toBuffer(),
    ]);
    const cy = Math.floor(prep.height / 2);
    const cx = Math.floor(prep.width / 2);
    const centerIdx = (cy * prep.width + cx) * 3;
    expect(outRaw[centerIdx]).toBe(baseRaw[centerIdx]);
    expect(outRaw[centerIdx + 1]).toBe(baseRaw[centerIdx + 1]);
    expect(outRaw[centerIdx + 2]).toBe(baseRaw[centerIdx + 2]);

    // Smart Auto-Reframe 16:9 -> 9:16 centering on left-side subject (focalX = 0.25)
    const comp = emptyComposition();
    const clip = createClip("V1", 0, 5000, "v1");
    clip.shotId = "shot-left";
    const reframed = applyAutoReframeComposition(
      { ...comp, aspectRatio: "16:9", clips: [clip] },
      "9:16",
      new Map([["shot-left", { focalX: 0.25, focalY: 0.4 }]]),
    );
    expect(reframed.reframedCount).toBe(1);
    expect(reframed.composition.aspectRatio).toBe("9:16");
    expect(reframed.composition.clips[0]!.x).toBeGreaterThan(0); // Shifted right to center left subject!
  });

  it("#15: computes AI Provenance & YouTube/TikTok Disclosure Report accurately", () => {
    const comp = emptyComposition();
    const c1 = createClip("V1", 0, 6000, "ai-vid");
    const c2 = createClip("V1", 6000, 4000, "upload-vid");
    comp.clips = [c1, c2];

    const report = computeProvenanceSummary({
      storyId: "s1",
      storyTitle: "Episode 1",
      composition: comp,
      assetInfoById: new Map([
        ["ai-vid", { assetType: "video", generationJobId: "job-1", renderSource: "generated", modelCode: "video-veo-fast-8s", provider: "vertex" }],
        ["upload-vid", { assetType: "video", generationJobId: null, renderSource: "upload", modelCode: null, provider: null }],
      ]),
    });
    expect(report.aiPercentage).toBe(60);
    expect(report.youtubeDisclosureRequired).toBe(true);
    expect(report.modelsUsed).toEqual(["video-veo-fast-8s"]);
    expect(report.counts).toEqual({ aiGenerated: 1, aiDerived: 0, creatorUploaded: 1 });
  });
});
