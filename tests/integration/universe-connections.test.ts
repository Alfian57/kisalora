import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { approveCharacter, approveLocation, createCharacter, createLocation } from "@/modules/story/references";
import { createCharacterRelationship } from "@/modules/story/relationships";
import { characterInput, locationInput, sceneInput, shotInput, storyInput } from "@/modules/story/schemas";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { saveTimeline } from "@/modules/timeline/service";
import { getUniverseConnections } from "@/modules/universe/connections";
import { searchUniverseEntities } from "@/modules/universe/search";
import { recordInput } from "@/modules/world/contracts";
import { updatePlaceProfile } from "@/modules/world/places";
import { createWorldRecord, updateWorldRecordProfile } from "@/modules/world/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("cross-feature universe connections & Ctrl+K quick-jump search", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("computes bidirectional connections across characters, places, world codex, scenes, and timelines, and scopes search strictly to authorized users", async () => {
    const { account, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);

    const lead = await createCharacter(account.id, project.id, characterInput.parse({
      name: "Nadia Kusuma",
      identity: "Investigative reporter",
      appearance: "Trench coat",
      profile: {},
    }));
    const mentor = await createCharacter(account.id, project.id, characterInput.parse({
      name: "Raka Wijaya",
      identity: "Senior editor",
      appearance: "Round glasses",
      profile: {},
    }));
    await approveCharacter(account.id, lead.versionId);

    await createCharacterRelationship(account.id, project.id, {
      sourceCharacterId: lead.id,
      targetCharacterId: mentor.id,
      label: "Reports to",
      reverseLabel: "Mentors",
      category: "mentor",
      direction: "oneWay",
      status: "active",
      strength: 4,
      description: "Works together on the harbor investigation.",
      storyLinks: [],
    });

    const newsroom = await createLocation(account.id, project.id, locationInput.parse({
      name: "Merdeka Newsroom",
      description: "Bustling editorial floor.",
    }));
    await approveLocation(account.id, newsroom.versionId);
    await updatePlaceProfile(account.id, newsroom.id, {
      revision: 1,
      profile: {
        placeType: "office",
        summary: "Late-night news desk.",
        linkedCharacterIds: [lead.id],
      },
    });

    const dossier = await createWorldRecord(account.id, project.id, recordInput.parse({
      kind: "lore",
      title: "Harbor Shipping Ledger",
      description: "Key document uncovering the smuggling ring.",
    }));
    await updateWorldRecordProfile(account.id, dossier.id, {
      revision: 1,
      profile: {
        overview: "Audited shipping logs from Pier 4.",
        linkedCharacterIds: [lead.id],
        linkedLocationIds: [newsroom.id],
      },
    });

    const story = await createStory(account.id, project.id, storyInput.parse({
      title: "Episode 1: The Night Desk",
    }));
    const scene = await createScene(account.id, story.id, sceneInput.parse({
      title: "Late Editorial Review",
      summary: "Nadia reviews the ledger in the newsroom.",
      locationVersionId: newsroom.versionId,
    }));
    await createShot(account.id, scene.id, shotInput.parse({
      title: "Close-up on Ledger",
      action: "Nadia flips open the ledger.",
      durationMs: 3000,
      characterVersionId: lead.versionId,
    }));

    const comp = emptyComposition();
    comp.clips = [createClip("T1", 0, 3000, null, "The Night Desk")];
    await saveTimeline(account.id, story.id, { revision: 0, composition: comp });

    const path = `/en/studio/universes/${project.id}`;
    const index = await getUniverseConnections(account.id, project.id, path);

    // Bidirectional checks for Nadia
    expect(index.byCharacter[lead.id].characters.some((c) => c.id === mentor.id)).toBe(true);
    expect(index.byCharacter[lead.id].places.some((p) => p.id === newsroom.id)).toBe(true);
    expect(index.byCharacter[lead.id].worldRecords.some((w) => w.id === dossier.id)).toBe(true);
    expect(index.byCharacter[lead.id].stories.some((s) => s.id === scene.id)).toBe(true);

    // Bidirectional reverse checks for Raka, Newsroom, World Codex, Scene, and Story
    expect(index.byCharacter[mentor.id].characters.some((c) => c.id === lead.id)).toBe(true);
    expect(index.byPlace[newsroom.id].characters.some((c) => c.id === lead.id)).toBe(true);
    expect(index.byPlace[newsroom.id].worldRecords.some((w) => w.id === dossier.id)).toBe(true);
    expect(index.byWorldRecord[dossier.id].places.some((p) => p.id === newsroom.id)).toBe(true);
    expect(index.byScene[scene.id].location?.id).toBe(newsroom.id);
    expect(index.byScene[scene.id].cast.some((c) => c.id === lead.id)).toBe(true);
    expect(index.byStory[story.id].timelineClipCount).toBe(1);

    // Quick-jump search finds entities across categories and denies outsiders with 404
    const hit = await searchUniverseEntities(account.id, project.id, "en", "Nadia");
    expect(hit.characters.some((c) => c.id === lead.id)).toBe(true);

    const placeHit = await searchUniverseEntities(account.id, project.id, "en", "Newsroom");
    expect(placeHit.places.some((p) => p.id === newsroom.id)).toBe(true);

    await expect(searchUniverseEntities(outsider.account.id, project.id, "en", "Nadia")).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
  });
});
