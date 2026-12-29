import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  characterHistory,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  locations,
  scenes,
  shots,
  storedImages,
  stories,
  user,
} from "@/db/schema";
import { runStorageHousekeeping } from "@/modules/asset/housekeeping";
import { assetQuery } from "@/modules/asset/library";
import {
  approveImage,
  browseAssets,
  bulkOrganizeAssets,
  deleteArchivedAsset,
  listImages,
  organizeAsset,
} from "@/modules/asset/service";
import { imageFiles } from "@/modules/asset/storage";
import { readUsage } from "@/modules/credit/usage";
import { grantCredit } from "@/modules/credit/ledger";
import { createQuote, getJob, listJobs, submitJob } from "@/modules/generation/service";
import { processGeneration } from "@/modules/generation/worker";
import {
  createCharacter,
  createLocation,
  deleteCharacter,
  deleteLocation,
} from "@/modules/story/references";
import { editStory } from "@/modules/story/editing";
import { createScene, createShot, createStory } from "@/modules/story/service";
import {
  deleteUniverseTrailer,
  generateUniverseTrailer,
  listUniverseTrailers,
} from "@/modules/trailer/service";
import { acceptInvitation, createInvitation } from "@/modules/universe/collaboration";
import { createUniverse } from "@/modules/universe/service";
import { bindDesignedVoiceToCharacter, designVoiceFromCharacterPersona } from "@/modules/voice/service";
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
vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}));

