import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { compilePromptWithHarness, estimatePromptTokens } from "@/modules/ai/prompt-harness";
import { castReferencesForShot } from "@/modules/ai/reference-caster";
import type { RetrievedCharacter, UniverseRagContext } from "@/modules/ai/rag";
import { defaultPlanAllowedModels, getModelRegistryEntry } from "@/modules/generation/model-registry";
import { renderMockImage } from "@/modules/generation/mock-image";
import {
  optimizeReferenceImageForProvider,
  sanitizeTtsText,
} from "@/modules/generation/providers/elevenlabs";
import {
  buildOpenRouterMessages,
  supportsOpenRouterPromptCache,
} from "@/modules/generation/providers/llm";
import { buildCompactSceneLlmPayload } from "@/modules/generation/scene-task";
import {
  buildLookbookSheetPrompt,
  buildPropsSheetPrompt,
  buildStoryboardSheetPrompt,
  computeSheetGrid,
  sliceGridImageToBuffers,
} from "@/modules/generation/sheet-slicer";
import { shouldShortCircuitCuratedFaq } from "@/modules/support/chat-service";
import type { ScoredSupportChunk } from "@/modules/support/rag";

describe("Cheap Scene Preview, Consolidated Sheets & 10-Point Token Efficiency Engine", () => {
  it("computes optimal 16:9 sheet grids and slices multi-panel images cleanly via Sharp at 0 credits", async () => {
    expect(computeSheetGrid(1)).toEqual({ cols: 1, rows: 1 });
    expect(computeSheetGrid(2)).toEqual({ cols: 2, rows: 1 });
    expect(computeSheetGrid(4)).toEqual({ cols: 2, rows: 2 });
    expect(computeSheetGrid(6)).toEqual({ cols: 3, rows: 2 });
    expect(computeSheetGrid(8)).toEqual({ cols: 4, rows: 2 });

    const sheet2x2 = await renderMockImage("Forest chase storyboard", undefined, { cols: 2, rows: 2 });
    const panels4 = await sliceGridImageToBuffers(sheet2x2, 2, 2, 4);
    expect(panels4).toHaveLength(4);
    const hashes4 = new Set(panels4.map((p) => p.sha256));
    expect(hashes4.size).toBe(4);
    for (const panel of panels4) {
      expect(panel.mime).toBe("image/webp");
      expect(panel.width).toBeGreaterThan(500);
      expect(panel.height).toBeGreaterThan(300);
      expect(panel.bytes).toBeGreaterThan(100);
    }

    const sheet3x2 = await renderMockImage("Six-beat climax", undefined, { cols: 3, rows: 2 });
    const panels5 = await sliceGridImageToBuffers(sheet3x2, 3, 2, 5);
    expect(panels5).toHaveLength(5);
    expect(new Set(panels5.map((p) => p.sha256)).size).toBe(5);
  });

  it("enforces video-preview-4s unit economics (<= $0.0042/cr) and plan availability", () => {
    const model = getModelRegistryEntry("video-preview-4s");
    expect(model).toBeDefined();
    expect(model!.credits).toBe(44);
    expect(model!.capabilities.resolution).toBe("480p");
    expect(model!.capabilities.durationSeconds).toBe(4);
    expect(model!.capabilities.supportsNativeAudio).toBe(false);
    expect(model!.capabilities.minReferences).toBe(0);
    const costPerCreditUsd = model!.estimatedCostMicroUsd / 1_000_000 / model!.credits;
    expect(costPerCreditUsd).toBeLessThanOrEqual(0.0042);

    for (const tier of ["explorer", "starter", "creator", "studio"] as const) {
      expect(defaultPlanAllowedModels[tier]).toContain("video-preview-4s");
      expect(defaultPlanAllowedModels[tier]).toContain("image-seedream-lite");
    }
  });

  it("compiles compact v5 directives for masterSheet, accessoriesSheet, locationMultiAngle, lookbookSheet & propsSheet with deduplication", () => {
    const emptyCtx: UniverseRagContext = {
      universeName: "Nusantara Myth",
      universeGenre: "Modern Fantasy",
      projectLanguage: "en",
      characters: [
        {
          id: "c1",
          versionId: "cv1",
          name: "Alya",
          identity: "Young forest cartographer with silver braid",
          appearance: "Young forest cartographer with silver braid, emerald cloak",
          profile: {
            outfit: "emerald cloak",
            face: "amber eyes",
            archetype: "reluctant hero",
          },
          persona: { archetype: "reluctant hero" },
          imageId: null,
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

    const master = compilePromptWithHarness({
      feature: "character",
      kind: "image",
      targetSlot: "masterSheet",
      userPrompt: "Turnaround sheet",
      context: emptyCtx,
    });
    expect(master.harnessVersion).toBe("kisalora-harness-v5");
    expect(master.compiledPrompt).toContain("3-Panel Headless-Body Character Reference Sheet");
    // Classic full turnaround option remains available
    const classic = compilePromptWithHarness({
      feature: "character",
      kind: "image",
      targetSlot: "masterSheetClassic",
      userPrompt: "Turnaround sheet",
      context: emptyCtx,
    });
    expect(classic.compiledPrompt).toContain("All-in-one professional character design turnaround sheet");
    // Deduplication collapses repeated "Young forest cartographer with silver braid"
    expect(master.compiledPrompt.match(/Young forest cartographer with silver braid/g)?.length).toBe(1);
    // Non-visual persona field stripped on image jobs
    expect(master.compiledPrompt).not.toContain("reluctant hero");
    expect(estimatePromptTokens(master.compiledPrompt)).toBeGreaterThan(10);

    const acc = compilePromptWithHarness({
      feature: "character",
      kind: "image",
      targetSlot: "accessoriesSheet",
      userPrompt: "Silver sword, gold compass, satchel",
      context: emptyCtx,
    });
    expect(acc.compiledPrompt).toContain("Single consolidated character accessories and signature gear callout sheet");

    const loc = compilePromptWithHarness({
      feature: "place",
      kind: "image",
      targetSlot: "locationMultiAngle",
      userPrompt: "Ancient library",
      context: emptyCtx,
    });
    expect(loc.compiledPrompt).toContain("Single 16:9 multi-angle environment concept sheet");

    const sbPrompt = buildStoryboardSheetPrompt({
      sceneTitle: "Bridge Escape",
      cols: 2,
      rows: 2,
      shots: [
        { index: 0, title: "Wide Bridge", action: "Alya runs across stone bridge", cameraAngle: "establishing" },
        { index: 1, title: "Close Look", action: "Alya checks compass", cameraAngle: "close_up" },
      ],
    });
    expect(sbPrompt).toContain("2x2 uniform grid");
    expect(sbPrompt).toContain("Panel 1");
    expect(sbPrompt).toContain("Panel 2");

    const lbPrompt = buildLookbookSheetPrompt({
      characterName: "Alya",
      cols: 2,
      rows: 1,
      looks: [
        { index: 0, name: "Winter Cloak", kind: "wardrobe" },
        { index: 1, name: "Festival Gown", kind: "formal" },
      ],
    });
    expect(lbPrompt).toContain("2x1 uniform grid");
    expect(lbPrompt).toContain("Winter Cloak");

    const propPrompt = buildPropsSheetPrompt({
      universeTitle: "Nusantara Myth",
      cols: 2,
      rows: 2,
      props: [
        { index: 0, title: "Brass Astrolabe" },
        { index: 1, title: "Jade Dagger" },
        { index: 2, title: "Lantern" },
      ],
    });
    expect(propPrompt).toContain("2x2 uniform grid");
    expect(propPrompt).toContain("Brass Astrolabe");
  });

  it("casts strictly 1 masterSheet per character and attaches accessoriesSheet ONLY when shot mentions accessories/props", () => {
    const characters: RetrievedCharacter[] = [
      {
        id: "char-1",
        versionId: "ver-1",
        name: "Alya",
        identity: "Forest cartographer",
        appearance: "Silver braid",
        profile: {},
        persona: {},
        imageId: "legacy-anchor",
        relationships: [],
        slots: [
          { slot: "masterSheet", assetId: "master-1", notes: "" },
          { slot: "accessoriesSheet", assetId: "acc-1", notes: "" },
          { slot: "front", assetId: "front-1", notes: "" },
          { slot: "back", assetId: "back-1", notes: "" },
        ],
      },
    ];

    const normalCast = castReferencesForShot({
      directionText: "Alya walks through misty pine trees at dawn",
      characters,
      locations: [],
      props: [],
      maxReferences: 4,
    });
    expect(normalCast.assetIds).toEqual(["master-1"]);

    const accessoryCast = castReferencesForShot({
      directionText: "Close-up of Alya drawing her silver sword and glowing amulet",
      characters,
      locations: [],
      props: [],
      maxReferences: 4,
    });
    expect(accessoryCast.assetIds).toEqual(["master-1", "acc-1"]);

    // Legacy fallback without masterSheet caps to 1 angle slot per character
    const legacyCast = castReferencesForShot({
      directionText: "Bima turns around from behind",
      characters: [
        {
          id: "char-2",
          versionId: "ver-2",
          name: "Bima",
          identity: "Scout",
          appearance: "Dark armor",
          profile: {},
          persona: {},
          imageId: "bima-anchor",
          relationships: [],
          slots: [
            { slot: "front", assetId: "bima-front", notes: "" },
            { slot: "back", assetId: "bima-back", notes: "" },
            { slot: "sideLeft", assetId: "bima-left", notes: "" },
          ],
        },
      ],
      locations: [],
      props: [],
      maxReferences: 4,
    });
    expect(legacyCast.assetIds).toHaveLength(1);
    expect(legacyCast.assetIds[0]).toBe("bima-back");
  });

  it("downscales oversized reference images in-memory via Sharp to WebP q88 (<=1536px regular, <=2048px sheets)", async () => {
    const bigPng = await sharp({
      create: {
        width: 3000,
        height: 2000,
        channels: 3,
        background: { r: 24, g: 58, b: 46 },
      },
    })
      .png()
      .toBuffer();

    const regular = await optimizeReferenceImageForProvider(bigPng, "image/png", { isSheet: false });
    expect(regular.mime).toBe("image/webp");
    const regMeta = await sharp(regular.buffer).metadata();
    expect(regMeta.width).toBeLessThanOrEqual(1536);
    expect(regMeta.height).toBeLessThanOrEqual(1536);
    expect(regular.buffer.length).toBeLessThan(bigPng.length);

    const sheet = await optimizeReferenceImageForProvider(bigPng, "image/png", { isSheet: true });
    expect(sheet.mime).toBe("image/webp");
    const sheetMeta = await sharp(sheet.buffer).metadata();
    expect(sheetMeta.width).toBeLessThanOrEqual(2048);
    expect(sheetMeta.width).toBeGreaterThan(1536);
  });

  it("cuts Scene LLM input payload by >= 40% via buildCompactSceneLlmPayload", () => {
    const input = {
      storyId: "11111111-1111-4111-8111-111111111111",
      modelCode: "llm-deepseek-v3",
      prompt: "Alya crosses the crumbling bridge before the lantern fades",
      shotCount: 4,
      tone: "cinematic" as const,
      pacing: "balanced" as const,
      language: "en" as const,
      includeDialogue: true,
      cameraAngleMode: "auto" as const,
      cameraAngle: null,
      characterVersionIds: ["22222222-2222-4222-8222-222222222222"],
      locationVersionId: "33333333-3333-4333-8333-333333333333",
    };
    const context = {
      storyTitle: "Lantern of the Deep Forest",
      worldStyle: "Modern fantasy cinematography with emerald greens and antique gold lantern lighting",
      location: {
        versionId: "33333333-3333-4333-8333-333333333333",
        name: "Old Moss Bridge",
        description: "Stone suspension bridge spanning a foggy ravine surrounded by towering ancient pines",
        atmosphere: "Misty twilight, cool emerald haze",
      },
      characters: [
        {
          versionId: "22222222-2222-4222-8222-222222222222",
          name: "Alya",
          identity: "Courageous young forest cartographer searching for her missing mentor",
          appearance: "Silver braid, weathered emerald cloak, brass compass on belt",
          voiceStyle: "Calm, clear, warm alto",
          persona: { backstory: "A".repeat(800), fears: "Losing the map", secrets: "Hidden lineage" },
        },
      ],
      previousScene: {
        position: 1,
        title: "Ravine Edge",
        locationName: "Pine Overlook",
        after: { time: "dusk", weather: "mist", outfit: "emerald cloak", lighting: "" },
        lastShotAction: "Alya tightens her cloak and steps onto the first stone",
        locationConnectionNote: "Steep path descending to Old Moss Bridge",
      },
    };

    const legacyPayload = JSON.stringify({
      input,
      context,
      canon: "Style: Modern fantasy cinematography. ".repeat(45),
      constraints: "blurry, deformed, extra limbs, watermarks, text overlays, mutated hands, low quality".repeat(6),
    });
    const compactPayload = JSON.stringify(buildCompactSceneLlmPayload(input, context));

    const reductionRatio = 1 - compactPayload.length / legacyPayload.length;
    expect(reductionRatio).toBeGreaterThanOrEqual(0.4);
    expect(compactPayload).not.toContain("extra limbs");
    expect(compactPayload).not.toContain("backstory");
  });

  it("injects OpenRouter ephemeral prompt cache_control only for supported providers on large system blocks", () => {
    expect(supportsOpenRouterPromptCache("anthropic/claude-3.5-sonnet")).toBe(true);
    expect(supportsOpenRouterPromptCache("google/gemini-2.5-flash")).toBe(true);
    expect(supportsOpenRouterPromptCache("openai/gpt-4o-mini")).toBe(true);
    expect(supportsOpenRouterPromptCache("deepseek/deepseek-chat-v3")).toBe(false);

    const longSystem = "You are a storyboard director. ".repeat(50); // > 1024 chars
    const messages = [
      { role: "system" as const, content: longSystem },
      { role: "user" as const, content: "Create 4 shots" },
    ];

    const cached = buildOpenRouterMessages(messages, "google/gemini-2.5-flash");
    expect(Array.isArray(cached[0]!.content)).toBe(true);
    if (Array.isArray(cached[0]!.content)) {
      expect(cached[0]!.content[0]!.cache_control).toEqual({ type: "ephemeral" });
    }
    expect(typeof cached[1]!.content).toBe("string");

    const shortMessages = [
      { role: "system" as const, content: "Short prompt" },
      { role: "user" as const, content: "Hi" },
    ];
    const notCachedShort = buildOpenRouterMessages(shortMessages, "anthropic/claude-3.5-sonnet");
    expect(typeof notCachedShort[0]!.content).toBe("string");

    const notCachedDeepseek = buildOpenRouterMessages(messages, "deepseek/deepseek-chat-v3");
    expect(typeof notCachedDeepseek[0]!.content).toBe("string");
  });

  it("sanitizes TTS text by removing stage brackets on v2 models while keeping audio tags on eleven_v3", () => {
    const raw = "\u200B[whispers]  Hello\n(pause)   world!  [laughs] ";
    expect(sanitizeTtsText(raw, "eleven_multilingual_v2")).toBe("Hello world!");
    expect(sanitizeTtsText(raw, "eleven_flash_v2_5")).toBe("Hello world!");
    expect(sanitizeTtsText(raw, "eleven_v3")).toBe("[whispers] Hello (pause) world! [laughs]");
  });

  it("short-circuits high-confidence single-turn curated FAQ hits at 0 LLM tokens", () => {
    const curatedHigh: ScoredSupportChunk[] = [
      {
        id: "faq-voucher",
        locale: "en",
        topic: "voucher",
        source: "curated-faq",
        title: "Promo Voucher KISALORA10",
        text: "Use KISALORA10 at checkout for 10% off.",
        curated: true,
        score: 12,
      },
    ];
    expect(shouldShortCircuitCuratedFaq(curatedHigh, 1, 40)).toBe(true);
    // Multi-turn follow-up or low score should NOT short-circuit
    expect(shouldShortCircuitCuratedFaq(curatedHigh, 2, 40)).toBe(false);
    expect(shouldShortCircuitCuratedFaq([{ ...curatedHigh[0]!, score: 5 }], 1, 40)).toBe(false);
    expect(shouldShortCircuitCuratedFaq([{ ...curatedHigh[0]!, curated: false }], 1, 40)).toBe(false);
  });
});
