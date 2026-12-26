import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import yazl from "yazl";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characters,
  characterVersions,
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
import { importPortableProjectZip } from "@/modules/export/import-portable";
import { enqueueExportJob, openExportJobDownload, processNextExportJob } from "@/modules/export/jobs";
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
    await setup.db.insert(characterVersions).values({
      characterId: charRow!.id,
      version: 1,
      identity: "Archivist",
      imageId: assetId,
      approvedAt: new Date(),
    });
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
      .values({ universeId: project.id, title: "Chapter One", language: "en" })
      .returning();
    const [sceneRow] = await setup.db
      .insert(scenes)
      .values({ storyId: storyRow!.id, position: 1, title: "Lantern Hall" })
      .returning();
    const [shotRow] = await setup.db
      .insert(shots)
      .values({ sceneId: sceneRow!.id, position: 1, title: "Wide Reveal", action: "Camera tracks in", durationMs: 4000 })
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

    // 3. Reject corrupted/invalid ZIP buffers
    await expect(
      importPortableProjectZip(account.id, Buffer.from("not-a-zip-file")),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_ARCHIVE" });

    // 4. H5: Reject spoofed/corrupt audio bytes inside an otherwise valid portable ZIP
    const fakeAudio = Buffer.from("not-real-mp3-audio-payload", "utf8");
    const spoofZip = await new Promise<Buffer>((resolveZip, rejectZip) => {
      const zf = new yazl.ZipFile();
      const spoofManifest = {
        schemaVersion: 1,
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
      status: 400,
      code: "INVALID_MEDIA",
    });
  });
});