describe("Stage 3 Integration: Media & Creative Flows (FLOW-003, 004, 005, 006, 008, 013)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let ownerId: string;
  let reviewerId: string;
  let universeId: string;
  let tinyPng: Buffer;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    tinyPng = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 24, g: 92, b: 64, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const owner = await fixture(setup.db);
    ownerId = owner.account.id;
    await grantPlan(setup.db, ownerId, "studio");
    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, ownerId, "TOPUP", `s3-media-topup-${ownerId}`, 500, null, "mock");
    });

    const [rev] = await setup.db
      .insert(user)
      .values({
        name: "Stage3 Reviewer",
        email: `s3-rev-${randomUUID().slice(0, 8)}@example.test`,
        role: "user",
        emailVerified: true,
      })
      .returning();
    reviewerId = rev!.id;

    const u = await createUniverse(ownerId, {
      name: "Stage 3 Media World",
      description: "Testing creative flows end-to-end",
      genre: "Fantasy",
      projectLanguage: "en",
      template: "blank",
    });
    universeId = u.id;

    const invite = await createInvitation(ownerId, universeId, { email: rev!.email, role: "reviewer" }, "en");
    await acceptInvitation(reviewerId, invite.invitePath.split("/").pop()!);
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function seedStoredImage(opts: {
    assetType?: "image" | "video" | "audio";
    mime?: string;
    bytes?: number;
    tags?: string[];
    approvedAt?: Date | null;
    archivedAt?: Date | null;
    generationJobId?: string | null;
  } = {}) {
    const id = randomUUID();
    const assetType = opts.assetType ?? "image";
    const mime = opts.mime ?? (assetType === "video" ? "video/mp4" : assetType === "audio" ? "audio/mpeg" : "image/png");
    const files = await imageFiles(ownerId, universeId, id, true);
    const buf = opts.bytes ? Buffer.alloc(opts.bytes, 1) : tinyPng;
    await writeFile(files.original, buf);
    await setup.db.insert(storedImages).values({
      id,
      ownerUserId: ownerId,
      universeId,
      generationJobId: opts.generationJobId ?? null,
      assetType,
      originalName: `${id}.${assetType === "video" ? "mp4" : assetType === "audio" ? "mp3" : "png"}`,
      mime,
      bytes: buf.byteLength,
      sha256: id.replaceAll("-", "").padEnd(64, "0"),
      width: assetType === "image" ? 16 : assetType === "video" ? 1280 : null,
      height: assetType === "image" ? 16 : assetType === "video" ? 720 : null,
      durationMs: assetType === "video" || assetType === "audio" ? 2000 : null,
      tags: opts.tags ?? [],
      readyAt: new Date(),
      approvedAt: opts.approvedAt === undefined ? new Date() : opts.approvedAt,
      archivedAt: opts.archivedAt ?? null,
    });
    return id;
  }

  it("FLOW-003: mock audio-voice-design populates generatedVoiceId in job detail/list and binds to character with sampleAssetId", async () => {
    const ch = await createCharacter(ownerId, universeId, {
      name: "Lyra",
      identity: "Silver-tongued chronicler",
      appearance: "Emerald cloak",
      label: "Base",
      imageId: null,
    });

    const queued = await designVoiceFromCharacterPersona(
      ownerId,
      ch.id,
      { customVibe: "Warm contralto with calm mysterious storytelling cadence" },
      `vd-${randomUUID()}`,
    );
    expect("jobId" in queued && queued.jobId).toBeTruthy();
    const jobId = (queued as { jobId: string }).jobId;

    await processGeneration(setup.db, jobId);

    const detail = await getJob(setup.db, ownerId, jobId);
    expect(detail.status).toBe("COMPLETED");
    expect(detail.generatedVoiceId).toBeTruthy();
    expect(detail.assetId).toBeTruthy();

    const listing = await listJobs(setup.db, ownerId, { limit: 20 });
    const listedJob = listing.items.find((j) => j.id === jobId);
    expect(listedJob?.generatedVoiceId).toBe(detail.generatedVoiceId);

    const bound = await bindDesignedVoiceToCharacter(ownerId, ch.id, {
      providerVoiceId: detail.generatedVoiceId!,
      sampleAssetId: detail.assetId!,
      language: "en",
      vibeNotes: "Bound from designed preview",
    });
    expect(bound.providerVoiceId).toBeTruthy();
    expect(bound.profileId).toBeTruthy();
    expect(bound.versionId).toBeTruthy();
  });

  it("FLOW-004: approving a characterVideoId candidate auto-binds characterVersions.profile.videoIdAssetId and records characterHistory", async () => {
    const ch = await createCharacter(ownerId, universeId, {
      name: "Veyra",
      identity: "Sky navigator",
      appearance: "Brass goggles",
      label: "Base",
      imageId: null,
    });

    const [quote] = await setup.db
      .insert(generationQuotes)
      .values({
        ownerUserId: ownerId,
        universeId,
        kind: "video",
        modelCode: "video-veo-fast",
        modelVersion: 1,
        credits: 10,
        prompt: "Character turnaround video ID",
        parameters: {
          feature: "character",
          characterVersionId: ch.versionId,
          targetSlot: "characterVideoId",
          prompt: "Character turnaround video ID",
        },
        estimatedStorageBytes: 50_000,
        expiresAt: new Date(Date.now() + 600_000),
      })
      .returning({ id: generationQuotes.id });

    const [vidJob] = await setup.db
      .insert(generationJobs)
      .values({
        ownerUserId: ownerId,
        universeId,
        quoteId: quote!.id,
        idempotencyKey: `vid-id-${randomUUID()}`,
        status: "COMPLETED",
      })
      .returning({ id: generationJobs.id });

    const videoAssetId = await seedStoredImage({
      assetType: "video",
      mime: "video/mp4",
      approvedAt: null,
      generationJobId: vidJob!.id,
    });

    await approveImage(ownerId, videoAssetId);

    const [ver] = await setup.db
      .select({ profile: characterVersions.profile })
      .from(characterVersions)
      .where(eq(characterVersions.id, ch.versionId));
    expect(ver?.profile?.videoIdAssetId).toBe(videoAssetId);

    const hist = await setup.db
      .select({ id: characterHistory.id })
      .from(characterHistory)
      .where(eq(characterHistory.characterId, ch.id));
    expect(hist.length).toBeGreaterThanOrEqual(2);
  });

  it("FLOW-005: hides internal inpaint-mask assets from library queries and cleans them up after terminal job settlement", async () => {
    const baseAssetId = await seedStoredImage({ tags: ["hero"] });
    const maskAssetId = await seedStoredImage({ tags: ["inpaint-mask"] });

    // Hidden from both browseAssets and listImages
    const browsed = await browseAssets(ownerId, universeId, assetQuery.parse({}));
    expect(browsed.items.map((a) => a.id)).toContain(baseAssetId);
    expect(browsed.items.map((a) => a.id)).not.toContain(maskAssetId);

    const listed = await listImages(ownerId, universeId);
    expect(listed.map((a) => a.id)).not.toContain(maskAssetId);

    // Run a real mock generation job referencing maskAssetId via createQuote + submitJob;
    // post-settlement cleanup should delete the internal inpaint-mask row.
    const quote = await createQuote(setup.db, ownerId, {
      universeId,
      kind: "image",
      modelCode: "image-nano-banana-3",
      referenceSelection: "manual",
      referenceVersionIds: [baseAssetId],
      parameters: {
        prompt: "Replace sky with aurora",
        inpaintMaskAssetId: maskAssetId,
      },
    });
    const submitted = await submitJob(
      setup.db,
      ownerId,
      { quoteId: quote.quoteId, acknowledgedWarningIds: [] },
      `inpaint-${randomUUID()}`,
    );

    await processGeneration(setup.db, submitted.jobId);

    const [remainingMask] = await setup.db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.id, maskAssetId));
    expect(remainingMask).toBeUndefined();
  });

  it("FLOW-006: wires sourceStoryId into trailer beats, marks storyDeleted on soft-delete, and deletes trailer with authz", async () => {
    const sourceStory = await createStory(ownerId, universeId, {
      title: "Storm Over Lantern Bay",
      synopsis: "A fleet races a rising typhoon.",
    });
    const sourceScene = await createScene(ownerId, sourceStory.id, {
      title: "Harbor Departure",
      summary: "Sails unfurl as thunder cracks",
      locationVersionId: null,
    });
    const storyMediaId = await seedStoredImage({ tags: ["harbor"] });
    await createShot(ownerId, sourceScene.id, {
      title: "Sails Up",
      action: "Crew hoists main sail",
      camera: "Wide",
      durationMs: 2500,
      characterVersionId: null,
      production: { pictureId: storyMediaId },
    });

    const generated = await generateUniverseTrailer(ownerId, universeId, {
      sourceStoryId: sourceStory.id,
      preset: "higgsfield_hype",
      mode: "remix_existing",
      autoMode: false,
      targetDurationSec: 12,
      aspectRatio: "16:9",
      includeKineticTitles: true,
      tagline: "",
      ctaText: "",
      language: "en",
    });
    expect(generated.trailer.title).toContain("Storm Over Lantern Bay");

    const beforeDelete = await listUniverseTrailers(ownerId, universeId);
    const foundBefore = beforeDelete.find((t) => t.id === generated.trailer.id);
    expect(foundBefore?.storyId).toBe(generated.storyId);
    expect(foundBefore?.storyDeleted).toBe(false);

    // Soft-delete the generated trailer story -> listUniverseTrailers marks storyDeleted=true & storyId=null
    const [trailerStoryRow] = await setup.db
      .select({ revision: stories.revision })
      .from(stories)
      .where(eq(stories.id, generated.storyId));
    await editStory(ownerId, generated.storyId, { revision: trailerStoryRow!.revision });
    const afterStoryDelete = await listUniverseTrailers(ownerId, universeId);
    const foundAfter = afterStoryDelete.find((t) => t.id === generated.trailer.id);
    expect(foundAfter?.storyId).toBeNull();
    expect(foundAfter?.storyDeleted).toBe(true);

    // Reviewer cannot delete trailer
    await expect(deleteUniverseTrailer(reviewerId, universeId, generated.trailer.id)).rejects.toMatchObject({
      status: 404,
    });

    // Owner can delete trailer
    const removed = await deleteUniverseTrailer(ownerId, universeId, generated.trailer.id);
    expect(removed).toEqual({ id: generated.trailer.id, deleted: true });
    const afterRemove = await listUniverseTrailers(ownerId, universeId);
    expect(afterRemove.find((t) => t.id === generated.trailer.id)).toBeUndefined();
  });

  it("FLOW-008: permanently deletes archived unreferenced assets, rejects active/referenced, updates usage, and purges >30d in housekeeping", async () => {
    const activeAsset = await seedStoredImage({ bytes: 4096 });
    const referencedAsset = await seedStoredImage({ bytes: 4096 });
    const oldArchivedAsset = await seedStoredImage({
      bytes: 4096,
      archivedAt: new Date(Date.now() - 35 * 86_400_000),
    });

    // Rejects active (unarchived) asset
    await expect(deleteArchivedAsset(ownerId, activeAsset)).rejects.toMatchObject({
      status: 409,
      code: "ASSET_NOT_ARCHIVED",
    });

    // Reference an asset from a character, archive it directly, then confirm delete rejects ASSET_IN_USE
    const charRef = await createCharacter(ownerId, universeId, {
      name: "Portrait Keeper",
      identity: "Guardian",
      appearance: "Stone",
      label: "Base",
      imageId: referencedAsset,
    });
    await setup.db
      .update(storedImages)
      .set({ archivedAt: new Date() })
      .where(eq(storedImages.id, referencedAsset));
    await expect(deleteArchivedAsset(ownerId, referencedAsset)).rejects.toMatchObject({
      status: 409,
      code: "ASSET_IN_USE",
    });

    // Archive activeAsset, verify archivedStorageBytes increases, then permanently delete it
    await organizeAsset(ownerId, activeAsset, { archived: true });
    const usageBefore = await readUsage(setup.db, ownerId);
    expect(usageBefore.archivedStorageBytes).toBeGreaterThanOrEqual(4096);

    await deleteArchivedAsset(ownerId, activeAsset);
    const usageAfter = await readUsage(setup.db, ownerId);
    expect(usageAfter.archivedStorageBytes).toBeLessThan(usageBefore.archivedStorageBytes);
    expect(usageAfter.storageBytes).toBeLessThan(usageBefore.storageBytes);

    // Bulk delete archived unreferenced asset
    const bulkTarget = await seedStoredImage({ bytes: 2048 });
    await organizeAsset(ownerId, bulkTarget, { archived: true });
    const bulkRes = await bulkOrganizeAssets(ownerId, universeId, { action: "delete", ids: [bulkTarget] });
    expect(bulkRes.updated).toBe(1);

    // Housekeeping auto-purges archived unreferenced assets older than 30 days
    const report = await runStorageHousekeeping(setup.db);
    expect(report.purgedArchivedAssets).toBeGreaterThanOrEqual(1);
    const [goneOld] = await setup.db
      .select({ id: storedImages.id })
      .from(storedImages)
      .where(eq(storedImages.id, oldArchivedAsset));
    expect(goneOld).toBeUndefined();

    // Clean up charRef so later tests stay clean
    await deleteCharacter(ownerId, charRef.id);
  });

  it("FLOW-013: deleteCharacter and deleteLocation block active shot/scene usage and hard-delete cleanly once unlinked", async () => {
    const ch = await createCharacter(ownerId, universeId, {
      name: "Deletable Hero",
      identity: "Wanderer",
      appearance: "Dusty coat",
      label: "Base",
      imageId: null,
    });
    const loc = await createLocation(ownerId, universeId, {
      name: "Deletable Ruins",
      description: "Collapsed archway",
      imageId: null,
    });

    const st = await createStory(ownerId, universeId, { title: "Guard Story", synopsis: "Checks FK guards" });
    const sc = await createScene(ownerId, st.id, {
      title: "Ruins Arrival",
      summary: "Arriving",
      locationVersionId: loc.versionId,
    });
    await createShot(ownerId, sc.id, {
      title: "Hero Enters",
      action: "Steps through arch",
      camera: "Medium",
      durationMs: 2000,
      characterVersionId: ch.versionId,
    });

    // Reviewer cannot delete either
    await expect(deleteCharacter(reviewerId, ch.id)).rejects.toMatchObject({ status: 404 });
    await expect(deleteLocation(reviewerId, loc.id)).rejects.toMatchObject({ status: 404 });

    // Owner blocked while active shot/scene references them
    await expect(deleteCharacter(ownerId, ch.id)).rejects.toMatchObject({
      status: 409,
      code: "CHARACTER_IN_USE",
    });
    await expect(deleteLocation(ownerId, loc.id)).rejects.toMatchObject({
      status: 409,
      code: "LOCATION_IN_USE",
    });

    // Soft-deleting the story clears active usage; deleteCharacter & deleteLocation should nullify soft-deleted refs and succeed
    const [currentStory] = await setup.db
      .select({ revision: stories.revision })
      .from(stories)
      .where(eq(stories.id, st.id));
    await editStory(ownerId, st.id, { revision: currentStory!.revision });

    const deletedChar = await deleteCharacter(ownerId, ch.id);
    expect(deletedChar).toEqual({ id: ch.id, deleted: true });
    const [charRow] = await setup.db.select({ id: characters.id }).from(characters).where(eq(characters.id, ch.id));
    expect(charRow).toBeUndefined();

    const deletedLoc = await deleteLocation(ownerId, loc.id);
    expect(deletedLoc).toEqual({ id: loc.id, deleted: true });
    const [locRow] = await setup.db.select({ id: locations.id }).from(locations).where(eq(locations.id, loc.id));
    expect(locRow).toBeUndefined();

    // Soft-deleted scene/shot FKs were safely nullified without FK violations
    const [softScene] = await setup.db
      .select({ locationVersionId: scenes.locationVersionId })
      .from(scenes)
      .where(and(eq(scenes.id, sc.id)));
    expect(softScene?.locationVersionId).toBeNull();
    const [softShot] = await setup.db
      .select({ characterVersionId: shots.characterVersionId })
      .from(shots)
      .where(eq(shots.sceneId, sc.id));
    expect(softShot?.characterVersionId).toBeNull();
  });
});
