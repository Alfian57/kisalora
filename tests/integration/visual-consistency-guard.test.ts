import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  aiProviderConfigs,
  characters,
  characterVersions,
  generationJobs,
  generationQuotes,
  scenes,
  shots,
  storedImages,
  stories,
  universes,
  user,
} from "@/db/schema";
import { getAssetStorage, userMediaObjectKey } from "@/modules/asset/storage-adapter";
import { createCheckout, simulateCheckout } from "@/modules/billing/service";
import { analyzeShotVisualConsistency } from "@/modules/story/visual-consistency";
import { acceptInvitation, createInvitation } from "@/modules/universe/collaboration";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("visual-consistency live Vision LLM guards (BUG-043, TEST-P1-9)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let ownerId: string;
  let editorId: string;
  let universeId: string;
  let shotId: string;
  let storageDir: string;
  let prevRoot: string | undefined;
  let prevBackend: string | undefined;
  let prevLlmMode: string | undefined;

  beforeAll(async () => {
    prevRoot = process.env.STORAGE_ROOT;
    prevBackend = process.env.STORAGE_BACKEND;
    prevLlmMode = process.env.AI_LLM_PROVIDER_MODE;
    storageDir = await mkdtemp(join(tmpdir(), "kisalora-vc-"));
    process.env.STORAGE_ROOT = storageDir;
    process.env.STORAGE_BACKEND = "local";

    setup = await startTestDatabase();
    db = setup.db;
    state.db = db;

    const [owner, editor] = await db
      .insert(user)
      .values([
        { name: "VC Owner", email: "vc-owner@example.test", role: "user", emailVerified: true },
        { name: "VC Editor", email: "vc-editor@example.test", role: "user", emailVerified: true },
      ])
      .returning({ id: user.id });
    ownerId = owner!.id;
    editorId = editor!.id;

    const checkout = await createCheckout(db, ownerId, { kind: "subscription", code: "studio" }, `vc-studio-${Date.now()}`);
    await simulateCheckout(db, ownerId, checkout.id, "confirm");

    const [uni] = await db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "VC World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    universeId = uni!.id;

    const invite = await createInvitation(ownerId, universeId, { email: "vc-editor@example.test", role: "editor" }, "en");
    await acceptInvitation(editorId, invite.invitePath.split("/").pop()!);

    // Seed tiny valid PNG images for shot and character ref
    const png = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 40, g: 120, b: 80, alpha: 1 } },
    }).png().toBuffer();

    const now = new Date();
    const [shotImg, charImg] = await db
      .insert(storedImages)
      .values([
        {
          ownerUserId: ownerId,
          universeId,
          assetType: "image",
          mime: "image/png",
          bytes: png.length,
          width: 32,
          height: 32,
          readyAt: now,
          approvedAt: now,
          originalName: "shot.png",
          sha256: "a".repeat(64),
        },
        {
          ownerUserId: ownerId,
          universeId,
          assetType: "image",
          mime: "image/png",
          bytes: png.length,
          width: 32,
          height: 32,
          readyAt: now,
          approvedAt: now,
          originalName: "char.png",
          sha256: "b".repeat(64),
        },
      ])
      .returning({ id: storedImages.id });

    const storage = getAssetStorage();
    await storage.putBuffer(userMediaObjectKey(ownerId, universeId, "image", shotImg!.id), png, "image/png");
    await storage.putBuffer(userMediaObjectKey(ownerId, universeId, "image", charImg!.id), png, "image/png");
    await writeFile(join(storageDir, "ready"), "ok");

    const [ch] = await db.insert(characters).values({ universeId, name: "Alya" }).returning({ id: characters.id });
    const [chVer] = await db
      .insert(characterVersions)
      .values({ characterId: ch!.id, version: 1, identity: "Hero", imageId: charImg!.id, approvedAt: now })
      .returning({ id: characterVersions.id });
    const [st] = await db.insert(stories).values({ universeId, title: "S1", language: "en" }).returning({ id: stories.id });
    const [sc] = await db.insert(scenes).values({ storyId: st!.id, position: 1, title: "Sc1" }).returning({ id: scenes.id });
    const [sh] = await db
      .insert(shots)
      .values({
        sceneId: sc!.id,
        position: 1,
        title: "Sh1",
        action: "Alya looks toward the forest gate.",
        durationMs: 4000,
        characterVersionId: chVer!.id,
        production: { pictureId: shotImg!.id },
      })
      .returning({ id: shots.id });
    shotId = sh!.id;

    await db
      .insert(aiProviderConfigs)
      .values({
        provider: "vertex",
        enabled: true,
        billingMode: "postpaid",
        dailyBudgetMicroUsd: 10_000_000,
        monthlyBudgetMicroUsd: 100_000_000,
        maxJobMicroUsd: 1_000_000,
      })
      .onConflictDoUpdate({
        target: aiProviderConfigs.provider,
        set: { enabled: true, dailyBudgetMicroUsd: 10_000_000, monthlyBudgetMicroUsd: 100_000_000, maxJobMicroUsd: 1_000_000 },
      });
  });

  beforeEach(() => {
    process.env.AI_LLM_PROVIDER_MODE = "live";
  });

  afterEach(async () => {
    await db.update(universes).set({ archivedAt: null }).where(eq(universes.id, universeId));
  });

  afterAll(async () => {
    state.db = null;
    if (prevRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevRoot;
    if (prevBackend === undefined) delete process.env.STORAGE_BACKEND;
    else process.env.STORAGE_BACKEND = prevBackend;
    if (prevLlmMode === undefined) delete process.env.AI_LLM_PROVIDER_MODE;
    else process.env.AI_LLM_PROVIDER_MODE = prevLlmMode;
    await rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
    await setup?.close();
  });

  it("blocks editor and archived universe from invoking live Vision LLM and creates zero synthetic generationQuotes/Jobs", async () => {
    // Editor must fall back to sharp_heuristic (never spends owner's Vertex budget)
    const editorReport = await analyzeShotVisualConsistency(editorId, shotId, { providerProcessingAccepted: true });
    expect(editorReport.mode).toBe("sharp_heuristic");

    // Archived universe must also fall back to sharp_heuristic even for owner
    await db.update(universes).set({ archivedAt: new Date() }).where(eq(universes.id, universeId));
    const archivedReport = await analyzeShotVisualConsistency(ownerId, shotId, { providerProcessingAccepted: true });
    expect(archivedReport.mode).toBe("sharp_heuristic");

    // Confirm zero synthetic generationQuotes/generationJobs rows were created
    const quotes = await db
      .select()
      .from(generationQuotes)
      .where(and(eq(generationQuotes.ownerUserId, ownerId), eq(generationQuotes.shotId, shotId)));
    const jobs = await db
      .select()
      .from(generationJobs)
      .where(and(eq(generationJobs.ownerUserId, ownerId), eq(generationJobs.universeId, universeId)));
    expect(quotes).toHaveLength(0);
    expect(jobs).toHaveLength(0);
  });
});
