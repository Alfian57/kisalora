import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { characters, entityHistory, locations, mockSubscriptions, plans, storedImages } from "@/db/schema";
import { approveImage, organizeAsset } from "@/modules/asset/service";
import {
  listEntityHistory,
  restoreLocationHistory,
  restoreStoryHistory,
  restoreTimelineHistory,
  restoreWorldRecordHistory,
  type LocationHistorySnapshot,
  type StoryHistorySnapshot,
  type TimelineHistorySnapshot,
  type WorldRecordHistorySnapshot,
} from "@/modules/history/entity-history";
import {
  restoreAssetHistory,
  restorePlaceMapHistory,
  restoreRelationshipMapHistory,
  type AssetHistorySnapshot,
  type PlaceMapHistorySnapshot,
  type RelationshipMapHistorySnapshot,
} from "@/modules/history/graph-asset-history";
import { createCharacter, createLocation, editCharacterDraft, editLocationDraft, listReferences } from "@/modules/story/references";
import { listCharacterHistory, restoreCharacterHistory } from "@/modules/story/character-history";
import {
  createCharacterRelationship,
  deleteCharacterRelationship,
  listCharacterRelationships,
  saveRelationshipGraphLayout,
  updateCharacterRelationship,
} from "@/modules/story/relationships";
import { editStory } from "@/modules/story/editing";
import { createStory } from "@/modules/story/service";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { readTimeline, saveTimeline } from "@/modules/timeline/service";
import { recordInput } from "@/modules/world/contracts";
import { normalizePlaceProfile } from "@/modules/world/place-contracts";
import {
  createLocationConnection,
  deleteLocationConnection,
  listLocationConnections,
  savePlaceMapLayout,
  updateLocationConnection,
  updatePlaceProfile,
} from "@/modules/world/places";
import { createWorldRecord, listWorldRecords, updateWorldRecord, updateWorldRecordProfile } from "@/modules/world/service";
import { normalizeWorldProfile } from "@/modules/world/world-profile";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("entity history recording, listing, and restore across studio features", () => {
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

  it("records baseline + mutations and restores relationship_map and place_map history", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    await grantStarter(owner.id);

    const elara = await createCharacter(owner.id, project.id, {
      name: "Elara",
      label: "",
      identity: "Archivist",
      appearance: "",
      imageId: null,
      profile: {},
    });
    const kaelen = await createCharacter(owner.id, project.id, {
      name: "Kaelen",
      label: "",
      identity: "Rival",
      appearance: "",
      imageId: null,
      profile: {},
    });

    // Create -> edit -> layout -> delete relationship
    const rel = await createCharacterRelationship(owner.id, project.id, {
      sourceCharacterId: elara.id,
      targetCharacterId: kaelen.id,
      label: "Mentor",
      reverseLabel: "Student",
      category: "mentor",
      direction: "mutual",
      status: "active",
      strength: 4,
      description: "First version",
      storyLinks: [],
    });
    await updateCharacterRelationship(owner.id, project.id, rel.id, {
      revision: rel.revision,
      label: "Rival",
      category: "rival",
      description: "Changed to rival",
    });
    await saveRelationshipGraphLayout(owner.id, project.id, {
      positions: [
        { characterId: elara.id, x: 120, y: 180 },
        { characterId: kaelen.id, x: 460, y: 260 },
      ],
    });
    await deleteCharacterRelationship(owner.id, project.id, rel.id);

    const relHistory = await listEntityHistory<RelationshipMapHistorySnapshot>(
      owner.id,
      "relationship_map",
      project.id,
    );
    expect(relHistory.length).toBeGreaterThanOrEqual(5);
    expect(relHistory[0].changeType).toBe("relationship_deleted");
    expect(relHistory[0].snapshot.relationships).toHaveLength(0);

    // Outsider cannot read history
    await expect(
      listEntityHistory<RelationshipMapHistorySnapshot>(outsider.account.id, "relationship_map", project.id),
    ).rejects.toThrow();

    // Restore back to the "relationship_edited" version (before deletion)
    const editedSnap = relHistory.find((entry) => entry.changeType === "relationship_edited");
    expect(editedSnap).toBeDefined();
    const restoredRel = await restoreRelationshipMapHistory(owner.id, project.id, editedSnap!.id);
    expect(restoredRel.relationships).toHaveLength(1);
    expect(restoredRel.relationships[0].label).toBe("Rival");

    const liveRels = await listCharacterRelationships(owner.id, project.id);
    expect(liveRels).toHaveLength(1);
    expect(liveRels[0].label).toBe("Rival");

    // Verify layout snapshot also restores coordinates
    const layoutSnap = relHistory.find((entry) => entry.changeType === "layout_saved");
    expect(layoutSnap).toBeDefined();
    await restoreRelationshipMapHistory(owner.id, project.id, layoutSnap!.id);
    const [elaraRow] = await setup.db.select({ graphX: characters.graphX, graphY: characters.graphY })
      .from(characters)
      .where(eq(characters.id, elara.id));
    expect(elaraRow.graphX).toBe(120);
    expect(elaraRow.graphY).toBe(180);

    // Places map: connections + layout + location profile history
    const archive = await createLocation(owner.id, project.id, {
      name: "Verdant Archive",
      description: "Ancient library",
      imageId: null,
      details: {},
    });
    const spire = await createLocation(owner.id, project.id, {
      name: "Glass Spire",
      description: "Observatory tower",
      imageId: null,
      details: {},
    });

    const conn = await createLocationConnection(owner.id, project.id, {
      sourceLocationId: archive.id,
      targetLocationId: spire.id,
      label: "Root Tunnel",
      reverseLabel: "",
      category: "secret",
      direction: "oneWay",
      status: "hidden",
      travelTime: "15 min",
      description: "Secret passage",
      storyLinks: [],
    });
    await updateLocationConnection(owner.id, project.id, conn.id, {
      revision: conn.revision,
      label: "Lantern Road",
      category: "route",
    });
    await savePlaceMapLayout(owner.id, project.id, {
      positions: [
        { locationId: archive.id, x: 200, y: 150 },
        { locationId: spire.id, x: 540, y: 310 },
      ],
    });
    await deleteLocationConnection(owner.id, project.id, conn.id);

    const placeMapHistory = await listEntityHistory<PlaceMapHistorySnapshot>(owner.id, "place_map", project.id);
    expect(placeMapHistory.length).toBeGreaterThanOrEqual(5);
    expect(placeMapHistory[0].changeType).toBe("connection_deleted");

    const connLayoutSnap = placeMapHistory.find((entry) => entry.changeType === "layout_saved");
    expect(connLayoutSnap).toBeDefined();
    const restoredMap = await restorePlaceMapHistory(owner.id, project.id, connLayoutSnap!.id);
    expect(restoredMap.connections).toHaveLength(1);
    expect(restoredMap.connections[0].label).toBe("Lantern Road");

    const liveConns = await listLocationConnections(owner.id, project.id);
    expect(liveConns).toHaveLength(1);
    const [archiveRow] = await setup.db.select({ mapX: locations.mapX, mapY: locations.mapY })
      .from(locations)
      .where(eq(locations.id, archive.id));
    expect(archiveRow.mapX).toBe(200);
    expect(archiveRow.mapY).toBe(150);

    // Location detail profile history & restore
    const [locBefore] = await setup.db.select({ placeRevision: locations.placeRevision })
      .from(locations)
      .where(eq(locations.id, archive.id));
    await updatePlaceProfile(owner.id, archive.id, {
      revision: locBefore.placeRevision,
      name: "Verdant Archive Reborn",
      profile: normalizePlaceProfile({ summary: "Updated summary" }),
    });
    const locHistory = await listEntityHistory<LocationHistorySnapshot>(owner.id, "location", archive.id);
    expect(locHistory.length).toBeGreaterThanOrEqual(2);
    const initialLoc = locHistory[locHistory.length - 1];
    await restoreLocationHistory(owner.id, archive.id, initialLoc.id);
    const [locRestored] = await setup.db.select({ name: locations.name })
      .from(locations)
      .where(eq(locations.id, archive.id));
    expect(locRestored.name).toBe("Verdant Archive");
  });

  it("records and restores asset, world_record, story, and timeline history", async () => {
    const { account: owner, project } = await fixture(setup.db);
    await grantStarter(owner.id);

    // Asset history (insert ready stored image, organize, approve, archive, restore)
    const [asset] = await setup.db
      .insert(storedImages)
      .values({
        ownerUserId: owner.id,
        universeId: project.id,
        assetType: "image",
        renderSource: "upload",
        originalName: "forest.png",
        title: "Forest Concept",
        folder: "Environment",
        tags: ["forest"],
        mime: "image/png",
        bytes: 1024,
        sha256: "a".repeat(64),
        width: 512,
        height: 512,
        readyAt: new Date(),
      })
      .returning();

    await organizeAsset(owner.id, asset.id, {
      title: "Forest Concept v2",
      folder: "Locations",
      tags: ["forest", "night"],
    });
    await approveImage(owner.id, asset.id);
    await organizeAsset(owner.id, asset.id, { archived: true });

    const assetHist = await listEntityHistory<AssetHistorySnapshot>(owner.id, "asset", asset.id);
    expect(assetHist.length).toBeGreaterThanOrEqual(4);
    expect(assetHist[0].changeType).toBe("archived");
    expect(assetHist[0].snapshot.archived).toBe(true);

    const editedAssetSnap = assetHist.find((e) => e.changeType === "edited");
    expect(editedAssetSnap).toBeDefined();
    await restoreAssetHistory(owner.id, asset.id, editedAssetSnap!.id);

    const [restoredAsset] = await setup.db.select().from(storedImages).where(eq(storedImages.id, asset.id));
    expect(restoredAsset.title).toBe("Forest Concept v2");
    expect(restoredAsset.folder).toBe("Locations");
    expect(restoredAsset.archivedAt).toBeNull();

    // World record history & restore
    const record = await createWorldRecord(owner.id, project.id, recordInput.parse({
      kind: "organization",
      title: "Gilded Ledger",
      description: "Mapmakers guild",
    }));
    await updateWorldRecordProfile(owner.id, record.id, {
      revision: 1,
      profile: normalizeWorldProfile({ overview: "Updated faction overview" }, "organization"),
    });
    const worldHist = await listEntityHistory<WorldRecordHistorySnapshot>(owner.id, "world_record", record.id);
    expect(worldHist.length).toBeGreaterThanOrEqual(2);
    await restoreWorldRecordHistory(owner.id, record.id, worldHist[worldHist.length - 1].id);
    const recordsAfter = await listWorldRecords(owner.id, project.id);
    expect(recordsAfter[0].profile.overview).toBe("");

    // Story & Timeline history & restore
    const story = await createStory(owner.id, project.id, {
      title: "Pilot Episode",
      synopsis: "Initial synopsis",
      season: 1,
      episode: 1,
    });
    await editStory(owner.id, story.id, {
      revision: story.revision,
      title: "Pilot Episode Revised",
      synopsis: "New synopsis",
    });
    const storyHist = await listEntityHistory<StoryHistorySnapshot>(owner.id, "story", story.id);
    expect(storyHist.length).toBeGreaterThanOrEqual(2);
    await restoreStoryHistory(owner.id, story.id, storyHist[storyHist.length - 1].id);

    const initialTimeline = await readTimeline(owner.id, story.id);
    const comp1 = emptyComposition();
    comp1.clips.push(createClip("V1", 0, 3000, asset.id));
    const saved1 = await saveTimeline(owner.id, story.id, {
      revision: initialTimeline.revision,
      composition: comp1,
    });
    // Backdate the first timeline snapshot beyond the 30s coalesce window so the second edit records a new entry
    await setup.db
      .update(entityHistory)
      .set({ createdAt: new Date(Date.now() - 60_000) })
      .where(and(eq(entityHistory.entityType, "timeline"), eq(entityHistory.entityId, story.id)));
    const comp2 = emptyComposition();
    await saveTimeline(owner.id, story.id, {
      revision: saved1.revision,
      composition: comp2,
    });
    const timelineHist = await listEntityHistory<TimelineHistorySnapshot>(owner.id, "timeline", story.id);
    expect(timelineHist.length).toBeGreaterThanOrEqual(2);
    const withClipSnap = timelineHist.find((e) => e.snapshot.clipCount === 1);
    expect(withClipSnap).toBeDefined();
    const restoredTimeline = await restoreTimelineHistory(owner.id, story.id, withClipSnap!.id);
    expect(restoredTimeline.composition.clips).toHaveLength(1);
  });

  it("saves, validates, and restores multi-image referenceImageIds across location, world record, and character", async () => {
    const { account: owner, project } = await fixture(setup.db);
    await grantStarter(owner.id);

    const makeImage = async (title: string, approved: boolean) => {
      const [row] = await setup.db
        .insert(storedImages)
        .values({
          ownerUserId: owner.id,
          universeId: project.id,
          assetType: "image",
          renderSource: "upload",
          originalName: `${title}.png`,
          title,
          mime: "image/png",
          bytes: 512,
          sha256: title.padEnd(64, "0").slice(0, 64),
          width: 256,
          height: 256,
          readyAt: new Date(),
          approvedAt: approved ? new Date() : null,
        })
        .returning();
      return row;
    };

    const img1 = await makeImage("ref-one", true);
    const img2 = await makeImage("ref-two", true);
    const unapproved = await makeImage("ref-unapproved", false);

    // Reject unapproved image in referenceImageIds
    await expect(createLocation(owner.id, project.id, {
      name: "Bad Place",
      description: "Invalid ref",
      imageId: img1.id,
      details: { referenceImageIds: [img1.id, unapproved.id] },
    })).rejects.toMatchObject({ status: 422 });

    await expect(createWorldRecord(owner.id, project.id, recordInput.parse({
      kind: "style",
      title: "Bad Style",
      description: "Invalid ref",
      referenceId: img1.id,
      referenceImageIds: [img1.id, unapproved.id],
    }))).rejects.toMatchObject({ status: 422 });

    await expect(createCharacter(owner.id, project.id, {
      name: "Bad Hero",
      label: "",
      identity: "Scout",
      appearance: "",
      imageId: img1.id,
      profile: { referenceImageIds: [img1.id, unapproved.id] },
    })).rejects.toMatchObject({ status: 422 });

    // Save 2 approved reference images on Location, WorldRecord, and Character
    const loc = await createLocation(owner.id, project.id, {
      name: "Multi Ref Place",
      description: "Initial desc",
      imageId: null,
      details: { referenceImageIds: [img1.id, img2.id] },
    });
    const worldRec = await createWorldRecord(owner.id, project.id, recordInput.parse({
      kind: "style",
      title: "Multi Ref Style",
      description: "Initial style",
      referenceId: null,
      referenceImageIds: [img1.id, img2.id],
    }));
    const hero = await createCharacter(owner.id, project.id, {
      name: "Multi Ref Hero",
      label: "",
      identity: "Archivist",
      appearance: "",
      imageId: null,
      profile: { referenceImageIds: [img1.id, img2.id] },
    });

    const refsBefore = await listReferences(owner.id, project.id);
    const savedLoc = refsBefore.locations.find((item) => item.id === loc.id)!;
    const savedChar = refsBefore.characters.find((item) => item.id === hero.id)!;
    expect(savedLoc.imageId).toBe(img1.id);
    expect(savedLoc.details.referenceImageIds).toEqual([img1.id, img2.id]);
    expect(savedChar.imageId).toBe(img1.id);
    expect(savedChar.profile.referenceImageIds).toEqual([img1.id, img2.id]);

    const worldBefore = (await listWorldRecords(owner.id, project.id)).find((item) => item.id === worldRec.id)!;
    expect(worldBefore.versions[0].referenceId).toBe(img1.id);
    expect(worldBefore.versions[0].details.referenceImageIds).toEqual([img1.id, img2.id]);

    // Clear images via edit, then archive img1 and restore initial snapshot -> img2 becomes primary & only ref
    await editLocationDraft(owner.id, savedLoc.versionId, {
      revision: savedLoc.revision,
      description: "Cleared refs",
      imageId: null,
      details: { referenceImageIds: [] },
    });
    await updateWorldRecord(owner.id, worldRec.id, {
      action: "edit",
      versionId: worldBefore.versions[0].id,
      revision: worldBefore.versions[0].revision,
      ...recordInput.parse({
        kind: "style",
        title: "Multi Ref Style",
        description: "Cleared refs",
        referenceId: null,
        referenceImageIds: [],
      }),
    });
    await editCharacterDraft(owner.id, savedChar.versionId, {
      revision: savedChar.revision,
      label: "",
      identity: "Archivist",
      appearance: "",
      imageId: null,
      profile: { referenceImageIds: [] },
    });

    await organizeAsset(owner.id, img1.id, { archived: true });

    const locHist = await listEntityHistory<LocationHistorySnapshot>(owner.id, "location", loc.id);
    await restoreLocationHistory(owner.id, loc.id, locHist[locHist.length - 1].id);
    const worldHist = await listEntityHistory<WorldRecordHistorySnapshot>(owner.id, "world_record", worldRec.id);
    await restoreWorldRecordHistory(owner.id, worldRec.id, worldHist[worldHist.length - 1].id);
    const charHist = await listCharacterHistory(owner.id, hero.id);
    await restoreCharacterHistory(owner.id, hero.id, charHist[charHist.length - 1].id);

    const refsAfter = await listReferences(owner.id, project.id);
    const restoredLoc = refsAfter.locations.find((item) => item.id === loc.id)!;
    const restoredChar = refsAfter.characters.find((item) => item.id === hero.id)!;
    const restoredWorld = (await listWorldRecords(owner.id, project.id)).find((item) => item.id === worldRec.id)!;

    expect(restoredLoc.imageId).toBe(img2.id);
    expect(restoredLoc.details.referenceImageIds).toEqual([img2.id]);
    expect(restoredWorld.versions[0].referenceId).toBe(img2.id);
    expect(restoredWorld.versions[0].details.referenceImageIds).toEqual([img2.id]);
    expect(restoredChar.imageId).toBe(img2.id);
    expect(restoredChar.profile.referenceImageIds).toEqual([img2.id]);
  });
});
