import { describe, expect, it } from "vitest";
import { invalidReference } from "@/modules/story/links";
import {
  characterPersonaSchema,
  defaultCharacterPersona,
  hasPersonaDetails,
  normalizeCharacterPersona,
  personaUpdateInput,
} from "@/modules/story/persona";
import {
  castIds,
  characterProfile,
  locationDetails,
  shotProduction,
  voiceCode,
} from "@/modules/story/production";
import { buildPrompt } from "@/modules/story/prompt";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("story domain pure logic", () => {
  it("normalizes character persona, clamps spectrum, deduplicates tags, and detects details", () => {
    const empty = normalizeCharacterPersona(null);
    expect(empty).toEqual(defaultCharacterPersona());
    expect(hasPersonaDetails(empty)).toBe(false);

    const normalized = normalizeCharacterPersona({
      archetype: "  Scout  ",
      coreValues: [" Loyalty ", "loyalty", "", "Courage"],
      spectrum: {
        introvertExtrovert: -20,
        rationalEmotional: 150,
        cautiousImpulsive: Number.NaN,
        altruisticSelfish: 50.4,
        lawfulRebellious: 50,
      },
      arcs: [{ storyId: UUID_1, startingState: " shy ", turningPoint: "", endingState: " bold " }],
    });

    expect(normalized.archetype).toBe("Scout");
    expect(normalized.coreValues).toEqual(["Loyalty", "Courage"]);
    expect(normalized.spectrum).toEqual({
      introvertExtrovert: 0,
      rationalEmotional: 100,
      cautiousImpulsive: 50,
      altruisticSelfish: 50,
      lawfulRebellious: 50,
    });
    expect(normalized.arcs[0]).toEqual({
      storyId: UUID_1,
      startingState: "shy",
      turningPoint: "",
      endingState: "bold",
    });
    expect(hasPersonaDetails(normalized)).toBe(true);

    const spectrumOnly = defaultCharacterPersona();
    spectrumOnly.spectrum.lawfulRebellious = 80;
    expect(hasPersonaDetails(spectrumOnly)).toBe(true);
  });

  it("rejects duplicate story arcs and invalid fields in persona schemas", () => {
    expect(
      characterPersonaSchema.safeParse({
        arcs: [
          { storyId: UUID_1, startingState: "a" },
          { storyId: UUID_1, startingState: "b" },
        ],
      }).success,
    ).toBe(false);

    expect(personaUpdateInput.safeParse({ revision: 0, persona: {} }).success).toBe(false);
    expect(personaUpdateInput.safeParse({ revision: 1, persona: { extra: true } }).success).toBe(false);
  });

  it("validates voice codes, duplicate cast/prop/state guards, and castIds ordering", () => {
    expect(voiceCode.safeParse("hero_v1.2-id").success).toBe(true);
    expect(voiceCode.safeParse("bad voice!").success).toBe(false);
    expect(
      characterProfile.safeParse({
        states: [
          { storyId: UUID_1, outfit: "cloak" },
          { storyId: UUID_1, outfit: "armor" },
        ],
      }).success,
    ).toBe(false);
    expect(
      characterProfile.safeParse({
        referenceImageIds: [UUID_1, UUID_2, UUID_3, UUID_1, UUID_2, UUID_3, UUID_1],
      }).success,
    ).toBe(false);
    expect(locationDetails.safeParse({ space: "underground" }).success).toBe(false);
    expect(
      shotProduction.safeParse({
        props: [
          { versionId: UUID_1, condition: "clean" },
          { versionId: UUID_1, condition: "cracked" },
        ],
      }).success,
    ).toBe(false);
    expect(shotProduction.safeParse({ castVersionIds: [UUID_1, UUID_1] }).success).toBe(false);
    expect(castIds({ characterVersionId: UUID_1, production: { castVersionIds: [UUID_2, UUID_3] } })).toEqual([UUID_1, UUID_2, UUID_3]);
    expect(castIds({ characterVersionId: null })).toEqual([]);
  });

  it("returns 422 INVALID_REFERENCE from links.invalidReference", () => {
    const err = invalidReference();
    expect(err.status).toBe(422);
    expect(err.code).toBe("INVALID_REFERENCE");
    expect(err.messageKey).toBe("errors.invalidReference");
  });

  it("builds shot prompt incorporating story-specific character state and prop condition", () => {
    const prompt = buildPrompt(
      {
        action: "Draws the lantern sword",
        camera: "Low angle",
        production: {
          framing: "Medium close-up",
          props: [{ versionId: "prop-1", condition: "cracked" }],
        },
      } as never,
      {
        summary: "Alleyway ambush",
        before: { time: "dusk" },
        transition: "Cut to black",
      } as never,
      {
        id: UUID_1,
        title: "Episode One",
        language: "en",
        style: "Painted forest fantasy",
      } as never,
      [
        {
          name: "Alya",
          identity: "Archivist",
          appearance: "Dark braid",
          profile: {
            outfit: "linen coat",
            states: [{ storyId: UUID_1, outfit: "rain-soaked cloak" }],
          },
        },
      ],
      {
        name: "Emerald Gate",
        description: "Moss-covered stone arch",
        details: { weather: "mist" },
      },
      [
        {
          id: "prop-1",
          title: "Lantern Sword",
          description: "Bronze blade",
          details: { condition: "pristine" },
        },
      ],
    );

    expect(prompt).toContain("Draws the lantern sword");
    expect(prompt).toContain("Alya");
    expect(prompt).toContain("rain-soaked cloak");
    expect(prompt).toContain("Emerald Gate");
    expect(prompt).toContain("cracked");
  });
});
