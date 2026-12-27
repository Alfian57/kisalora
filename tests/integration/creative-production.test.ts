import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { characterVersions, mockSubscriptions, plans, storedImages } from "@/db/schema";
import { productionUsage } from "@/modules/story/usage";
import { readContinuity, acknowledgeContinuity } from "@/modules/story/checks";
import { createDialogueLine } from "@/modules/story/dialogue";
import { activateCharacterVersion, deleteCharacterVersion, editCharacterDraft, approveCharacter, addCharacterVersion, browseCharacterPage, characterBrowseQuery, createCharacter, createLocation, approveLocation, listReferences } from "@/modules/story/references";
import { organizeAsset } from "@/modules/asset/service";
import { createScene, createShot, createStory, exportUniverse, listStoryPage, readStoryboard } from "@/modules/story/service";
import { editScene, editShot } from "@/modules/story/editing";
import { characterInput, characterVersionInput, locationInput } from "@/modules/story/schemas";
import { browseWorldPage, createWorldRecord, listWorldRecords, updateWorldRecord, worldBrowseQuery } from "@/modules/world/service";
import { recordInput } from "@/modules/world/contracts";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("creative production data with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });
  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function creatorPlan(ownerId: string, code: (typeof plans.$inferSelect)["code"] = "creator") {
    const [plan] = await setup.db.select().from(plans).where(eq(plans.code, code));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: ownerId,
      planId: plan.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });
  }

  async function approvedAsset(ownerUserId: string, universeId: string, type: "image" | "audio" | "video") {
    const [asset] = await setup.db.insert(storedImages).values({
      ownerUserId,
      universeId,
      assetType: type,
      originalName: `reference.${type === "image" ? "png" : type === "audio" ? "wav" : "mp4"}`,
      mime: type === "image" ? "image/png" : type === "audio" ? "audio/wav" : "video/mp4",
      bytes: 2048,
      sha256: "b".repeat(64),
      width: type === "audio" ? null : 320,
      height: type === "audio" ? null : 180,
      durationMs: type === "image" ? null : 5000,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning();
    return asset;
  }

  it("stores character and location profiles as versioned, linked production references", async () => {
    const { account, project } = await fixture(setup.db);
    await creatorPlan(account.id);
    const story = await createStory(account.id, project.id, {
      title: "The Archive Reveals", synopsis: "", season: 1, episode: 1,
    });
    await expect(createStory(account.id, project.id, {
      title: "Duplicate episode", synopsis: "", season: 1, episode: 1,
    })).rejects.toMatchObject({ status: 409, code: "DUPLICATE_EPISODE" });
    await createStory(account.id, project.id, { title: "The Archive Opens", synopsis: "", season: 1, episode: 2 });
    const firstStories = await listStoryPage(account.id, project.id, { season: 1, limit: 1 });
    expect(firstStories.total).toBe(2);
    expect(firstStories.stories).toHaveLength(1);
    expect(firstStories.nextCursor).toBeTruthy();
    const nextStories = await listStoryPage(account.id, project.id, { season: 1, cursor: firstStories.nextCursor ?? undefined, limit: 1 });
    expect(nextStories.stories).toHaveLength(1);
    expect(nextStories.stories[0]?.id).not.toBe(firstStories.stories[0]?.id);
    expect(nextStories.nextCursor).toBeNull();

    const lead = await createCharacter(account.id, project.id, characterInput.parse({
      name: "Elara",
      identity: "An adult archivist with short dark curls.",
      appearance: "Sage cloak and an amber pendant.",
      profile: {
        role: "Archivist",
        age: "27",
        motivation: "Recover the forgotten index.",
        fears: "Losing the people she protects.",
        biography: "Elara grew up among the lower archive stacks.",
        voiceProfileCode: "licensed-en",
        voiceProfileVersion: 2,
        states: [{ storyId: story.id, emotion: "curious", knowledge: "Recognizes the entry seal", condition: "unharmed", outfit: "Sage travel cloak" }],
      },
      imageId: null,
    }));
    const cartographer = await createCharacter(account.id, project.id, characterInput.parse({
      name: "Mira",
      identity: "A cartographer who maps hidden rooms.",
      profile: {
        goals: "Map the lower shelves.",
      },
      imageId: null,
    }));
    const firstCharacters = await browseCharacterPage(account.id, project.id, characterBrowseQuery.parse({ limit: 1 }));
    expect(firstCharacters.total).toBe(2);
    expect(firstCharacters.ids).toHaveLength(1);
    expect(firstCharacters.nextCursor).toBeTruthy();
    const nextCharacters = await browseCharacterPage(account.id, project.id, characterBrowseQuery.parse({
      limit: 1, cursor: firstCharacters.nextCursor,
    }));
    expect(nextCharacters.ids).toHaveLength(1);
    expect(nextCharacters.ids[0]).not.toBe(firstCharacters.ids[0]);
    expect(nextCharacters.nextCursor).toBeNull();
    const foundCharacter = await browseCharacterPage(account.id, project.id, characterBrowseQuery.parse({ q: "cartographer" }));
    expect(foundCharacter.ids).toContain(cartographer.id);
    expect(foundCharacter.total).toBe(1);

    const forest = await createLocation(account.id, project.id, locationInput.parse({
      name: "Forest Library",
      description: "An old library held within the roots of a tree.",
      details: { region: "Northern grove", space: "exterior", landmarks: "Golden doorway", weather: "mist" },
      imageId: null,
    }));
    const annex = await createLocation(account.id, project.id, locationInput.parse({
      name: "Lower Annex",
      description: "A quiet reading room under the roots.",
      details: { parentLocationId: forest.id, space: "interior", lighting: "warm lanterns" },
      imageId: null,
    }));

    expect(await listReferences(account.id, project.id)).toMatchObject({
      characters: [
        { name: "Elara", profile: { role: "Archivist", states: [{ storyId: story.id, emotion: "curious" }] } },
        { name: "Mira", profile: { goals: "Map the lower shelves." } },
      ],
      locations: [
        { name: "Forest Library", details: { region: "Northern grove", space: "exterior" } },
        { name: "Lower Annex", details: { parentLocationId: forest.id } },
      ],
    });
    await expect(createCharacter(account.id, project.id, characterInput.parse({
      name: "Broken link",
      identity: "A draft.",
      profile: { states: [{ storyId: "0a6c822c-249f-489b-87e1-1d6e8dd6a4b9", emotion: "lost", condition: "unknown", knowledge: "none", outfit: "cloak" }] },
      imageId: null,
    }))).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

    await approveCharacter(account.id, lead.versionId);
    const next = await addCharacterVersion(account.id, lead.id, characterVersionInput.parse({
      identity: "Elara is an adult archivist who knows the archive's old paths.",
      appearance: "A storm-dark cloak.",
      profile: { role: "Archivist", outfit: "Storm cloak" },
      imageId: null,
    }));
    expect(next).toMatchObject({ version: 2, revision: 1 });
    expect(next.approvedAt).toBeInstanceOf(Date);
    const changed = await editCharacterDraft(account.id, next.versionId, {
      revision: 1,
      ...characterVersionInput.parse({
        identity: "Elara is an adult archivist who knows the archive's old paths.",
        appearance: "A weathered storm-dark cloak.",
        profile: { role: "Archivist", outfit: "Weathered storm cloak" },
        imageId: null,
      }),
    });
    expect(changed.revision).toBe(2);
    await expect(editCharacterDraft(account.id, next.versionId, {
      revision: 1,
      ...characterVersionInput.parse({ identity: "Stale edit", imageId: null }),
    })).rejects.toMatchObject({ status: 409 });
    const leadEdited = await editCharacterDraft(account.id, lead.versionId, {
      revision: 1,
      ...characterVersionInput.parse({ identity: "Approved identity edit", imageId: null }),
    });
    expect(leadEdited.revision).toBe(2);
    await expect(editCharacterDraft(account.id, lead.versionId, {
      revision: 1,
      ...characterVersionInput.parse({ identity: "Stale approved edit", imageId: null }),
    })).rejects.toMatchObject({ status: 409, code: "REVISION_CONFLICT" });
    await approveLocation(account.id, annex.versionId);
  });

  it("checks approved cast and props, builds shot prompts, and persists acknowledgements against the current continuity revision", async () => {
    const { account, project } = await fixture(setup.db);
    await creatorPlan(account.id);
    const story = await createStory(account.id, project.id, { title: "A hidden door", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "Roots below", summary: "A narrow chamber.", locationVersionId: null });
    const first = await createCharacter(account.id, project.id, characterInput.parse({ name: "Elara", identity: "A curious archivist.", imageId: null }));
    const second = await createCharacter(account.id, project.id, characterInput.parse({ name: "Mira", identity: "A patient cartographer.", imageId: null }));
    await approveCharacter(account.id, first.versionId);
    await approveCharacter(account.id, second.versionId);
    const createdProp = await createWorldRecord(account.id, project.id, recordInput.parse({
      kind: "prop",
      title: "Amber pendant",
      description: "A small warm amber pendant.",
      condition: "intact",
      ownerId: first.id,
      storyId: story.id,
    }));
    const propVersionId = createdProp.versionId;
    const propRecord = (await listWorldRecords(account.id, project.id)).find((row) =>
      row.id === createdProp.id && row.versions.some(({ id }) => id === propVersionId));
    if (!propRecord) throw new Error("Expected the created prop record.");
    const propVersion = propRecord.versions.find(({ id }) => id === propVersionId);
    if (!propVersion) throw new Error("Expected the created prop version.");
    await updateWorldRecord(account.id, propRecord.id, { action: "approve", versionId: propVersion.id });
    const image = await approvedAsset(account.id, project.id, "image");

    const sceneLocation = await createLocation(account.id, project.id, locationInput.parse({
      name: "Under the roots", description: "A warm chamber under the old library.", imageId: null,
      details: { lighting: "warm amber", region: "Northern grove" },
    }));
    const firstWorldPage = await browseWorldPage(account.id, project.id, worldBrowseQuery.parse({ limit: 1 }));
    expect(firstWorldPage.total).toBe(2);
    expect(firstWorldPage.items).toHaveLength(1);
    expect(firstWorldPage.nextCursor).toBeTruthy();
    const nextWorldPage = await browseWorldPage(account.id, project.id, worldBrowseQuery.parse({
      limit: 1, cursor: firstWorldPage.nextCursor,
    }));
    expect(nextWorldPage.items).toHaveLength(1);
    expect(nextWorldPage.items[0]?.id).not.toBe(firstWorldPage.items[0]?.id);
    expect(nextWorldPage.nextCursor).toBeNull();
    const matchingWorld = await browseWorldPage(account.id, project.id, worldBrowseQuery.parse({ q: "Amber pendant" }));
    expect(matchingWorld.items.map(({ id }) => id)).toContain(propRecord.id);
    expect(matchingWorld.total).toBe(1);
    await approveLocation(account.id, sceneLocation.versionId);
    const locatedScene = await editScene(account.id, scene.id, {
      revision: scene.revision,
      title: scene.title,
      summary: scene.summary,
      locationVersionId: sceneLocation.versionId,
      before: {},
      after: {},
      transition: "",
    });
    expect(locatedScene.id).toBe(scene.id);

    await createShot(account.id, scene.id, {
      title: "The pendant catches light",
      action: "Elara shows Mira the amber pendant.",
      camera: "close-up",
      durationMs: 5000,
      characterVersionId: first.versionId,
      production: {
        castVersionIds: [second.versionId],
        props: [{ versionId: propVersion.id, ownerId: first.id, condition: "intact" }],
        pictureId: image.id,
        status: "approved",
        framing: "tight two-shot",
        movement: "slow push in",
      },
    });
    expect((await readStoryboard(account.id, story.id)).scenes[0]?.shots[0]).toMatchObject({
      production: { status: "approved", castVersionIds: [second.versionId], props: [{ versionId: propVersion.id }] },
    });
    const exported = await exportUniverse(account.id, project.id);
    expect(exported.stories[0]?.scenes[0]?.shots[0]?.prompt).toContain("Amber pendant");
    expect(exported.stories[0]?.scenes[0]?.shots[0]?.prompt).toContain("Elara");
    expect(exported.stories[0]?.scenes[0]?.shots[0]?.prompt).toContain("Mira");

    const emptyScene = await createScene(account.id, story.id, {
      title: "A shadow passes", summary: "The lower hall is quiet.", locationVersionId: null,
    });
    const incomplete = await createShot(account.id, emptyScene.id, {
      title: "An empty frame", action: "A shadow crosses the floor.", camera: "wide", durationMs: 3000, characterVersionId: null,
    });
    const state = await readContinuity(account.id, incomplete.id);
    expect(state.warnings.map(({ code }) => code)).toEqual(["missingLocation", "missingCharacter", "castTransition", "propDiscontinuity"]);
    await acknowledgeContinuity(account.id, incomplete.id, state.warnings.map(({ id }) => id));
    expect((await readContinuity(account.id, incomplete.id)).warnings.every(({ acknowledged }) => acknowledged)).toBe(true);
    await editShot(account.id, incomplete.id, {
      revision: incomplete.revision,
      title: incomplete.title,
      action: "A shadow crosses the stone floor.",
      camera: incomplete.camera,
      durationMs: incomplete.durationMs,
      characterVersionId: incomplete.characterVersionId,
      production: incomplete.production,
    });
    const revised = await readContinuity(account.id, incomplete.id);
    expect(revised.warnings.some(({ acknowledged }) => !acknowledged)).toBe(true);
    await expect(acknowledgeContinuity(account.id, incomplete.id, state.warnings.map(({ id }) => id)))
      .rejects.toMatchObject({ status: 409 });
  });

  it("links dialogue audio only to approved same-project audio and returns it to production usage", async () => {
    const { account, project } = await fixture(setup.db);
    const other = await fixture(setup.db);
    const story = await createStory(account.id, project.id, { title: "A spoken clue", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "The entry", summary: "", locationVersionId: null });
    const shot = await createShot(account.id, scene.id, {
      title: "Mira whispers", action: "Mira speaks softly.", camera: "close-up", durationMs: 4000, characterVersionId: null,
    });
    const voice = await approvedAsset(account.id, project.id, "audio");
    const foreignVoice = await approvedAsset(other.account.id, other.project.id, "audio");

    const line = await createDialogueLine(account.id, story.id, {
      shotId: shot.id,
      speaker: "Mira",
      text: "The archive is listening.",
      spokenLanguage: "en",
      voiceProfileCode: "licensed-neutral",
      voiceProfileVersion: 3,
      audioId: voice.id,
      startMs: 700,
      endMs: 2800,
    });
    expect((await readStoryboard(account.id, story.id)).scenes[0]?.shots[0]?.dialogue).toContainEqual(expect.objectContaining({
      id: line.id,
      audioId: voice.id,
      voiceProfileVersion: 3,
    }));
    expect((await productionUsage(account.id, project.id))[0]?.media).toContain(voice.id);
    await expect(createDialogueLine(account.id, story.id, {
      shotId: shot.id,
      speaker: "Mira",
      text: "A sound from another project.",
      spokenLanguage: "en",
      voiceProfileCode: "licensed-neutral",
      voiceProfileVersion: 3,
      audioId: foreignVoice.id,
      startMs: 500,
      endMs: 1200,
    })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });
  });

  it("B-29: validates draft character references before approving on activate and blocks deleting the active version inside tx", async () => {
    const { account, project } = await fixture(setup.db);
    await creatorPlan(account.id);
    const img = await approvedAsset(account.id, project.id, "image");
    const hero = await createCharacter(account.id, project.id, characterInput.parse({
      name: "Versioned Hero",
      identity: "Scout",
      imageId: null,
    }));
    await approveCharacter(account.id, hero.versionId);

    // Deleting the sole remaining version fails with 409 LAST_VERSION
    await expect(deleteCharacterVersion(account.id, hero.versionId)).rejects.toMatchObject({
      status: 409,
      code: "LAST_VERSION",
    });

    const v2 = await addCharacterVersion(account.id, hero.id, characterVersionInput.parse({
      identity: "Scout v2",
      imageId: img.id,
    }));
    await editCharacterDraft(account.id, v2.versionId, {
      revision: v2.revision,
      ...characterVersionInput.parse({ identity: "Scout v2 draft", imageId: img.id }),
    });
    await activateCharacterVersion(account.id, hero.id, hero.versionId);

    await organizeAsset(account.id, img.id, { archived: true });
    // Draft with archived image must fail validation on activate rather than auto-approving invalid ref
    await setup.db
      .update(characterVersions)
      .set({ approvedAt: null })
      .where(eq(characterVersions.id, v2.versionId));
    await expect(activateCharacterVersion(account.id, hero.id, v2.versionId)).rejects.toMatchObject({
      status: 422,
    });
    // Deleting unused v2 succeeds cleanly
    const deleted = await deleteCharacterVersion(account.id, v2.versionId);
    expect(deleted.deletedVersionId).toBe(v2.versionId);
    expect(deleted.activeVersionId).toBe(hero.versionId);
  });
});
