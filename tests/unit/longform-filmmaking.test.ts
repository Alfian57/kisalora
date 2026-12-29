import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  applyModelPromptSkill,
  buildBlockingAndMicroBeatsDirective,
  ORGANIC_REALISM_DIRECTIVE,
  resolveModelPromptFamily,
} from "@/modules/ai/model-prompt-skills";
import { compilePromptWithHarness } from "@/modules/ai/prompt-harness";
import type { UniverseRagContext } from "@/modules/ai/rag";
import { composeReferenceCollageBuffer } from "@/modules/generation/collage-builder";
import { auditRuleOfTwoProps } from "@/modules/story/continuity-bridge";
import { evaluateThreeTierSlopAudit } from "@/modules/story/visual-consistency";
import { computeColorTransferAdjust } from "@/modules/timeline/color-match";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { applyRoughCutTransforms } from "@/modules/timeline/rough-cut";
import { buildPersonaVoiceDescription } from "@/modules/voice/service";

describe("Long-Form Filmmaking Anti-Slop Pipeline (Phases 1-3 Unit Tests)", () => {
  it("resolves model prompt families and applies model-specific grammar, micro-beats, 2s contact shot & flashback cues", () => {
    expect(resolveModelPromptFamily("video-happywan-draft")).toBe("happywan");
    expect(resolveModelPromptFamily("video-wan-standard")).toBe("wan_video");
    expect(resolveModelPromptFamily("video-veo-fast-8s")).toBe("veo");
    expect(resolveModelPromptFamily("video-omni-flash")).toBe("gemini_omni");
    expect(resolveModelPromptFamily("image-draft")).toBe("z_image");
    expect(resolveModelPromptFamily("image-wan-standard")).toBe("wan_image");
    expect(resolveModelPromptFamily("image-qwen-text")).toBe("qwen_image");
    expect(resolveModelPromptFamily("image-nano-banana-3")).toBe("nano_banana");

    const happywanPrompt = applyModelPromptSkill({
      modelCode: "video-happywan-draft",
      kind: "video",
      organicRealism: true,
    });
    expect(happywanPrompt.family).toBe("happywan");
    expect(happywanPrompt.prefixDirective.toLowerCase()).toContain("happywan");
    expect(happywanPrompt.prefixDirective).toContain(ORGANIC_REALISM_DIRECTIVE);
    expect(happywanPrompt.extraNegativeTokens.length).toBeGreaterThan(0);

    const blockingDir = buildBlockingAndMicroBeatsDirective({
      blocking: "Alya stands stage-left of the brass lantern altar",
      spatialAnchor: "Brass lantern altar",
      contactShotLead: true,
      flashbackCue: "charcoal_shift",
      microBeats: {
        contact: "Boot plants firmly on wet slate",
        draw: "Right hand pulls silver compass from cloak",
        release: "Compass lid snaps open revealing glowing needle",
      },
    });
    expect(blockingDir).toContain("[0s-2s]");
    expect(blockingDir).toContain("Contact:");
    expect(blockingDir).toContain("Draw/Anticipation:");
    expect(blockingDir).toContain("Release/Follow-through:");
    expect(blockingDir).toContain("charcoal");
    expect(blockingDir).toContain("Brass lantern altar");
  });

  it("compiles Location Golden 3 Rules, Gray-Clay & Textured Swatch directives, and Video ID slots", () => {
    const ctx: UniverseRagContext = {
      universeName: "Kisalora Cinema",
      universeGenre: "Modern Fantasy",
      projectLanguage: "en",
      characters: [],
      locations: [
        {
          id: "loc-1",
          versionId: "lv-1",
          name: "Sunken Observatory",
          description: "Ancient glass dome half-submerged in misty lake",
          imageId: null,
          details: {
            spatialAnchor: "Giant brass astrolabe at center floor",
            motivatedLightSource: "Moonlight beam piercing broken dome roof from upper-left",
            perspectiveMode: "three_quarter",
            environmentState: "damaged",
          },
          placeProfile: {},
          connections: [],
        },
      ],
      props: [],
      worldLore: [],
      previousBeats: [],
      recommendedReferenceAssetIds: [],
      recommendedReferences: [],
      sources: [],
    };

    const clay = compilePromptWithHarness({
      feature: "place",
      kind: "image",
      targetSlot: "grayClayLayout",
      userPrompt: "Interior hall",
      context: ctx,
    });
    expect(clay.compiledPrompt).toContain("gray clay");
    expect(clay.compiledPrompt).toContain("Giant brass astrolabe");
    expect(clay.compiledPrompt).toContain("Moonlight beam");

    const videoId = compilePromptWithHarness({
      feature: "character",
      kind: "video",
      targetSlot: "characterVideoId",
      userPrompt: "Hero intro",
      context: ctx,
    });
    expect(videoId.compiledPrompt.toLowerCase()).toContain("2-panel");
  });

  it("evaluates Bottom-Up 3-Tier AI Slop Audit prioritizing Tier 1 -> Tier 2 -> Tier 3", () => {
    const t1 = evaluateThreeTierSlopAudit({
      videoIssues: ["frozenEnding", "lightingShift"],
      continuityIssueMessages: ["Missing hero reference"],
      paletteScore: 50,
      lightingScore: 50,
    });
    expect(t1.tier1Integrity.passed).toBe(false);
    expect(t1.priorityFixTier).toBe(1);
    expect(t1.fixFirstSummary).toContain("Tier 1");

    const t2 = evaluateThreeTierSlopAudit({
      videoIssues: [],
      continuityIssueMessages: ["Prop disappears mid-scene"],
      paletteScore: 45,
      lightingScore: 45,
    });
    expect(t2.tier1Integrity.passed).toBe(true);
    expect(t2.tier2Logic.passed).toBe(false);
    expect(t2.priorityFixTier).toBe(2);

    const t3 = evaluateThreeTierSlopAudit({
      videoIssues: [],
      continuityIssueMessages: [],
      paletteScore: 58,
      lightingScore: 80,
    });
    expect(t3.priorityFixTier).toBe(3);

    const clean = evaluateThreeTierSlopAudit({
      videoIssues: [],
      continuityIssueMessages: [],
      paletteScore: 86,
      lightingScore: 90,
    });
    expect(clean.priorityFixTier).toBeNull();
  });

  it("audits Rule of 2+ recurring props missing an approved prop sheet", () => {
    const findings = auditRuleOfTwoProps({
      shotPropVersionIds: [["prop-a", "prop-b"], ["prop-a"], ["prop-a", "prop-c"], ["prop-c"]],
      propCatalog: [
        { versionId: "prop-a", recordId: "r-a", title: "Jade Compass", referenceId: null, approvedAt: null },
        { versionId: "prop-b", recordId: "r-b", title: "Wooden Mug", referenceId: null, approvedAt: null },
        { versionId: "prop-c", recordId: "r-c", title: "Silver Sword", referenceId: "asset-sword", approvedAt: new Date() },
      ],
    });
    // prop-a appears 3x without approved sheet (needsPropSheet=true); prop-b appears 1x (omitted); prop-c appears 2x with approved sheet (needsPropSheet=false)
    expect(findings).toHaveLength(2);
    expect(findings[0]?.propVersionId).toBe("prop-a");
    expect(findings[0]?.appearanceCount).toBe(3);
    expect(findings[0]?.needsPropSheet).toBe(true);
    expect(findings[1]?.propVersionId).toBe("prop-c");
    expect(findings[1]?.needsPropSheet).toBe(false);
  });

  it("packs 2-4 reference images into a 0-credit 1536x864 neutral #808080 Smart Collage via Sharp", async () => {
    const makeImg = (r: number, g: number, b: number) =>
      sharp({ create: { width: 400, height: 400, channels: 3, background: { r, g, b } } })
        .png()
        .toBuffer();

    const [a, b, c] = await Promise.all([makeImg(20, 60, 45), makeImg(210, 175, 110), makeImg(40, 45, 50)]);
    const collage = await composeReferenceCollageBuffer([a, b, c]);
    expect(collage.width).toBe(1536);
    expect(collage.height).toBe(864);
    expect(collage.mime).toBe("image/webp");
    expect(collage.bytes).toBeGreaterThan(200);
  });

  it("computes bounded Reference-Frame Color Transfer adjustments and applies 0-credit Automated Rough-Cut", () => {
    const adj = computeColorTransferAdjust(
      { meanR: 90, meanG: 110, meanB: 140, luminance: 108, contrast: 32 },
      { meanR: 150, meanG: 130, meanB: 100, luminance: 134, contrast: 48 },
    );
    expect(adj.brightness).toBeGreaterThan(0);
    expect(adj.temperature).toBeGreaterThan(0);
    expect(adj.contrast).toBeGreaterThan(0);

    const comp = emptyComposition();
    const v1a = {
      ...createClip("V1", 0, 6000, "11111111-1111-4111-8111-111111111111"),
      shotId: "22222222-2222-4222-8222-222222222222",
      fpsEffect: "on_twos" as const,
    };
    const v1b = createClip("V1", 7500, 3200, "33333333-3333-4333-8333-333333333333");
    const dlg = createClip("A1", 1000, 2500, "44444444-4444-4444-8444-444444444444");
    const bgm = {
      ...createClip("A3", 0, 8000, "55555555-5555-4555-8555-555555555555"),
      gain: 0.8,
    };
    comp.clips = [v1a, v1b, dlg, bgm];

    const { composition: cut, summary } = applyRoughCutTransforms(comp, {
      trimContactShotLead: true,
      trimDeadSpace: true,
      tightenV1Gaps: true,
      duckBgmUnderDialogue: true,
      applyActionSpeedRamp: true,
      contactShotIds: new Set(["22222222-2222-4222-8222-222222222222"]),
      leadingSilenceByClipId: new Map([[v1b.id, 300]]),
    });

    expect(summary.contactShotsTrimmed).toBe(1);
    expect(summary.silenceTrimmedClips).toBe(1);
    expect(summary.gapsClosed).toBe(1);
    expect(summary.bgmClipsDucked).toBe(1);
    expect(summary.speedRampsApplied).toBeGreaterThanOrEqual(1);

    const outV1a = cut.clips.find((c) => c.id === v1a.id)!;
    const outV1b = cut.clips.find((c) => c.id === v1b.id)!;
    const outBgm = cut.clips.find((c) => c.id === bgm.id)!;
    expect(outV1a.sourceMs).toBe(2000);
    expect(outV1a.durationMs).toBe(4000);
    expect(outV1a.fpsEffect).toBe("on_twos");
    expect(outV1b.startMs).toBe(4000); // gap closed cleanly right after outV1a
    expect(outV1b.speedCurve.preset).toBe("montage");
    expect(outBgm.keyframes.length).toBeGreaterThanOrEqual(2);
  });

  it("synthesizes a rich Persona Vibe voice description from character traits (no raw voice cloning)", () => {
    const desc = buildPersonaVoiceDescription({
      characterName: "Bima",
      age: "late 30s",
      role: "Weathered harbor navigator",
      archetype: "cynical mentor",
      speech: "dry humor, measured pauses",
      personality: "stoic, protective",
    });
    expect(desc).toContain("cynical mentor");
    expect(desc).toContain("dry humor");
    expect(desc.length).toBeGreaterThanOrEqual(40);
  });
});
