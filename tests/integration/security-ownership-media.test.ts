import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characterHistory,
  characterReferenceSlots,
  characterVersions,
  storedImages,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { serveAsset, uploadMedia } from "@/modules/asset/service";
import { imageFiles } from "@/modules/asset/storage";
import { exportSelectedAssetsZip } from "@/modules/export/assets-zip";
import { portableProject } from "@/modules/export/portable";
import { quoteInput } from "@/modules/generation/contracts";
import { createQuote, getJob, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import { createCharacter, createLocation } from "@/modules/story/references";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

const execFile = promisify(execFileCallback);

function multipartUpload(filename: string, contentType: string, payload: Buffer): Request {
  const boundary = `----kisalora-test-${randomUUID()}`;
  const head = Buffer.from(
    `--${boundary}\r\n`
    + `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n`
    + `Content-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Buffer.concat([head, payload, tail]);
  return new Request("http://127.0.0.1:3107/api/v1/universes/upload", {
    method: "POST",
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(body.length),
    },
    body,
  });
}

async function readStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function listZipEntries(zipPath: string): Promise<string[]> {
  const { stdout } = await execFile("unzip", ["-Z1", zipPath]);
  return stdout.split("\n").map((line) => line.trim()).filter(Boolean);
}

async function readZipEntry(zipPath: string, entry: string): Promise<Buffer> {
  const { stdout } = await execFile("unzip", ["-p", zipPath, entry], {
    encoding: "buffer",
    maxBuffer: 20_000_000,
  });
  return stdout;
}

describe("security, ownership, and media gaps", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function seedPngAsset(ownerUserId: string, universeId: string, name = "secure-ref.png") {
    const bytes = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 28, g: 76, b: 56 } },
    }).png().toBuffer();
    const [asset] = await setup.db.insert(storedImages).values({
      ownerUserId,
      universeId,
      assetType: "image",
      originalName: name,
      title: "Secure Reference",
      mime: "image/png",
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      width: 64,
      height: 64,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning();
    const paths = await imageFiles(ownerUserId, universeId, asset.id, true);
    await writeFile(paths.original, bytes);
    return { asset, bytes, paths };
  }

  describe("C-01 cross-tenant characterVersionId IDOR in generation", () => {
    it("C-01: attacker cannot overwrite victim's character_reference_slots via targetSlot", async () => {
      const victim = await fixture(setup.db);
      const attacker = await fixture(setup.db);

      const victimChar = await createCharacter(victim.account.id, victim.project.id, {
        name: "Victim Hero",
        identity: "Keeper of the emerald vault",
        appearance: "Forest cloak and lantern",
        imageId: null,
      });

      const slotsBefore = await setup.db.select().from(characterReferenceSlots)
        .where(eq(characterReferenceSlots.versionId, victimChar.versionId));
      const historyBefore = await setup.db.select().from(characterHistory)
        .where(eq(characterHistory.characterId, victimChar.id));

      let quoteRejected = false;
      try {
        const quote = await createQuote(setup.db, attacker.account.id, quoteInput.parse({
          universeId: attacker.project.id,
          modelCode: "image-draft",
          kind: "image",
          parameters: {
            prompt: "Hijack victim master reference sheet",
            feature: "character",
            characterVersionId: victimChar.versionId,
            targetSlot: "masterSheet",
          },
          referenceVersionIds: [],
        }));
        const job = await submitJob(
          setup.db,
          attacker.account.id,
          { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
          randomUUID(),
        );
        await processGeneration(setup.db, job.jobId);
        const finalJob = await getJob(setup.db, attacker.account.id, job.jobId);
        expect(finalJob.status).toBe("COMPLETED");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect([403, 404, 422]).toContain((error as ApiError).status);
        quoteRejected = true;
      }

      const slotsAfter = await setup.db.select().from(characterReferenceSlots)
        .where(eq(characterReferenceSlots.versionId, victimChar.versionId));
      const historyAfter = await setup.db.select().from(characterHistory)
        .where(eq(characterHistory.characterId, victimChar.id));

      expect(slotsAfter).toEqual(slotsBefore);
      expect(historyAfter).toHaveLength(historyBefore.length);
      if (!quoteRejected) {
        expect(slotsAfter.find((row) => row.slot === "masterSheet")).toBeUndefined();
      }
    });

    it("C-01: attacker cannot overwrite victim's character_versions.profile.gallery via customLookIndex", async () => {
      const victim = await fixture(setup.db);
      const attacker = await fixture(setup.db);
      const victimAsset = await seedPngAsset(victim.account.id, victim.project.id, "original-look.png");

      const victimChar = await createCharacter(victim.account.id, victim.project.id, {
        name: "Victim Wardrobed",
        identity: "Guardian of the northern gate",
        appearance: "Silver embroidery",
        imageId: victimAsset.asset.id,
        profile: {
          gallery: [
            { kind: "wardrobe", name: "Ceremonial Cloak", imageId: victimAsset.asset.id, notes: "Original" },
          ],
        },
      });

      const [versionBefore] = await setup.db.select().from(characterVersions)
        .where(eq(characterVersions.id, victimChar.versionId));
      const historyBefore = await setup.db.select().from(characterHistory)
        .where(eq(characterHistory.characterId, victimChar.id));

      try {
        const quote = await createQuote(setup.db, attacker.account.id, quoteInput.parse({
          universeId: attacker.project.id,
          modelCode: "image-draft",
          kind: "image",
          parameters: {
            prompt: "Overwrite victim custom look zero",
            feature: "character",
            characterVersionId: victimChar.versionId,
            customLookIndex: 0,
          },
          referenceVersionIds: [],
        }));
        const job = await submitJob(
          setup.db,
          attacker.account.id,
          { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
          randomUUID(),
        );
        await processGeneration(setup.db, job.jobId);
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect([403, 404, 422]).toContain((error as ApiError).status);
      }

      const [versionAfter] = await setup.db.select().from(characterVersions)
        .where(eq(characterVersions.id, victimChar.versionId));
      const historyAfter = await setup.db.select().from(characterHistory)
        .where(eq(characterHistory.characterId, victimChar.id));

      expect(versionAfter.profile?.gallery?.[0]?.imageId).toBe(victimAsset.asset.id);
      expect(versionAfter.revision).toBe(versionBefore.revision);
      expect(historyAfter).toHaveLength(historyBefore.length);
    });
  });

  describe("media streaming, Range headers, ownership, and B-08 uppercase UUIDs", () => {
    it("returns 206 for valid Range, 416 for invalid ranges, and X-Accel-Redirect in production", async () => {
      const owner = await fixture(setup.db);
      const { asset, bytes } = await seedPngAsset(owner.account.id, owner.project.id);

      const partial = await serveAsset(owner.account.id, asset.id, false, false, "bytes=0-11");
      expect(partial.status).toBe(206);
      expect(partial.headers.get("accept-ranges")).toBe("bytes");
      expect(partial.headers.get("content-range")).toBe(`bytes 0-11/${bytes.length}`);
      expect(partial.headers.get("content-length")).toBe("12");
      expect(partial.headers.get("cache-control")).toBe("private, no-store");
      expect(partial.headers.get("x-content-type-options")).toBe("nosniff");
      const slice = Buffer.from(await partial.arrayBuffer());
      expect(slice.equals(bytes.subarray(0, 12))).toBe(true);

      const pastEnd = await serveAsset(owner.account.id, asset.id, false, false, "bytes=999999-");
      expect(pastEnd.status).toBe(416);
      expect(pastEnd.headers.get("content-range")).toBe(`bytes */${bytes.length}`);

      const zeroSuffix = await serveAsset(owner.account.id, asset.id, false, false, "bytes=-0");
      expect(zeroSuffix.status).toBe(416);
      expect(zeroSuffix.headers.get("content-range")).toBe(`bytes */${bytes.length}`);

      const previousNodeEnv = process.env.NODE_ENV;
      const previousKisaloraEnv = process.env.KISALORA_ENV;
      const previousAppUrl = process.env.APP_URL;
      const previousAccel = process.env.LOCAL_MEDIA_ACCEL_REDIRECT;
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("KISALORA_ENV", "production");
      vi.stubEnv("LOCAL_MEDIA_ACCEL_REDIRECT", "");
      try {
        const accel = await serveAsset(owner.account.id, asset.id, true, false);
        expect(accel.headers.get("x-accel-redirect"))
          .toBe(`/_private_media/${owner.account.id}/${owner.project.id}/images/${asset.id}`);
        expect(accel.headers.get("content-disposition")).toContain("attachment;");
        expect(await accel.text()).toBe("");

        // Local staging build preview (`bun run start:all`) runs next start without Nginx: must stream real bytes.
        vi.stubEnv("KISALORA_ENV", "staging");
        vi.stubEnv("APP_URL", "http://localhost:3000");
        const localStaging = await serveAsset(owner.account.id, asset.id, false, false);
        expect(localStaging.status).toBe(200);
        expect(localStaging.headers.get("x-accel-redirect")).toBeNull();
        expect(Buffer.from(await localStaging.arrayBuffer()).equals(bytes)).toBe(true);
      } finally {
        vi.stubEnv("NODE_ENV", previousNodeEnv ?? "test");
        vi.stubEnv("KISALORA_ENV", previousKisaloraEnv ?? "test");
        vi.stubEnv("APP_URL", previousAppUrl ?? "");
        vi.stubEnv("LOCAL_MEDIA_ACCEL_REDIRECT", previousAccel ?? "");
      }
    });

    it("denies other users access to victim's asset content, ZIP export, and portable archive", async () => {
      const victim = await fixture(setup.db);
      const attacker = await fixture(setup.db);
      const { asset } = await seedPngAsset(victim.account.id, victim.project.id);

      await expect(serveAsset(attacker.account.id, asset.id, false, false))
        .rejects.toMatchObject({ status: 404 });
      await expect(exportSelectedAssetsZip(attacker.account.id, victim.project.id, [asset.id]))
        .rejects.toMatchObject({ status: 404 });
      await expect(exportSelectedAssetsZip(attacker.account.id, attacker.project.id, [asset.id]))
        .rejects.toMatchObject({ status: 404 });
      await expect(portableProject(attacker.account.id, victim.project.id, [asset.id]))
        .rejects.toMatchObject({ status: 404 });
      await expect(portableProject(attacker.account.id, attacker.project.id, [asset.id]))
        .rejects.toMatchObject({ status: 404 });
    });

    it("B-08: uppercase asset UUID serves content instead of failing on case-sensitive storage paths", async () => {
      const owner = await fixture(setup.db);
      const { asset, bytes } = await seedPngAsset(owner.account.id, owner.project.id);

      const response = await serveAsset(owner.account.id, asset.id.toUpperCase(), false, false);
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
    });

    it("B-08: uppercase universe UUID works in ZIP and portable exports", async () => {
      const owner = await fixture(setup.db);
      const { asset } = await seedPngAsset(owner.account.id, owner.project.id);

      const zipBuf = await readStreamToBuffer(
        await exportSelectedAssetsZip(owner.account.id, owner.project.id.toUpperCase(), [asset.id.toUpperCase()]),
      );
      expect(zipBuf.length).toBeGreaterThan(0);

      const portableBuf = await readStreamToBuffer(
        await portableProject(owner.account.id, owner.project.id.toUpperCase(), [asset.id.toUpperCase()]),
      );
      expect(portableBuf.length).toBeGreaterThan(0);
    });
  });

  describe("B-01 / B-09 upload validation and corrupt media", () => {
    it("B-09: corrupt random bytes uploaded as audio fail with 4xx ApiError, not 500", async () => {
      const owner = await fixture(setup.db);
      const req = multipartUpload("corrupt.mp3", "audio/mpeg", randomBytes(4096));

      let caught: unknown;
      try {
        await uploadMedia(owner.account.id, owner.project.id, req, "audio");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).status).toBeGreaterThanOrEqual(400);
      expect((caught as ApiError).status).toBeLessThan(500);
    });

    it("B-09: corrupt random bytes uploaded as video fail with 4xx ApiError, not 500", async () => {
      const owner = await fixture(setup.db);
      const req = multipartUpload("corrupt.mp4", "video/mp4", randomBytes(4096));

      let caught: unknown;
      try {
        await uploadMedia(owner.account.id, owner.project.id, req, "video");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).status).toBeGreaterThanOrEqual(400);
      expect((caught as ApiError).status).toBeLessThan(500);
    });
  });

  describe("portable export safety", () => {
    it("excludes secrets, credentials, and internal storage root paths from manifest.json and prompts", async () => {
      const owner = await fixture(setup.db);
      const secretSentinel = "sk-test-secret-do-not-export-99999";
      const prevFalKey = process.env.FAL_KEY;
      const prevOpenRouterKey = process.env.OPENROUTER_API_KEY;
      vi.stubEnv("FAL_KEY", secretSentinel);
      vi.stubEnv("OPENROUTER_API_KEY", secretSentinel);

      try {
        const { asset, bytes } = await seedPngAsset(owner.account.id, owner.project.id, "cover.png");
        const story = await createStory(owner.account.id, owner.project.id, {
          title: "Emerald Lantern",
          synopsis: "A quiet journey through the archive.",
        });
        const scene = await createScene(owner.account.id, story.id, {
          title: "Reading Room",
          summary: "Dust motes drift over old scrolls.",
          locationVersionId: null,
        });
        await createShot(owner.account.id, scene.id, {
          title: "Opening Pan",
          action: "Lantern light touches the brass lock.",
          camera: "Wide",
          durationMs: 4000,
          characterVersionId: null,
        });

        const archive = await readStreamToBuffer(
          await portableProject(owner.account.id, owner.project.id, [asset.id]),
        );
        const zipPath = join(setup.root, `portable-${randomUUID()}.zip`);
        await writeFile(zipPath, archive);

        const entries = await listZipEntries(zipPath);
        expect(entries).toContain("manifest.json");
        expect(entries).toContain(`prompts/${story.id}.txt`);
        expect(entries).toContain(`media/${asset.id}.png`);

        const manifestText = (await readZipEntry(zipPath, "manifest.json")).toString("utf8");
        const promptText = (await readZipEntry(zipPath, `prompts/${story.id}.txt`)).toString("utf8");
        const archivedImage = await readZipEntry(zipPath, `media/${asset.id}.png`);

        expect(archivedImage.equals(bytes)).toBe(true);
        const parsedManifest = JSON.parse(manifestText) as { schemaVersion: number; project: { universe: { id: string } } };
        expect(parsedManifest.schemaVersion).toBe(2);
        expect(parsedManifest.project.universe.id).toBe(owner.project.id);

        for (const text of [manifestText, promptText]) {
          expect(text).not.toContain(setup.root);
          expect(text).not.toContain("/srv/kisalora/storage");
          expect(text).not.toContain(tmpdir());
          expect(text).not.toContain(secretSentinel);
          expect(text).not.toContain("postgresql://");
          expect(text).not.toContain("passwordHash");
          expect(text).not.toContain("ownerUserId");
          expect(text).not.toContain(owner.account.id);
        }
      } finally {
        if (prevFalKey === undefined) delete process.env.FAL_KEY;
        else vi.stubEnv("FAL_KEY", prevFalKey);
        if (prevOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
        else vi.stubEnv("OPENROUTER_API_KEY", prevOpenRouterKey);
      }
    });
  });

  describe("cross-user and cross-universe IDOR spot-checks", () => {
    it("rejects cross-universe references on quote, story, scene, and shot operations", async () => {
      const victim = await fixture(setup.db);
      const attacker = await fixture(setup.db);
      const victimImg = await seedPngAsset(victim.account.id, victim.project.id, "victim.png");

      const victimChar = await createCharacter(victim.account.id, victim.project.id, {
        name: "Victim Character",
        identity: "Archivist",
        appearance: "Green coat",
        imageId: victimImg.asset.id,
      });
      const victimLoc = await createLocation(victim.account.id, victim.project.id, {
        name: "Victim Hall",
        description: "Hidden stone hall",
        imageId: victimImg.asset.id,
      });
      const victimStory = await createStory(victim.account.id, victim.project.id, {
        title: "Victim Story",
        synopsis: "Private",
      });
      const victimScene = await createScene(victim.account.id, victimStory.id, {
        title: "Victim Scene",
        summary: "Private",
        locationVersionId: victimLoc.versionId,
      });
      const victimShot = await createShot(victim.account.id, victimScene.id, {
        title: "Victim Shot",
        action: "Private action",
        camera: "Close-up",
        durationMs: 3000,
        characterVersionId: victimChar.versionId,
      });

      const attackerStory = await createStory(attacker.account.id, attacker.project.id, {
        title: "Attacker Story",
        synopsis: "",
      });
      const attackerScene = await createScene(attacker.account.id, attackerStory.id, {
        title: "Attacker Scene",
        summary: "",
        locationVersionId: null,
      });

      // Cross-universe shotId on quote
      await expect(createQuote(setup.db, attacker.account.id, quoteInput.parse({
        universeId: attacker.project.id,
        shotId: victimShot.id,
        modelCode: "image-draft",
        kind: "image",
        parameters: { prompt: "Steal victim shot context" },
        referenceVersionIds: [],
      }))).rejects.toMatchObject({ status: 404 });

      // Cross-user mutations against victim's universe / story / scene
      await expect(createStory(attacker.account.id, victim.project.id, {
        title: "Intrude",
        synopsis: "",
      })).rejects.toMatchObject({ status: 404 });
      await expect(createScene(attacker.account.id, victimStory.id, {
        title: "Intrude",
        summary: "",
        locationVersionId: null,
      })).rejects.toMatchObject({ status: 404 });
      await expect(createShot(attacker.account.id, victimScene.id, {
        title: "Intrude",
        action: "No access",
        camera: "",
        durationMs: 2000,
        characterVersionId: null,
      })).rejects.toMatchObject({ status: 404 });

      // Cross-universe references attached into attacker's own scene/shot
      await expect(createScene(attacker.account.id, attackerStory.id, {
        title: "Hijacked Location",
        summary: "",
        locationVersionId: victimLoc.versionId,
      })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

      await expect(createShot(attacker.account.id, attackerScene.id, {
        title: "Hijacked Character",
        action: "Attempt cross-tenant cast",
        camera: "",
        durationMs: 2000,
        characterVersionId: victimChar.versionId,
      })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });

      await expect(createShot(attacker.account.id, attackerScene.id, {
        title: "Hijacked Picture",
        action: "Attempt cross-tenant picture",
        camera: "",
        durationMs: 2000,
        characterVersionId: null,
        production: { pictureId: victimImg.asset.id },
      })).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });
    });
  });
});
