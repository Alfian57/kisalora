import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { locationConnections, mockSubscriptions, plans } from "@/db/schema";
import { approveLocation, createCharacter, createLocation, listReferences } from "@/modules/story/references";
import { createStory } from "@/modules/story/service";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { listEditorEpisodes } from "@/modules/timeline/episodes";
import { readTimeline, saveTimeline } from "@/modules/timeline/service";
import { createUniverse, deleteUniverse } from "@/modules/universe/service";
import { saveUniverseAsTemplate } from "@/modules/universe/templates";
import {
  createLocationConnection,
  deleteLocationConnection,
  listLocationConnections,
  savePlaceMapLayout,
  updateLocationConnection,
  updatePlaceProfile,
} from "@/modules/world/places";
import { createWorldRecord, listWorldRecords, updateWorldRecord, updateWorldRecordProfile } from "@/modules/world/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("places map, detailed world profiles, template cloning, and multi-episode editor", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function grantStarter(userId: string) {
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: userId,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });
  }

  it("supports places detail profiles, place-to-place connections, world record rich profiles, template cloning, and cascade cleanup", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    await grantStarter(owner.id);

    const elara = await createCharacter(owner.id, project.id, {
      name: "Elara",
      identity: "Arsiparis hutan",
      appearance: "",
      imageId: null,
      profile: {},
    });
    const ep1 = await createStory(owner.id, project.id, { title: "Episode 1", synopsis: "", season: 1, episode: 1 });

    const house = await createLocation(owner.id, project.id, {
      name: "Rumah Elara",
      description: "Pondok kayu di tepi hutan arsip.",
      imageId: null,
      details: {},
    });
    const castle = await createLocation(owner.id, project.id, {
      name: "Kastil Utara",
      description: "Benteng batu purba di puncak bukit.",
      imageId: null,
      details: {},
    });
    const foreignLoc = await createLocation(outsider.account.id, outsider.project.id, {
      name: "Kota Lain",
      description: "Di universe berbeda.",
      imageId: null,
      details: {},
    });

    // Approve location version — rich place profile must still be editable anytime!
    await approveLocation(owner.id, house.versionId, house.revision);
    const updatedHouse = await updatePlaceProfile(owner.id, house.id, {
      revision: 1,
      name: "Rumah Elara (Pondok Utara)",
      profile: {
        placeType: "residence",
        summary: "Rumah dua lantai penuh rak peta dan kompas tua.",
        atmosphere: "Aroma kayu pinus, lampu minyak hangat.",
        architecture: "Kayu ek dengan loteng observasi.",
        history: "Dibangun ayah angkat Elara 20 tahun lalu.",
        secrets: "Ada ruang bawah tanah di balik perapian.",
        tags: ["Kediaman", "Hutan"],
        linkedCharacterIds: [elara.id],
        linkedStoryIds: [ep1.id],
      },
    });
    expect(updatedHouse.placeRevision).toBe(2);
    expect(updatedHouse.placeProfile.placeType).toBe("residence");

    // Stale place revision conflict
    await expect(updatePlaceProfile(owner.id, house.id, {
      revision: 1,
      profile: updatedHouse.placeProfile,
    })).rejects.toMatchObject({ status: 409 });

    // Reject self-link & cross-universe place connections
    await expect(createLocationConnection(owner.id, project.id, {
      sourceLocationId: house.id,
      targetLocationId: house.id,
      label: "Diri sendiri",
      reverseLabel: "",
      category: "route",
      direction: "mutual",
      status: "open",
      travelTime: "",
      description: "",
      storyLinks: [],
    })).rejects.toMatchObject({ status: 422 });

    await expect(createLocationConnection(owner.id, project.id, {
      sourceLocationId: house.id,
      targetLocationId: foreignLoc.id,
      label: "Lintas universe",
      reverseLabel: "",
      category: "route",
      direction: "mutual",
      status: "open",
      travelTime: "",
      description: "",
      storyLinks: [],
    })).rejects.toMatchObject({ status: 422 });

    // Create & update place connection + save map layout
    const conn = await createLocationConnection(owner.id, project.id, {
      sourceLocationId: house.id,
      targetLocationId: castle.id,
      label: "Jalan Setapak Kabut",
      reverseLabel: "Turun ke Pondok",
      category: "route",
      direction: "mutual",
      status: "open",
      travelTime: "2 jam berjalan kaki",
      description: "Jalur berbatu yang melintasi jembatan gantung sebelum gerbang kastil.",
      storyLinks: [{ storyId: ep1.id, moment: "Elara menempuh jalur ini saat fajar." }],
    });
    expect(conn.revision).toBe(1);

    const updatedConn = await updateLocationConnection(owner.id, project.id, conn.id, {
      revision: 1,
      status: "restricted",
      travelTime: "3 jam saat berkabut",
    });
    expect(updatedConn.revision).toBe(2);
    expect(updatedConn.status).toBe("restricted");

    await savePlaceMapLayout(owner.id, project.id, {
      positions: [
        { locationId: house.id, x: 160, y: 200 },
        { locationId: castle.id, x: 540, y: 240 },
      ],
    });

    // Rich World Record profiles (organization & power system) editable even after approval
    const org = await createWorldRecord(owner.id, project.id, {
      kind: "organization",
      title: "Ordo Penjaga Arsip",
      description: "Perkumpulan rahasia penjaga naskah kuno.",
      referenceId: null,
      medium: "", palette: "", camera: "", mood: "", lighting: "", aspectRatio: "", constraints: "", chronology: "",
    });
    await createWorldRecord(owner.id, project.id, {
      kind: "power",
      title: "Resonansi Ambar",
      description: "Kemampuan membaca memori benda tua.",
      referenceId: null,
      medium: "", palette: "", camera: "", mood: "", lighting: "", aspectRatio: "", constraints: "", chronology: "",
    });
    const [orgRow] = (await listWorldRecords(owner.id, project.id)).filter((r) => r.kind === "organization");
    const [powerRow] = (await listWorldRecords(owner.id, project.id)).filter((r) => r.kind === "power");
    await updateWorldRecord(owner.id, orgRow!.id, { action: "approve", versionId: org.versionId });

    // Edit detailed profile on approved Organization record
    const savedOrgProfile = await updateWorldRecordProfile(owner.id, orgRow!.id, {
      revision: 1,
      profile: {
        overview: "Ordo yang menjaga keseimbangan catatan sejarah di seluruh wilayah utara.",
        tags: ["Rahasia", "Arsip"],
        sections: {
          purpose: "Mencegah penghapusan sejarah kerajaan.",
          structure: "Dewan Tujuh Pustakawan.",
          headquarters: "Sayap Timur Kastil Utara.",
        },
        secrets: "Pemimpin tertua mereka sebenarnya memalsukan satu bab kronik.",
        continuityNotes: "Anggota selalu membawa segel kuningan.",
        linkedCharacterIds: [elara.id],
        linkedLocationIds: [castle.id],
        linkedStoryIds: [ep1.id],
        relations: [{ recordId: powerRow!.id, label: "Menguasai", notes: "Hanya anggota tingkat tinggi yang boleh mempelajarinya." }],
      },
    });
    expect(savedOrgProfile.profileRevision).toBe(2);
    expect(savedOrgProfile.profile.sections.purpose).toBe("Mencegah penghapusan sejarah kerajaan.");

    // Save as Project Template & clone into a brand new project — all places, connections & world profiles must remap cleanly!
    const template = await saveUniverseAsTemplate(owner.id, {
      universeId: project.id,
      name: "Worldbuilding Starter",
      description: "Lengkap dengan tempat & detail dunia",
      genre: "Fantasy",
      category: "worldbuilding",
      includeMedia: false,
    });
    const cloned = await createUniverse(owner.id, {
      name: "Proyek Kloning Dunia",
      description: "",
      genre: "Fantasy",
      projectLanguage: "id",
      template: "blank",
      templateId: template.id,
    });

    const clonedRefs = await listReferences(owner.id, cloned.id);
    const clonedHouse = clonedRefs.locations.find((l) => l.name === "Rumah Elara (Pondok Utara)")!;
    expect(clonedHouse.mapX).toBe(160);
    expect(clonedHouse.placeProfile.placeType).toBe("residence");
    expect(clonedHouse.placeProfile.linkedCharacterIds).toHaveLength(1);
    expect(clonedHouse.placeProfile.linkedCharacterIds[0]).not.toBe(elara.id);

    const clonedConns = await listLocationConnections(owner.id, cloned.id);
    expect(clonedConns).toHaveLength(1);
    expect(clonedConns[0]?.label).toBe("Jalan Setapak Kabut");
    expect(clonedConns[0]?.travelTime).toBe("3 jam saat berkabut");

    const clonedWorld = await listWorldRecords(owner.id, cloned.id);
    const clonedOrg = clonedWorld.find((r) => r.kind === "organization")!;
    expect(clonedOrg.profile.sections.headquarters).toBe("Sayap Timur Kastil Utara.");
    expect(clonedOrg.profile.relations).toHaveLength(1);
    expect(clonedOrg.profile.relations[0]?.recordId).not.toBe(powerRow!.id);

    // Delete single connection + cascade delete on universe removal
    await deleteLocationConnection(owner.id, project.id, conn.id);
    expect(await listLocationConnections(owner.id, project.id)).toHaveLength(0);
    await deleteUniverse(owner.id, cloned.id);
    const remaining = await setup.db.select().from(locationConnections)
      .where(eq(locationConnections.universeId, cloned.id));
    expect(remaining).toHaveLength(0);
  });

  it("maintains independent timelines per episode and reports accurate episode summaries for switching in the Editor", async () => {
    const { account: owner, project } = await fixture(setup.db);
    await grantStarter(owner.id);

    const ep1 = await createStory(owner.id, project.id, { title: "Episode 1: Awal", synopsis: "", season: 1, episode: 1 });
    const ep2 = await createStory(owner.id, project.id, { title: "Episode 2: Kastil", synopsis: "", season: 1, episode: 2 });

    // Work partially on Episode 1
    const comp1 = emptyComposition();
    comp1.clips = [
      { ...createClip("T1", 0, 4000, null, "Judul Episode 1"), text: "Judul Episode 1" },
      { ...createClip("C1", 4000, 3000, null, "Dialog Ep 1"), text: "Dialog Ep 1" },
    ];
    await saveTimeline(owner.id, ep1.id, { revision: 0, composition: comp1 });

    // Switch to Episode 2 and work on it separately
    const comp2 = emptyComposition();
    comp2.clips = [
      { ...createClip("T1", 0, 5000, null, "Judul Episode 2"), text: "Judul Episode 2" },
    ];
    await saveTimeline(owner.id, ep2.id, { revision: 0, composition: comp2 });

    // Verify listEditorEpisodes returns accurate per-episode stats
    const episodes = await listEditorEpisodes(owner.id, project.id);
    expect(episodes).toHaveLength(2);
    expect(episodes[0]).toMatchObject({ id: ep1.id, clipCount: 2, durationMs: 7000, hasTimeline: true, revision: 1 });
    expect(episodes[1]).toMatchObject({ id: ep2.id, clipCount: 1, durationMs: 5000, hasTimeline: true, revision: 1 });

    // Switch back to Episode 1 — timeline is untouched and independent
    const readEp1 = await readTimeline(owner.id, ep1.id);
    expect(readEp1.composition.clips).toHaveLength(2);
    expect(readEp1.composition.clips[0]?.text).toBe("Judul Episode 1");
  });
});
