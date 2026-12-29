import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import yazl from "yazl";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characters,
  characterVersions,
  characterReferenceSlots,
  characterRelationships,
  locationConnections,
  storyTimelines,
  worldRecords,
  worldRecordVersions,
  dialogueLines,
  locations,
  locationVersions,
  scenes,
  shots,
  storedImages,
  stories,
  voiceProfiles,
  voiceProfileVersions,
} from "@/db/schema";
import { commitAssetBuffer } from "@/modules/asset/storage";
import { getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { importPortableProjectZip, previewPortableImport } from "@/modules/export/import-portable";
import { enqueueExportJob, openExportJobDownload, processNextExportJob, previewPortableExport } from "@/modules/export/jobs";
import { seedVerdant } from "@/modules/universe/verdant";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { validateSources } from "@/modules/timeline/composition";
import { fixture, grantPlan, startTestDatabase } from "./database";

const state = vi.hoisted(() => ({
  db: null as Database | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("Async Export Jobs & Portable Project Pack ZIP Round-Trip Import Integration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    await setup.close();
  });

  it("exports full portable project pack via worker queue and imports it back into a new universe", async () => {
    const { account, project } = await fixture(setup.db);
    await grantPlan(setup.db, account.id, "creator");

    const imgBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 22, g: 70, b: 46 } },
    })
      .png()
      .toBuffer();
    const imgHash = createHash("sha256").update(imgBuf).digest("hex");
    const assetId = randomUUID();
    await setup.db.insert(storedImages).values({
      id: assetId,
      ownerUserId: account.id,
      universeId: project.id,
      assetType: "image",
      originalName: "hero-portrait.png",
      title: "Hero Portrait",
      mime: "image/png",
      bytes: imgBuf.length,
      sha256: imgHash,
      width: 64,
      height: 64,
      readyAt: new Date(),
      approvedAt: new Date(),
    });
    await commitAssetBuffer(account.id, project.id, "image", assetId, imgBuf, "image/png");

    const [charRow] = await setup.db
      .insert(characters)
      .values({ universeId: project.id, name: "Kaelen" })
      .returning();
    const [active] = await setup.db.insert(characterVersions).values({
      characterId: charRow!.id,
      version: 1,
      identity: "Archivist",
      imageId: assetId,
      approvedAt: new Date(),
    }).returning();
    await setup.db.update(characters).set({ activeVersionId: active!.id, persona: { summary: "Archivist persona" } }).where(eq(characters.id, charRow!.id));
    await setup.db.insert(characterVersions).values({ characterId: charRow!.id, version: 2, identity: "Draft archivist" });
    await setup.db.insert(characterReferenceSlots).values({ versionId: active!.id, slot: "masterSheet", assetId, notes: "Consolidated master sheet" });
    const [prop] = await setup.db.insert(worldRecords).values({ universeId: project.id, kind: "prop", activeVersion: 1 }).returning();
    const [propVersion] = await setup.db.insert(worldRecordVersions).values({ recordId: prop!.id, version: 1, title: "Seal", approvedAt: new Date() }).returning();
    const [locRow] = await setup.db
      .insert(locations)
      .values({ universeId: project.id, name: "Emerald Conservatory" })
      .returning();
    await setup.db.insert(locationVersions).values({
      locationId: locRow!.id,
      version: 1,
      description: "Glass dome in forest mist",
      approvedAt: new Date(),
    });
    const [vpRow] = await setup.db
      .insert(voiceProfiles)
      .values({ universeId: project.id, name: "Kaelen Voice", code: "kaelen" })
      .returning();
    await setup.db.insert(voiceProfileVersions).values({
      profileId: vpRow!.id,
      version: 1,
      providerVoiceId: "Adam",
      language: "en",
      approvedAt: new Date(),
    });

    const [storyRow] = await setup.db
      .insert(stories)
      .values({ universeId: project.id, title: "Chapter One", language: "en", season: 1, episode: 2 })
      .returning();
    const [sceneRow] = await setup.db
      .insert(scenes)
      .values({ storyId: storyRow!.id, position: 1, title: "Lantern Hall" })
      .returning();
    const [shotRow] = await setup.db
      .insert(shots)
      .values({ sceneId: sceneRow!.id, position: 1, title: "Wide Reveal", action: "Camera tracks in", durationMs: 4000, production: { props: [{ versionId: propVersion!.id, ownerId: charRow!.id }] } })
      .returning();
    await setup.db.insert(dialogueLines).values({
      storyId: storyRow!.id,
      shotId: shotRow!.id,
      speaker: "Kaelen",
      text: "Open the brass seal.",
      spokenLanguage: "en",
      voiceProfileCode: "kaelen",
      voiceProfileVersion: 1,
      startMs: 500,
      endMs: 2500,
    });

    // 1. Enqueue & process portable_pack export job
    const job = await enqueueExportJob(setup.db, account.id, {
      kind: "portable_pack",
      universeId: project.id,
      idempotencyKey: `rt-portable-${randomUUID()}`,
    });
    expect(await processNextExportJob(setup.db)).toBe(true);

    const downloadRes = await openExportJobDownload(setup.db, account.id, job.id);
    expect(downloadRes.status).toBe(200);
    const zipBuf = Buffer.from(await downloadRes.arrayBuffer());

    // 2. Import portable pack ZIP into a brand new universe
    const imported = await importPortableProjectZip(account.id, zipBuf, {
      nameOverride: "Restored Archive",
    });
    expect(imported.universe.name).toBe("Restored Archive");
    expect(imported.universe.id).not.toBe(project.id);
    expect(imported.importedCounts).toMatchObject({
      assets: 1,
      characters: 1,
      locations: 1,
      stories: 1,
      voiceProfiles: 1,
      worldRecords: 1,
    });

    const newAssets = await setup.db
      .select()
      .from(storedImages)
      .where(eq(storedImages.universeId, imported.universe.id));
    expect(newAssets).toHaveLength(1);
    const restoredKey = userMediaObjectKey(account.id, imported.universe.id, "image", newAssets[0]!.id);
    expect(await getAssetStorage().exists(restoredKey)).toBe(true);

    const newChars = await setup.db
      .select()
      .from(characters)
      .where(eq(characters.universeId, imported.universe.id));
    expect(newChars[0]?.name).toBe("Kaelen");
    expect(newChars[0]?.persona.summary).toBe("Archivist persona");
    const newVersions = await setup.db.select().from(characterVersions).where(eq(characterVersions.characterId, newChars[0]!.id));
    const newActive = newVersions.find((version) => version.version === 1)!;
    expect(newChars[0]?.activeVersionId).toBe(newActive.id);
    expect(newVersions.find((version) => version.version === 2)?.approvedAt).toBeNull();
    const [slot] = await setup.db.select().from(characterReferenceSlots).where(eq(characterReferenceSlots.versionId, newActive.id));
    expect(slot).toMatchObject({ assetId: newAssets[0]!.id, slot: "masterSheet" });
    const [newStory] = await setup.db.select().from(stories).where(eq(stories.universeId, imported.universe.id));
    expect(newStory).toMatchObject({ season: 1, episode: 2 });
    const [newScene] = await setup.db.select().from(scenes).where(eq(scenes.storyId, newStory!.id));
    const [newShot] = await setup.db.select().from(shots).where(eq(shots.sceneId, newScene!.id));
    expect(newShot?.production.props?.[0]?.ownerId).toBe(newChars[0]!.id);
    expect(newShot?.production.props?.[0]?.versionId).not.toBe(propVersion!.id);

    // 3. Reject corrupted/invalid ZIP buffers
    await expect(
      importPortableProjectZip(account.id, Buffer.from("not-a-zip-file")),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_ARCHIVE" });

    // 4. H5: Reject spoofed/corrupt audio bytes inside an otherwise valid portable ZIP
    const fakeAudio = Buffer.from("not-real-mp3-audio-payload", "utf8");
    const spoofZip = await new Promise<Buffer>((resolveZip, rejectZip) => {
      const zf = new yazl.ZipFile();
      const spoofManifest = {
        schemaVersion: 2,
        complete: true,
        project: { universe: { name: "Spoof Audio Test", description: "", genre: "", projectLanguage: "en" } },
        assets: [{
          id: randomUUID(),
          name: "spoof.mp3",
          type: "audio",
          mime: "audio/mpeg",
          sha256: createHash("sha256").update(fakeAudio).digest("hex"),
          path: "assets/audio/spoof.mp3",
        }],
      };
      zf.addBuffer(Buffer.from(JSON.stringify(spoofManifest), "utf8"), "manifest.json");
      zf.addBuffer(fakeAudio, "assets/audio/spoof.mp3");
      zf.end();
      const chunks: Buffer[] = [];
      zf.outputStream.on("data", (c: Buffer) => chunks.push(c));
      zf.outputStream.on("error", rejectZip);
      zf.outputStream.on("end", () => resolveZip(Buffer.concat(chunks)));
    });
    await expect(importPortableProjectZip(account.id, spoofZip)).rejects.toMatchObject({
      status: 415,
      code: "UNSUPPORTED_MEDIA",
    });
  });
  it("requires explicit agreement to export and import a partial project with missing media", async () => {
    const { account, project } = await fixture(setup.db);
    await grantPlan(setup.db, account.id, "creator");
    const missing = randomUUID();
    await setup.db.insert(storedImages).values({
      id: missing, ownerUserId: account.id, universeId: project.id, assetType: "image",
      originalName: "missing.png", title: "Missing portrait", mime: "image/png",
      bytes: 50, sha256: "a".repeat(64), width: 8, height: 8, readyAt: new Date(),
    });
    const preview = await previewPortableExport(setup.db, account.id, project.id);
    expect(preview.omissions).toMatchObject([{ assetId: missing, reason: "missing" }]);
    const input = { kind: "portable_pack" as const, universeId: project.id, idempotencyKey: randomUUID() };
    await expect(enqueueExportJob(setup.db, account.id, input)).rejects.toMatchObject({ code: "PORTABLE_PARTIAL_REQUIRED" });
    const job = await enqueueExportJob(setup.db, account.id, { ...input, partialKey: preview.partialKey });
    await processNextExportJob(setup.db);
    const download = await openExportJobDownload(setup.db, account.id, job.id);
    const zip = Buffer.from(await download.arrayBuffer());
    const review = previewPortableImport(zip);
    expect(review.omissions).toMatchObject([{ assetId: missing }]);
    await expect(importPortableProjectZip(account.id, zip)).rejects.toMatchObject({ code: "IMPORT_REVIEW_REQUIRED" });
    const imported = await importPortableProjectZip(account.id, zip, { acknowledgedArchiveKey: review.archiveKey });
    expect(imported.importedCounts.assets).toBe(0);
  });

  it("round-trips the Verdant reference sheets, relationships, place connections and timeline", async () => {
    const { account, project } = await fixture(setup.db);
    await grantPlan(setup.db, account.id, "creator");
    await setup.db.transaction(async (tx) => {
      const { limits } = await readEffectivePlan(tx, account.id);
      await seedVerdant(tx, account.id, project.id, "id", limits, []);
    });
    const preview = await previewPortableExport(setup.db, account.id, project.id);
    expect(preview.omissions).toEqual([]);
    const job = await enqueueExportJob(setup.db, account.id, { kind: "portable_pack", universeId: project.id, idempotencyKey: randomUUID() });
    await processNextExportJob(setup.db);
    const download = await openExportJobDownload(setup.db, account.id, job.id);
    const zip = Buffer.from(await download.arrayBuffer());
    const imported = await importPortableProjectZip(account.id, zip);
    const id = imported.universe.id;
    const slots = await setup.db.select().from(characterReferenceSlots)
      .innerJoin(characterVersions, eq(characterReferenceSlots.versionId, characterVersions.id))
      .innerJoin(characters, eq(characterVersions.characterId, characters.id)).where(eq(characters.universeId, id));
    expect(slots).toHaveLength(6);
    expect(await setup.db.select().from(characterRelationships).where(eq(characterRelationships.universeId, id))).toHaveLength(3);
    expect(await setup.db.select().from(locationConnections).where(eq(locationConnections.universeId, id))).toHaveLength(2);
    const [story] = await setup.db.select().from(stories).where(eq(stories.universeId, id));
    const [timeline] = await setup.db.select().from(storyTimelines).where(eq(storyTimelines.storyId, story!.id));
    const assets = await setup.db.select().from(storedImages).where(eq(storedImages.universeId, id));
    expect(validateSources(timeline!.composition, assets.map((asset) => ({ id: asset.id, type: asset.assetType, durationMs: asset.durationMs })))).toBe(true);
  }, 60_000);

  it("counts the manifest and story prompts against the 200-entry limit", async () => {
    const { account, project } = await fixture(setup.db);
    await setup.db.insert(stories).values({ universeId: project.id, title: "Prompt", language: "en" });
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "blue" } }).png().toBuffer();
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const assets = Array.from({ length: 199 }, (_, index) => ({
      id: randomUUID(), ownerUserId: account.id, universeId: project.id, assetType: "image" as const,
      originalName: `asset-${index}.png`, mime: "image/png", bytes: bytes.length, sha256, width: 8, height: 8, readyAt: new Date(),
    }));
    await setup.db.insert(storedImages).values(assets);
    for (const asset of assets) await commitAssetBuffer(account.id, project.id, "image", asset.id, bytes, "image/png");
    const preview = await previewPortableExport(setup.db, account.id, project.id);
    expect(preview.includedAssets).toBe(198);
    expect(preview.omissions).toMatchObject([{ reason: "limit" }]);
  });

});
