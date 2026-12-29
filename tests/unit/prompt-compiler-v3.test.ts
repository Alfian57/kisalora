import { describe, expect, it } from "vitest";
import type { scenes, shots } from "@/db/schema";
import { compilePromptWithHarness, PROMPT_HARNESS_VERSION } from "@/modules/ai/prompt-harness";
import type { UniverseRagContext } from "@/modules/ai/rag";
import { buildShotDirectionSummary } from "@/modules/story/prompt";

describe("Prompt Compiler v3 & Visual Shot Direction Summary", () => {
  const richContext: UniverseRagContext = {
    universeName: "Veridian Realms",
    universeGenre: "modern fantasy",
    projectLanguage: "en",
    visualStyleDirective: "Cinematic painterly film grain, warm antique gold highlights, deep forest emerald shadows.",
    style: {
      id: "st1",
      kind: "style",
      title: "Veridian Visual Bible",
      description: "Tactile painterly realism with atmospheric mist and warm lantern rim lighting. ".repeat(12),
      details: { constraints: "no neon purple lighting" },
      profile: {},
    },
    characters: [
      {
        id: "c1",
        versionId: "cv1",
        name: "Aria",
        identity: "Resourceful royal cartographer raised in the highland archive towers. ".repeat(8),
        appearance: "Olive-green hooded travel cloak, braided dark hair, brass compass satchel. ".repeat(8),
        profile: { outfit: "emerald wool cloak", accessories: "brass lantern" },
        persona: { archetype: "explorer" },
        imageId: "img-aria",
        slots: [],
        relationships: ["ally of Kael"],
      },
    ],
    locations: [
      {
        id: "l1",
        versionId: "lv1",
        name: "Archive Room",
        description: "Vaulted timber-and-stone room packed with maps, hanging brass lamps, and rain-streaked arched windows. ".repeat(8),
        details: {},
        placeProfile: {},
        imageId: "img-archive",
        connections: ["Bridge gatehouse stair -> Archive oak door"],
      },
    ],
    props: [],
    worldLore: [],
    previousBeats: ["Scene 1: Aria walks across the rain-slicked stone bridge holding her brass lantern."],
    recommendedReferenceAssetIds: ["img-aria", "img-archive"],
    sources: [{ kind: "character", id: "c1", title: "Aria" }],
  };

  it("preserves Shot Action and Continuity Anchor even under tight character budgets", () => {
    const action = "UNIQUE_ACTION_MARKER: Aria pushes open the rain-slicked oak doorway and steps smoothly into the warm Archive Room.";
    const relay = "UNIQUE_RELAY_MARKER: Directly continuing from Scene 1 Stone Bridge, wet emerald cloak dripping.";

    const compiled = compilePromptWithHarness({
      feature: "shot",
      kind: "image",
      userPrompt: action,
      continuityAnchor: relay,
      context: richContext,
      maxLength: 700,
      supportsNegativePrompt: true,
    });

    expect(compiled.harnessVersion).toBe(PROMPT_HARNESS_VERSION);
    expect(compiled.compiledPrompt.length).toBeLessThanOrEqual(700);
    expect(compiled.compiledPrompt).toContain("UNIQUE_ACTION_MARKER");
    expect(compiled.compiledPrompt).toContain("UNIQUE_RELAY_MARKER");
    expect(compiled.negativePrompt).toContain("no neon purple lighting");
  });

  it("embeds compact anti-drift Avoid clause into prompt when model lacks native negative_prompt", () => {
    const compiled = compilePromptWithHarness({
      feature: "character",
      kind: "image",
      userPrompt: "Aria standing in neutral turnaround pose.",
      targetSlot: "masterSheet",
      context: richContext,
      maxLength: 1500,
      supportsNegativePrompt: false,
    });

    expect(compiled.compiledPrompt).toContain("3-Panel Headless-Body");
    expect(compiled.compiledPrompt).toContain("Avoid:");
  });

  it("builds visual shot direction summary without leaking audio sound cues", () => {
    const shotStub = {
      id: "sh1",
      sceneId: "sc1",
      position: 1,
      title: "Threshold Entry",
      action: "Aria steps inside the archive room.",
      visualPrompt: "Over-the-shoulder steadicam shot following Aria into warm lantern light.",
      camera: "35mm medium tracking shot",
      durationMs: 5000,
      characterVersionId: null,
      tailFrameAssetId: null,
      continuityMeta: {},
      production: {
        framing: "medium over-the-shoulder",
        lighting: "warm practical lantern key light",
        sound: "LOUD_THUNDER_SFX_AND_FOOTSTEPS_AUDIO_ONLY",
        notes: "keep cloak damp from bridge rain",
      },
      revision: 1,
      deletedAt: null,
      createdAt: new Date(),
    } as typeof shots.$inferSelect;

    const sceneStub = {
      id: "sc1",
      storyId: "st1",
      position: 2,
      title: "Archive Entry",
      summary: "Aria enters the archive room from the bridge.",
      locationVersionId: null,
      before: { outfit: "rain-soaked cloak", time: "dusk" },
      after: {},
      continuitySnapshot: {},
      transition: "",
      revision: 1,
      deletedAt: null,
      createdAt: new Date(),
    } as typeof scenes.$inferSelect;

    const summary = buildShotDirectionSummary(shotStub, sceneStub);

    expect(summary).toContain("Over-the-shoulder steadicam shot");
    expect(summary).toContain("warm practical lantern key light");
    expect(summary).toContain("outfit: rain-soaked cloak");
    expect(summary).not.toContain("LOUD_THUNDER_SFX_AND_FOOTSTEPS_AUDIO_ONLY");
  });
});
