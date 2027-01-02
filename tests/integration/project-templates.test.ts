import { randomUUID } from "node:crypto";
import { access, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  auditLogs, mockSubscriptions, plans, shots, storedImages, user, worldRecords, worldRecordVersions,
} from "@/db/schema";
import { listAssets } from "@/modules/asset/service";
import { assetFiles } from "@/modules/asset/storage";
import { createCharacter, listReferences } from "@/modules/story/references";
import {
  createCharacterRelationship,
  listCharacterRelationships,
  saveRelationshipGraphLayout,
  updateCharacterPersona,
} from "@/modules/story/relationships";
import { editShot } from "@/modules/story/editing";
import { listStories, readStoryboard } from "@/modules/story/service";
import { readTimeline } from "@/modules/timeline/service";
import { createUniverse, deleteUniverse } from "@/modules/universe/service";
import {
  createGlobalTemplate,
  deleteGlobalTemplate,
  deletePersonalTemplate,
  listAvailableTemplates,
  saveUniverseAsTemplate,
  updateGlobalTemplate,
  updatePersonalTemplate,
} from "@/modules/universe/templates";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("project templates (personal studio & admin global) with PostgreSQL", () => {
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

  it("snapshots a full project (persona, relationships, timeline, media), survives source deletion, clones cleanly, and enforces isolation", async () => {
    const { account: owner } = await fixture(setup.db);
    const other = await fixture(setup.db);
    await grantStarter(owner.id);
    await grantStarter(other.account.id);

    // Build rich source project from Verdant + custom character + persona + relationship + layout
    const source = await createUniverse(owner.id, {
      name: "Chronicles Source",
      description: "Source world",
      genre: "Fantasy",
      projectLanguage: "id",
      template: "verdant",
    });
    const sourceRefs = await listReferences(owner.id, source.id);
    const elara = sourceRefs.characters.find((c) => c.name === "Elara Vance")!;
    const sourceStories = await listStories(owner.id, source.id);
    const firstStory = sourceStories[0]!;

    const mentor = await createCharacter(owner.id, source.id, {
      name: "Oren",
      identity: "Penjaga arsip tua",
      appearance: "Jubah hijau gelap",
      imageId: null,
      profile: { role: "Mentor" },
    });

    await updateCharacterPersona(owner.id, elara.id, {
      revision: 1,
      persona: {
        archetype: "Pencari Kebenaran",
        summary: "Gigih menelusuri sejarah yang hilang.",
        motto: "Setiap jejak punya kisah.",
        coreValues: ["Keberanian"],
        strengths: ["Teliti"],
        flaws: ["Terlalu nekat"],
        quirks: ["Mengetuk liontin saat berpikir"],
        spectrum: {
          introvertExtrovert: 35,
          rationalEmotional: 45,
          cautiousImpulsive: 70,
          altruisticSelfish: 20,
          lawfulRebellious: 60,
        },
        motivations: "Mengungkap arsip terlarang.",
        goals: "Memetakan seluruh perpustakaan kuno.",
        fears: "Melupakan asal-usulnya.",
        internalConflict: "Kesetiaan vs rasa ingin tahu.",
        greatestSecret: "Pernah menyembunyikan halaman terakhir kitab.",
        speechStyle: "Tenang dan penuh jeda.",
        voiceTone: "Lembut namun tegas.",
        backstory: "Dibesarkan di pinggiran hutan arsip.",
        arcs: [{
          storyId: firstStory.id,
          startingState: "Ragu melangkah sendiri.",
          turningPoint: "Menemukan pintu batu bercahaya.",
          endingState: "Siap menghadapi rahasia besar.",
        }],
      },
    });

    await saveRelationshipGraphLayout(owner.id, source.id, {
      positions: [
        { characterId: elara.id, x: 140, y: 220 },
        { characterId: mentor.id, x: 480, y: 260 },
      ],
    });

    await createCharacterRelationship(owner.id, source.id, {
      sourceCharacterId: mentor.id,
      targetCharacterId: elara.id,
      label: "Ayah",
      reverseLabel: "Anak Angkat",
      category: "family",
      direction: "mutual",
      status: "active",
      strength: 5,
      description: "Bram adalah ayah angkat yang membimbing Elara sejak kecil.",
      storyLinks: [{ storyId: firstStory.id, moment: "Bram menitipkan kunci arsip." }],
    });

    // Save source project as a Personal Template
    const template = await saveUniverseAsTemplate(owner.id, {
      universeId: source.id,
      name: "Starter Fantasi Arsip",
      description: "Template lengkap dengan karakter, persona, hubungan, dan media.",
      genre: "Fantasy",
      category: "series",
      includeMedia: true,
    });
    expect(template.stats).toMatchObject({
      characters: 4,
      relationships: 4,
      locations: 3,
      worldRecords: 5,
      stories: 1,
      assets: 29,
    });

    // Update personal template metadata & check optimistic revision
    const renamed = await updatePersonalTemplate(owner.id, template.id, {
      revision: 1,
      name: "Starter Fantasi v2",
    });
    expect(renamed.revision).toBe(2);
    await expect(updatePersonalTemplate(owner.id, template.id, {
      revision: 1,
      name: "Stale",
    })).rejects.toMatchObject({ status: 409 });

    // Other user cannot see, edit, delete, or instantiate owner's personal template
    const otherList = await listAvailableTemplates(other.account.id);
    expect(otherList.personal.some((item) => item.id === template.id)).toBe(false);
    await expect(createUniverse(other.account.id, {
      name: "Stolen",
      description: "",
      genre: "",
      projectLanguage: "id",
      template: "blank",
      templateId: template.id,
    })).rejects.toMatchObject({ status: 404 });
    await expect(deletePersonalTemplate(other.account.id, template.id)).rejects.toMatchObject({ status: 404 });

    // Delete original source project — template must remain completely intact!
    await deleteUniverse(owner.id, source.id);

    // Instantiate a new project from the Personal Template
    const cloned = await createUniverse(owner.id, {
      name: "Proyek Baru dari Template",
      description: "Hasil kloning",
      genre: "Fantasy",
      projectLanguage: "id",
      template: "blank",
      templateId: template.id,
    });
    expect(cloned.coverAssetId).not.toBeNull();

    const clonedRefs = await listReferences(owner.id, cloned.id);
    expect(clonedRefs.characters).toHaveLength(4);
    const clonedElara = clonedRefs.characters.find((c) => c.name === "Elara Vance")!;
    const clonedOren = clonedRefs.characters.find((c) => c.name === "Oren")!;
    expect(clonedElara.id).not.toBe(elara.id);
    expect(clonedElara.graphX).toBe(140);
    expect(clonedElara.persona.archetype).toBe("Pencari Kebenaran");
    expect(clonedElara.persona.arcs).toHaveLength(1);

    const clonedStories = await listStories(owner.id, cloned.id);
    expect(clonedStories).toHaveLength(1);
    expect(clonedElara.persona.arcs[0]?.storyId).toBe(clonedStories[0]?.id);

    const clonedRels = await listCharacterRelationships(owner.id, cloned.id);
    expect(clonedRels).toHaveLength(4);
    const familyRel = clonedRels.find((r) => r.label === "Ayah")!;
    expect(familyRel).toMatchObject({
      sourceCharacterId: clonedOren.id,
      targetCharacterId: clonedElara.id,
      label: "Ayah",
      reverseLabel: "Anak Angkat",
      category: "family",
      strength: 5,
    });
    expect(familyRel.storyLinks[0]?.storyId).toBe(clonedStories[0]?.id);

    const clonedTimeline = await readTimeline(owner.id, clonedStories[0]!.id);
    expect(clonedTimeline.composition.clips.length).toBeGreaterThanOrEqual(18);

    // Verify physical copied media files exist on disk under the new project
    const clonedAssets = await listAssets(owner.id, cloned.id);
    expect(clonedAssets).toHaveLength(29);
    for (const asset of clonedAssets) {
      const files = await assetFiles(owner.id, cloned.id, asset.assetType, asset.id, false);
      await expect(access(files.original)).resolves.toBeUndefined();
    }

    // Delete personal template cleanly
    await deletePersonalTemplate(owner.id, template.id);
    const afterDelete = await listAvailableTemplates(owner.id);
    expect(afterDelete.personal.some((item) => item.id === template.id)).toBe(false);
  });

  it("supports admin global templates (draft -> publish -> user instantiation -> audit) and enforces plan count limits", async () => {
    const [admin] = await setup.db.insert(user).values({
      name: "Admin",
      email: "admin-templates@example.test",
      emailVerified: true,
      role: "admin",
    }).returning({ id: user.id });

    const { account: creator, project: initialProject } = await fixture(setup.db);
    await deleteUniverse(creator.id, initialProject.id);

    // Admin creates a draft global template with 2 characters, 1 location, 1 story
    const draftGlobal = await createGlobalTemplate(admin.id, {
      source: "custom",
      name: "Starter Sci-Fi Resmi",
      description: "Paket awal serial sci-fi",
      genre: "Sci-Fi",
      projectLanguage: "en",
      category: "series",
      published: false,
      characters: [
        { name: "Nova", identity: "Pilot ekspedisi", role: "Lead", archetype: "Explorer" },
        { name: "Orion", identity: "Navigator AI", role: "Support", archetype: "Sage" },
      ],
      locations: [{ name: "Orbital Dock 7", description: "Stasiun peluncuran luar angkasa" }],
      stories: [{ title: "Episode 1: Departure", synopsis: "Peluncuran pertama menuju nebula." }],
    });

    // Draft global template is hidden from regular users and cannot be instantiated yet
    const beforePublish = await listAvailableTemplates(creator.id);
    expect(beforePublish.global.some((item) => item.id === draftGlobal.id)).toBe(false);
    await expect(createUniverse(creator.id, {
      name: "Premature",
      description: "",
      genre: "",
      projectLanguage: "en",
      template: "blank",
      templateId: draftGlobal.id,
    })).rejects.toMatchObject({ status: 404 });

    // Publish global template
    const published = await updateGlobalTemplate(admin.id, draftGlobal.id, {
      revision: 1,
      published: true,
    });
    expect(published.published).toBe(true);
    const afterPublish = await listAvailableTemplates(creator.id);
    expect(afterPublish.global.some((item) => item.id === draftGlobal.id)).toBe(true);

    // Explorer user creates a project from the published global template
    const created = await createUniverse(creator.id, {
      name: "My Sci-Fi Universe",
      description: "",
      genre: "Sci-Fi",
      projectLanguage: "en",
      template: "blank",
      templateId: draftGlobal.id,
    });
    const refs = await listReferences(creator.id, created.id);
    expect(refs.characters).toHaveLength(2);
    expect(refs.locations).toHaveLength(1);
    const stories = await listStories(creator.id, created.id);
    expect(stories).toHaveLength(1);

    // Template exceeding Explorer's 5-character limit is rejected cleanly
    const oversized = await createGlobalTemplate(admin.id, {
      source: "custom",
      name: "Large Ensemble",
      description: "6 characters",
      genre: "Drama",
      projectLanguage: "en",
      category: "characterPack",
      published: true,
      characters: [
        { name: "C1", identity: "id1", role: "", archetype: "" },
        { name: "C2", identity: "id2", role: "", archetype: "" },
        { name: "C3", identity: "id3", role: "", archetype: "" },
        { name: "C4", identity: "id4", role: "", archetype: "" },
        { name: "C5", identity: "id5", role: "", archetype: "" },
        { name: "C6", identity: "id6", role: "", archetype: "" },
      ],
      locations: [],
      stories: [],
    });
    await deleteUniverse(creator.id, created.id);
    await expect(createUniverse(creator.id, {
      name: "Too Big for Explorer",
      description: "",
      genre: "",
      projectLanguage: "en",
      template: "blank",
      templateId: oversized.id,
    })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Audit trail recorded and admin deletion works
    const logs = await setup.db.select().from(auditLogs).where(eq(auditLogs.entityId, draftGlobal.id));
    expect(logs.map((row) => row.action)).toEqual(["template.global.created", "template.global.updated"]);
    await deleteGlobalTemplate(admin.id, draftGlobal.id);
    await deleteGlobalTemplate(admin.id, oversized.id);
  });

  it("B-30: downgrades approved shots without media to draft when cloning a template with includeMedia=false", async () => {
    const { account: owner } = await fixture(setup.db);
    await grantStarter(owner.id);

    const source = await createUniverse(owner.id, {
      name: "Approved Shot Source",
      description: "Source with approved shots and media",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "verdant",
    });

    const sourceStories = await listStories(owner.id, source.id);
    const sourceBoard = await readStoryboard(owner.id, sourceStories[0]!.id);
    const hasApprovedSource = sourceBoard.scenes.some((sc) => sc.shots.some((sh) => sh.production.status === "approved"));
    expect(hasApprovedSource).toBe(true);

    const template = await saveUniverseAsTemplate(owner.id, {
      universeId: source.id,
      name: "No Media Approved Template",
      description: "Tests status downgrade",
      genre: "Fantasy",
      category: "series",
      includeMedia: false,
    });

    const cloned = await createUniverse(owner.id, {
      name: "Cloned No Media",
      description: "",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
      templateId: template.id,
    });
    const clonedStories = await listStories(owner.id, cloned.id);
    const clonedBoard = await readStoryboard(owner.id, clonedStories[0]!.id);
    const clonedShots = clonedBoard.scenes.flatMap((sc) => sc.shots);
    expect(clonedShots.length).toBeGreaterThan(0);
    for (const sh of clonedShots) {
      expect(sh.production.pictureId).toBeNull();
      expect(sh.production.videoId).toBeNull();
      expect(sh.production.status).not.toBe("approved");
    }

    const firstShot = clonedShots[0]!;
    const updated = await editShot(owner.id, firstShot.id, {
      revision: firstShot.revision,
      title: `${firstShot.title} Updated`,
      action: firstShot.action,
      camera: firstShot.camera,
      durationMs: firstShot.durationMs,
      characterVersionId: firstShot.characterVersionId,
      production: firstShot.production,
    });
    expect(updated.id).toBe(firstShot.id);
  });

  it("IT3-07: preserves shots.visualPrompt, tailFrameAssetId, storedImages.audioCategory, and remaps mechanicsVideoId across template snapshot & apply", async () => {
    const { account: owner } = await fixture(setup.db);
    await grantStarter(owner.id);

    const source = await createUniverse(owner.id, {
      name: "IT3 Template Fidelity Source",
      description: "Verifies full field fidelity",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "verdant",
    });
    const sourceStories = await listStories(owner.id, source.id);
    const sourceBoard = await readStoryboard(owner.id, sourceStories[0]!.id);
    const sourceShot = sourceBoard.scenes[0]!.shots[0]!;

    // Seed an audio SFX asset and a video asset on disk
    const sfxBytes = Buffer.from("ID3dummy-sfx-payload");
    const [sfxAsset] = await setup.db.insert(storedImages).values({
      ownerUserId: owner.id,
      universeId: source.id,
      assetType: "audio",
      audioCategory: "sfx",
      originalName: "forest-wind.mp3",
      title: "Forest Wind SFX",
      mime: "audio/mpeg",
      bytes: sfxBytes.length,
      sha256: randomUUID().replaceAll("-", "").padEnd(64, "b").slice(0, 64),
      durationMs: 2500,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning();
    const sfxPaths = await assetFiles(owner.id, source.id, "audio", sfxAsset!.id, true);
    await writeFile(sfxPaths.original, sfxBytes);

    const videoBytes = Buffer.from("fake-mp4-video-payload");
    const [vidAsset] = await setup.db.insert(storedImages).values({
      ownerUserId: owner.id,
      universeId: source.id,
      assetType: "video",
      originalName: "mechanics-demo.mp4",
      title: "Mechanics Demo",
      mime: "video/mp4",
      bytes: videoBytes.length,
      sha256: randomUUID().replaceAll("-", "").padEnd(64, "c").slice(0, 64),
      width: 320,
      height: 180,
      durationMs: 3000,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning();
    const vidPaths = await assetFiles(owner.id, source.id, "video", vidAsset!.id, true);
    await writeFile(vidPaths.original, videoBytes);

    const existingImages = await listAssets(owner.id, source.id);
    const sourceTailImg = existingImages.find((a) => a.assetType === "image")!;

    await setup.db.update(shots).set({
      visualPrompt: "Golden mist weaving through ancient emerald oaks, 35mm anamorphic.",
      tailFrameAssetId: sourceTailImg.id,
    }).where(eq(shots.id, sourceShot.id));

    const [worldRec] = await setup.db.insert(worldRecords).values({
      universeId: source.id,
      kind: "system",
      activeVersion: 1,
    }).returning();
    await setup.db.insert(worldRecordVersions).values({
      recordId: worldRec!.id,
      version: 1,
      title: "Wind Loom",
      description: "Ancient kinetic mechanism",
      details: { mechanicsVideoId: vidAsset!.id },
      approvedAt: new Date(),
    });

    const tpl = await saveUniverseAsTemplate(owner.id, {
      universeId: source.id,
      name: "Fidelity Template",
      description: "Tests visualPrompt, tailFrameAssetId, audioCategory, mechanicsVideoId",
      genre: "Fantasy",
      category: "series",
      includeMedia: true,
    });

    const cloned = await createUniverse(owner.id, {
      name: "Fidelity Clone",
      description: "",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
      templateId: tpl.id,
    });

    const clonedAssets = await listAssets(owner.id, cloned.id);
    const clonedSfx = clonedAssets.find((a) => a.title === "Forest Wind SFX");
    const clonedVid = clonedAssets.find((a) => a.title === "Mechanics Demo");
    expect(clonedSfx).toBeDefined();
    const [clonedSfxRow] = await setup.db
      .select({ audioCategory: storedImages.audioCategory })
      .from(storedImages)
      .where(eq(storedImages.id, clonedSfx!.id));
    expect(clonedSfxRow?.audioCategory).toBe("sfx");
    expect(clonedVid).toBeDefined();
    expect(clonedVid?.id).not.toBe(vidAsset!.id);

    const clonedStories = await listStories(owner.id, cloned.id);
    const clonedBoard = await readStoryboard(owner.id, clonedStories[0]!.id);
    const clonedShot = clonedBoard.scenes[0]!.shots[0]!;
    const [clonedShotRow] = await setup.db.select({
      visualPrompt: shots.visualPrompt,
      tailFrameAssetId: shots.tailFrameAssetId,
    }).from(shots).where(eq(shots.id, clonedShot.id));
    expect(clonedShotRow?.visualPrompt).toBe("Golden mist weaving through ancient emerald oaks, 35mm anamorphic.");
    expect(clonedShotRow?.tailFrameAssetId).toBeTruthy();
    expect(clonedShotRow?.tailFrameAssetId).not.toBe(sourceTailImg.id);

    const [clonedWorldVer] = await setup.db.select({ details: worldRecordVersions.details })
      .from(worldRecordVersions)
      .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
      .where(eq(worldRecords.universeId, cloned.id));
    const clonedMechVideos = await setup.db.select({ details: worldRecordVersions.details })
      .from(worldRecordVersions)
      .innerJoin(worldRecords, eq(worldRecords.id, worldRecordVersions.recordId))
      .where(eq(worldRecords.universeId, cloned.id));
    expect(clonedWorldVer).toBeDefined();
    expect(clonedMechVideos.some((v) => v.details.mechanicsVideoId === clonedVid!.id)).toBe(true);
    expect(clonedMechVideos.some((v) => v.details.mechanicsVideoId === vidAsset!.id)).toBe(false);
  });
});
