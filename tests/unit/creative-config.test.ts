import { describe, expect, it } from "vitest";
import {
  THEME_STARTER_PACKS,
  buildCreativeConfigFromPreset,
  effectiveUniverseSpectrumAxes,
  getThemeStarterPack,
  normalizeCreativeConfig,
  sanitizeSlug,
} from "@/modules/universe/creative-config";
import { normalizeCharacterPersona } from "@/modules/story/persona";

describe("multi-genre universe creative_config & custom Spektrum Kepribadian", () => {
  it("provides 13 bilingual multi-genre starter packs beyond fantasy", () => {
    expect(THEME_STARTER_PACKS.length).toBe(13);
    const ids = new Set<string>(THEME_STARTER_PACKS.map((p) => p.id));
    for (const expected of ["modernDrama", "scifi", "documentary", "sliceOfLife", "horrorThriller", "comedy", "anime", "fantasy", "custom"]) {
      expect(ids.has(expected)).toBe(true);
    }
    for (const pack of THEME_STARTER_PACKS) {
      expect(pack.en.name.length).toBeGreaterThan(0);
      expect(pack.idCopy.name.length).toBeGreaterThan(0);
      expect(pack.en.personaSpectrumAxes.length).toBeGreaterThanOrEqual(3);
      expect(pack.idCopy.personaSpectrumAxes.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("builds localized genre presets and normalizes empty/partial creative_config safely", () => {
    const empty = normalizeCreativeConfig(null);
    expect(empty.themePreset).toBe("custom");
    expect(empty.accentColor).toBeNull();
    expect(effectiveUniverseSpectrumAxes(empty, "en")).toHaveLength(5);
    expect(effectiveUniverseSpectrumAxes(empty, "id")[1].leftLabel).toBe("Analitis");

    const documentary = buildCreativeConfigFromPreset("documentary", "en");
    expect(documentary.themePreset).toBe("documentary");
    expect(documentary.characterFieldOverrides.hideSpecies).toBe(true);
    expect(documentary.visualStyleDirective.toLowerCase()).not.toContain("fantasy");

    const docPack = getThemeStarterPack("documentary");
    expect(docPack).toBeDefined();
    expect(sanitizeSlug("Case File #1!")).toBe("case-file-1");
  });

  it("supports custom character Spektrum Kepribadian axes, custom fields, and custom trait groups", () => {
    const projectConfig = normalizeCreativeConfig({
      personaSpectrumAxes: [
        { id: "idealist_pragmatist", leftLabel: "Idealist", rightLabel: "Pragmatist", defaultValue: 50 },
        { id: "calm_volatile", leftLabel: "Calm", rightLabel: "Volatile", defaultValue: 40 },
      ],
    });
    expect(effectiveUniverseSpectrumAxes(projectConfig, "en").map((a) => a.id)).toEqual([
      "idealist_pragmatist",
      "calm_volatile",
    ]);

    const customPersona = normalizeCharacterPersona({
      customSpectrum: [
        { id: "skeptic_believer", leftLabel: "Skeptic", rightLabel: "Believer", value: 25 },
      ],
      customFields: [{ id: "occupation", label: "Occupation", value: "Investigative Journalist" }],
      customTraitGroups: [{ id: "hobbies", label: "Hobbies", items: ["Film photography", "Jazz"] }],
    });

    expect(customPersona.customSpectrum).toHaveLength(1);
    expect(customPersona.customSpectrum[0]).toMatchObject({
      id: "skeptic_believer",
      leftLabel: "Skeptic",
      rightLabel: "Believer",
      value: 25,
    });
    expect(customPersona.customFields[0].value).toBe("Investigative Journalist");
    expect(customPersona.customTraitGroups[0].items).toEqual(["Film photography", "Jazz"]);
  });
});
