import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { characterReferenceSlots, user } from "@/db/schema";
import { listAssets } from "@/modules/asset/service";
import { listStories } from "@/modules/story/service";
import { validateSources } from "@/modules/timeline/composition";
import { readTimeline } from "@/modules/timeline/service";
import { getUniverseAnalytics } from "@/modules/universe/analytics";
import { createProjectFolder, getStudioSidebarData } from "@/modules/universe/hub";
import { ensureWelcomeSampleProject } from "@/modules/universe/onboarding";
import { createUniverse, deleteUniverse, listUniverses } from "@/modules/universe/service";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("welcome sample project onboarding", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("seeds 1 rich film sample project once for a new Explorer user, allows deleting it, and lets them create a new project without re-seeding", async () => {
    const [newUser] = await setup.db.insert(user).values({
      name: "First Time Creator",
      email: "first-time@example.test",
      emailVerified: true,
      locale: "id",
    }).returning({ id: user.id });

    // First Studio visit auto-seeds the complete film sample project within Explorer (1-project) limits
    const seededId = await ensureWelcomeSampleProject(newUser.id, "id");
    expect(seededId).toBeTruthy();

    const analytics = await getUniverseAnalytics(newUser.id, seededId!);
    expect(analytics.plan).toBe("explorer");
    expect(analytics.totals).toMatchObject({
      characters: 3,
      charactersWithPersona: 3,
      approvedCharacters: 3,
      characterRelationships: 3,
      places: 3,
      placesWithDetails: 3,
      placesOnMap: 3,
      placeConnections: 2,
      worldRecords: 5,
      worldRecordsWithDetails: 5,
      stories: 1,
      scenes: 3,
      shots: 8,
      approvedShots: 8,
      dialogues: 3,
      storyboardMs: 47_000,
      timelineMs: 47_000,
    });
    expect(analytics.media.byType.image.count).toBe(19);
    expect(analytics.media.byType.video.count).toBe(8);
    expect(analytics.media.byType.audio.count).toBe(2);

    const refSlots = await setup.db.select().from(characterReferenceSlots);
    expect(refSlots).toHaveLength(6);
    expect(refSlots.every((slot) => slot.notes.trim().length > 0)).toBe(true);

    // Verify Editor timeline passes full source validation across V1, T1, C1, A1, and A2 (2-layer audio + J-Cut)
    const [story] = await listStories(newUser.id, seededId!);
    const timeline = await readTimeline(newUser.id, story.id);
    const assets = await listAssets(newUser.id, seededId!);
    const tracksUsed = new Set(timeline.composition.clips.map((c) => c.trackId));
    expect(tracksUsed).toEqual(new Set(["V1", "T1", "C1", "A1", "A2"]));
    expect(validateSources(
      timeline.composition,
      assets.map((a) => ({ id: a.id, type: a.assetType, durationMs: a.durationMs })),
    )).toBe(true);

    // Calling onboarding again is strictly idempotent
    const secondAttempt = await ensureWelcomeSampleProject(newUser.id, "id");
    expect(secondAttempt).toBeNull();

    // Persistent Studio Hub sidebar data reflects seeded project, templates, and private folders
    const folder = await createProjectFolder(newUser.id, "Film Pendek");
    const sidebar = await getStudioSidebarData(newUser.id);
    expect(sidebar.counts).toEqual({
      all: 1,
      favorites: 0,
      shared: 0,
      archived: 0,
      templates: 2,
    });
    expect(sidebar.folders).toEqual([{ id: folder.id, name: "Film Pendek" }]);

    // Explorer 3-project limit allows 2 original projects alongside the welcome sample
    await createUniverse(newUser.id, {
      name: "My Own World 1",
      description: "",
      genre: "Sci-Fi",
      projectLanguage: "id",
      template: "blank",
    });
    await createUniverse(newUser.id, {
      name: "My Own World 2",
      description: "",
      genre: "Mystery",
      projectLanguage: "id",
      template: "blank",
    });
    await expect(createUniverse(newUser.id, {
      name: "My Fourth World",
      description: "",
      genre: "Sci-Fi",
      projectLanguage: "id",
      template: "blank",
    })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Deleting the sample project frees 1 Explorer slot and NEVER auto-recreates the sample
    await deleteUniverse(newUser.id, seededId!);
    const afterDelete = await ensureWelcomeSampleProject(newUser.id, "id");
    expect(afterDelete).toBeNull();
    const afterDeleteList = await listUniverses(newUser.id, { limit: 10 });
    expect(afterDeleteList.items).toHaveLength(2);

    // User can now freely create a replacement project (back to 3 total)
    const ownProject = await createUniverse(newUser.id, {
      name: "Dunia Baru Saya",
      description: "Proyek pengganti contoh",
      genre: "Fantasi",
      projectLanguage: "id",
      template: "blank",
    });
    expect(ownProject.name).toBe("Dunia Baru Saya");
    const finalList = await listUniverses(newUser.id, { limit: 10 });
    expect(finalList.items).toHaveLength(3);
  });
});
