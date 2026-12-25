import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { mockSubscriptions, plans } from "@/db/schema";
import { createCharacter, createLocation, listReferences } from "@/modules/story/references";
import { updateCharacterPersona } from "@/modules/story/relationships";
import { characterInput, locationInput } from "@/modules/story/schemas";
import { buildCreativeConfigFromPreset, normalizeCreativeConfig } from "@/modules/universe/creative-config";
import { universeInput } from "@/modules/universe/schemas";
import { createUniverse, getUniverse, updateUniverse } from "@/modules/universe/service";
import { saveTemplateInput } from "@/modules/universe/template-contracts";
import { saveUniverseAsTemplate } from "@/modules/universe/templates";
import { recordInput } from "@/modules/world/contracts";
import { updatePlaceProfile } from "@/modules/world/places";
import { createWorldRecord, listWorldRecords, updateWorldRecordProfile } from "@/modules/world/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("multi-genre universe creative_config & custom taxonomies persistence", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("persists multi-genre creativeConfig, custom Spektrum Kepribadian, custom world categories, custom place types, and template cloning", async () => {
    const { account } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 60_000),
    });

    const docConfig = buildCreativeConfigFromPreset("documentary", "en");
    const created = await createUniverse(account.id, universeInput.parse({
      name: "City Transit Stories",
      genre: "Documentary",
      description: "Commuter stories across night buses.",
      projectLanguage: "en",
      creativeConfig: docConfig,
    }));

    const loaded = await getUniverse(account.id, created.id);
    expect(normalizeCreativeConfig(loaded.creativeConfig).themePreset).toBe("documentary");
    expect(normalizeCreativeConfig(loaded.creativeConfig).characterFieldOverrides.hideSpecies).toBe(true);

    // Update universe with custom Spektrum Kepribadian axis & custom world category
    await updateUniverse(account.id, created.id, {
      revision: loaded.revision,
      creativeConfig: {
        ...docConfig,
        worldCategories: [
          ...docConfig.worldCategories,
          { slug: "transit-fleet", label: "Transit Fleet", description: "Bus lines", sections: [{ key: "route", label: "Route Map" }] },
        ],
        personaSpectrumAxes: [
          { id: "candid_guarded", leftLabel: "Candid", rightLabel: "Guarded", defaultValue: 50 },
          { id: "optimist_realist", leftLabel: "Optimist", rightLabel: "Realist", defaultValue: 65 },
        ],
      },
    });

    // Create character and save custom Spektrum Kepribadian + custom fields + custom trait groups
    const ch = await createCharacter(account.id, created.id, characterInput.parse({
      name: "Budi Santoso",
      identity: "Night shift bus driver",
      appearance: "Blue uniform jacket",
      profile: {},
    }));
    await updateCharacterPersona(account.id, ch.id, {
      revision: 1,
      persona: {
        archetype: "Everyday Observer",
        customSpectrum: [
          { id: "candid_guarded", leftLabel: "Candid", rightLabel: "Guarded", value: 20 },
          { id: "calm_urgent", leftLabel: "Calm", rightLabel: "Urgent", value: 15 },
        ],
        customFields: [{ id: "occupation", label: "Occupation", value: "Night Bus Driver" }],
        customTraitGroups: [{ id: "routes", label: "Favorite Stops", items: ["Kota Tua", "Blok M"] }],
      },
    });

    // Create custom world category record with customSections
    const rec = await createWorldRecord(account.id, created.id, recordInput.parse({
      kind: "transit-fleet",
      title: "Corridor 1 Night Express",
      description: "24-hour bus rapid transit line.",
    }));
    await updateWorldRecordProfile(account.id, rec.id, {
      revision: 1,
      profile: {
        overview: "Connects central Jakarta depots overnight.",
        customSections: [{ id: "route", title: "Route Map", value: "Blok M to Kota" }],
      },
    });

    // Create place with custom placeType + customFields
    const loc = await createLocation(account.id, created.id, locationInput.parse({
      name: "Harmoni Bus Depot",
      description: "Central maintenance yard.",
    }));
    await updatePlaceProfile(account.id, loc.id, {
      revision: 1,
      profile: {
        placeType: "depot-hub",
        summary: "Quiet concrete yard at 3 AM.",
        customFields: [{ id: "capacity", label: "Bus Capacity", value: "48 vehicles" }],
      },
    });

    const refs = await listReferences(account.id, created.id);
    const savedChar = refs.characters.find((c) => c.id === ch.id)!;
    expect(savedChar.persona.customSpectrum).toHaveLength(2);
    expect(savedChar.persona.customFields[0].value).toBe("Night Bus Driver");
    const savedPlace = refs.locations.find((l) => l.id === loc.id)!;
    expect(savedPlace.placeProfile.placeType).toBe("depot-hub");
    expect(savedPlace.placeProfile.customFields[0].value).toBe("48 vehicles");

    const records = await listWorldRecords(account.id, created.id);
    const savedRec = records.find((r) => r.id === rec.id)!;
    expect(savedRec.kind).toBe("transit-fleet");
    expect(savedRec.profile.customSections[0].value).toBe("Blok M to Kota");

    // Save as template & instantiate -> verify creativeConfig & custom category survive cloning!
    const tpl = await saveUniverseAsTemplate(account.id, saveTemplateInput.parse({
      universeId: created.id,
      name: "Documentary Starter",
      category: "documentary",
      includeMedia: false,
    }));
    const cloned = await createUniverse(account.id, universeInput.parse({
      name: "Cloned Doc",
      projectLanguage: "en",
      templateId: tpl.id,
    }));
    const clonedUniverse = await getUniverse(account.id, cloned.id);
    const clonedCfg = normalizeCreativeConfig(clonedUniverse.creativeConfig);
    expect(clonedCfg.themePreset).toBe("documentary");
    expect(clonedCfg.worldCategories.some((c) => c.slug === "transit-fleet")).toBe(true);
    expect(clonedCfg.personaSpectrumAxes[0].leftLabel).toBe("Candid");
  });
});
