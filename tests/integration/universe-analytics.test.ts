import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { mockSubscriptions, plans, scenes } from "@/db/schema";
import { createCharacter, createLocation, listReferences } from "@/modules/story/references";
import { createCharacterRelationship, updateCharacterPersona } from "@/modules/story/relationships";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { editScene, editShot } from "@/modules/story/editing";
import { createDialogueLine } from "@/modules/story/dialogue";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { saveTimeline } from "@/modules/timeline/service";
import { getUniverseAnalytics } from "@/modules/universe/analytics";
import { createUniverse } from "@/modules/universe/service";
import { createLocationConnection, savePlaceMapLayout, updatePlaceProfile } from "@/modules/world/places";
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

describe("universe analytics aggregation with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("computes accurate KPIs, shot status breakdown, media bytes, episode durations, and worldbuilding depth", async () => {
    const { account: owner } = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: owner.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });

    const project = await createUniverse(owner.id, {
      name: "Analytics Test World",
      description: "Testing analytics",
      genre: "Fantasy",
      projectLanguage: "id",
      template: "verdant",
    });

    const refs = await listReferences(owner.id, project.id);
    const elara = refs.characters.find((c) => c.name === "Elara Vance")!;
    const forest = refs.locations[0]!;

    const lyra = await createCharacter(owner.id, project.id, {
      name: "Lyra",
      identity: "Scout",
      appearance: "",
      imageId: null,
      profile: {},
    });
    await updateCharacterPersona(owner.id, elara.id, {
      revision: 1,
      persona: {
        archetype: "Seeker",
        summary: "Curious archivist",
        motto: "",
        coreValues: [],
        strengths: [],
        flaws: [],
        quirks: [],
        motivations: "",
        goals: "",
        fears: "",
        internalConflict: "",
        greatestSecret: "",
        speechStyle: "",
        voiceTone: "",
        backstory: "",
        arcs: [],
      },
    });
    await createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: lyra.id,
      targetCharacterId: elara.id,
      label: "Scout",
      reverseLabel: "Archivist",
      category: "ally",
      direction: "mutual",
      status: "active",
      strength: 4,
      description: "",
      storyLinks: [],
    });

    const castle = await createLocation(owner.id, project.id, {
      name: "Kastil Utara",
      description: "Benteng tua",
      imageId: null,
      details: {},
    });
    await updatePlaceProfile(owner.id, castle.id, {
      revision: 1,
      profile: {
        placeType: "castle",
        summary: "Benteng batu utara",
        atmosphere: "",
        architecture: "",
        history: "",
        secrets: "",
        tags: [],
        linkedCharacterIds: [],
        linkedStoryIds: [],
      },
    });
    await savePlaceMapLayout(owner.id, project.id, {
      positions: [{ locationId: castle.id, x: 300, y: 200 }],
    });
    await createLocationConnection(owner.id, project.id, {
      sourceLocationId: forest.id,
      targetLocationId: castle.id,
      label: "Jalan Utara",
      reverseLabel: "",
      category: "route",
      direction: "mutual",
      status: "open",
      travelTime: "1 hari",
      description: "",
      storyLinks: [],
    });

    await createWorldRecord(owner.id, project.id, {
      kind: "power",
      title: "Sihir Arsip",
      description: "Kekuatan membaca masa lalu",
      referenceId: null,
      medium: "", palette: "", camera: "", mood: "", lighting: "", aspectRatio: "", constraints: "", chronology: "",
    });
    const worldList = await listWorldRecords(owner.id, project.id);
    const powerRec = worldList.find((r) => r.versions[0]?.title === "Sihir Arsip")!;
    await updateWorldRecordProfile(owner.id, powerRec.id, {
      revision: 1,
      profile: {
        overview: "Berasal dari resonansi batu ambar.",
        tags: [],
        sections: { origin: "Batu ambar purba" },
        secrets: "",
        continuityNotes: "",
        linkedCharacterIds: [],
        linkedLocationIds: [],
        linkedStoryIds: [],
        relations: [],
      },
    });

    const ep2 = await createStory(owner.id, project.id, { title: "Episode 2", synopsis: "", season: 1, episode: 2 });
    const sc2 = await createScene(owner.id, ep2.id, {
      title: "Gerbang",
      summary: "",
      locationVersionId: null,
    });
    await createShot(owner.id, sc2.id, {
      title: "Shot 1",
      action: "Masuk gerbang",
      camera: "",
      durationMs: 4000,
      characterVersionId: null,
      production: { status: "inProgress" },
    });
    const comp2 = emptyComposition();
    comp2.clips = [{ ...createClip("T1", 0, 6000, null, "Ep 2"), text: "Ep 2" }];
    await saveTimeline(owner.id, ep2.id, { revision: 0, composition: comp2 });

    // Non-member cannot read analytics
    await expect(getUniverseAnalytics(outsider.account.id, project.id)).rejects.toMatchObject({ status: 404 });

    const analytics = await getUniverseAnalytics(owner.id, project.id);
    expect(analytics.plan).toBe("starter");
    expect(analytics.totals).toMatchObject({
      characters: 4,
      charactersWithPersona: 3,
      approvedCharacters: 4,
      characterRelationships: 4,
      places: 4,
      placesWithDetails: 4,
      placesOnMap: 4,
      placeConnections: 3,
      worldRecords: 6,
      worldRecordsWithDetails: 6,
      stories: 2,
      scenes: 4,
      shots: 9,
      approvedShots: 8,
      dialogues: 3,
      storyboardMs: 51_000,
    });
    expect(analytics.shotByStatus).toMatchObject({ approved: 8, inProgress: 1, draft: 0 });
    expect(analytics.worldByKind.prop).toBe(1);
    expect(analytics.worldByKind.power).toBe(2);
    expect(analytics.media.totalCount).toBe(53);
    expect(analytics.media.byType.image.count).toBe(43);
    expect(analytics.media.byType.video.count).toBe(8);
    expect(analytics.media.byType.audio.count).toBe(2);
    expect(analytics.media.totalBytes).toBeGreaterThan(0);
    expect(analytics.episodes).toHaveLength(2);
    expect(analytics.episodes[1]).toMatchObject({
      id: ep2.id,
      shots: 1,
      approvedShots: 0,
      storyboardMs: 4000,
      timelineClips: 1,
      timelineMs: 6000,
    });

    // B-39: soft-deleted shots and scenes must exclude their dialogue lines from totals.dialogues
    const dialogueShot = await createShot(owner.id, sc2.id, {
      title: "Spoken Shot",
      action: "Speaks once",
      camera: "close",
      durationMs: 4000,
      characterVersionId: null,
    });
    await createDialogueLine(owner.id, ep2.id, {
      shotId: dialogueShot.id,
      speaker: "Scout",
      text: "Temp line",
      spokenLanguage: "en",
      voiceProfileCode: "neutral",
      voiceProfileVersion: 1,
      audioId: null,
      startMs: 100,
      endMs: 1000,
    });
    const withLine = await getUniverseAnalytics(owner.id, project.id);
    expect(withLine.totals.dialogues).toBe(4);

    await editShot(owner.id, dialogueShot.id, { revision: dialogueShot.revision });
    const afterDeleteShot = await getUniverseAnalytics(owner.id, project.id);
    expect(afterDeleteShot.totals.dialogues).toBe(3);

    const sc3 = await createScene(owner.id, ep2.id, { title: "Deleted Scene", summary: "", locationVersionId: null });
    const sc3Shot = await createShot(owner.id, sc3.id, {
      title: "Scene Shot",
      action: "Speaks in deleted scene",
      camera: "wide",
      durationMs: 4000,
      characterVersionId: null,
    });
    await createDialogueLine(owner.id, ep2.id, {
      shotId: sc3Shot.id,
      speaker: "Scout",
      text: "Gone with scene",
      spokenLanguage: "en",
      voiceProfileCode: "neutral",
      voiceProfileVersion: 1,
      audioId: null,
      startMs: 100,
      endMs: 1000,
    });
    const [freshSc3] = await setup.db.select({ revision: scenes.revision }).from(scenes).where(eq(scenes.id, sc3.id));
    await editScene(owner.id, sc3.id, { revision: freshSc3!.revision });
    const afterDeleteScene = await getUniverseAnalytics(owner.id, project.id);
    expect(afterDeleteScene.totals.dialogues).toBe(3);
  });
});
