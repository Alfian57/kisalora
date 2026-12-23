import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import {
  mockSubscriptions,
  plans,
  storedImages,
  universeMembers,
} from "@/db/schema";
import { createScene, createShot, createStory } from "@/modules/story/service";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import {
  createCheckpoint,
  readTimeline,
  restoreCheckpoint,
  saveTimeline,
} from "@/modules/timeline/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("persistent story timelines with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });
  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  async function grantSequencer(ownerId: string, code: (typeof plans.$inferSelect)["code"] = "starter") {
    const [plan] = await setup.db.select().from(plans).where(eq(plans.code, code));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: ownerId,
      planId: plan.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });
  }

  async function projectStory(ownerId: string, universeId: string, title = "The Archive") {
    const story = await createStory(ownerId, universeId, { title, synopsis: "" });
    const scene = await createScene(ownerId, story.id, { title: "The library", summary: "", locationVersionId: null });
    const shot = await createShot(ownerId, scene.id, {
      title: "The entrance",
      action: "The door opens.",
      camera: "wide",
      durationMs: 5000,
      characterVersionId: null,
    });
    return { story, scene, shot };
  }

  async function videoAsset(ownerId: string, universeId: string, changes: Partial<typeof storedImages.$inferInsert> = {}) {
    const [asset] = await setup.db.insert(storedImages).values({
      ownerUserId: ownerId,
      universeId,
      assetType: "video",
      originalName: "archive.mp4",
      mime: "video/mp4",
      bytes: 2048,
      sha256: "a".repeat(64),
      width: 320,
      height: 180,
      durationMs: 5000,
      readyAt: new Date(),
      ...changes,
    }).returning();
    return asset;
  }

  it("saves revisions, lists checkpoints, restores an immutable checkpoint, and rejects stale writes", async () => {
    const { account, project } = await fixture(setup.db);
    await grantSequencer(account.id);
    const { story, shot } = await projectStory(account.id, project.id);
    const asset = await videoAsset(account.id, project.id);
    const initial = await readTimeline(account.id, story.id);
    expect(initial).toMatchObject({ revision: 0, composition: { aspectRatio: "16:9", clips: [] }, checkpoints: [] });

    const composition = emptyComposition();
    composition.clips = [{ ...createClip("V1", 0, 4000, asset.id), shotId: shot.id }];
    const saved = await saveTimeline(account.id, story.id, { revision: 0, composition });
    expect(saved).toMatchObject({ revision: 1, composition: { clips: [{ assetId: asset.id, shotId: shot.id }] } });

    const checkpoint = await createCheckpoint(account.id, story.id, { revision: 1, name: "Entrance cut" });
    expect(checkpoint).toMatchObject({ name: "Entrance cut", revision: 1, id: expect.any(String) });
    const nextComposition = { ...composition, aspectRatio: "1:1" as const };
    await saveTimeline(account.id, story.id, { revision: 1, composition: nextComposition });
    await expect(saveTimeline(account.id, story.id, { revision: 1, composition })).rejects.toMatchObject({
      status: 409,
      code: "REVISION_CONFLICT",
    });

    const restored = await restoreCheckpoint(account.id, story.id, checkpoint.id, 2);
    expect(restored).toMatchObject({ revision: 3, composition: { aspectRatio: "16:9", clips: [{ assetId: asset.id }] } });
    expect(await readTimeline(account.id, story.id)).toMatchObject({
      revision: 3,
      checkpoints: [{ id: checkpoint.id, name: "Entrance cut", revision: 1 }],
    });
  });

  it("allows project editors to edit, lets reviewers read, and hides timelines from other accounts", async () => {
    const { account: owner, project } = await fixture(setup.db);
    await grantSequencer(owner.id);
    const editor = await fixture(setup.db);
    const reviewer = await fixture(setup.db);
    await setup.db.insert(universeMembers).values([
      { universeId: project.id, userId: editor.account.id, role: "editor", invitedBy: owner.id },
      { universeId: project.id, userId: reviewer.account.id, role: "reviewer", invitedBy: owner.id },
    ]);
    const { story } = await projectStory(owner.id, project.id);

    expect(await readTimeline(editor.account.id, story.id)).toMatchObject({ revision: 0 });
    expect(await readTimeline(reviewer.account.id, story.id)).toMatchObject({ revision: 0 });
    await expect(readTimeline(randomUUID(), story.id)).rejects.toMatchObject({ status: 404 });
    const composition = emptyComposition();
    composition.clips = [{ ...createClip("C1", 0, 1000, null, "The Archive"), text: "The Archive" }];
    await expect(saveTimeline(reviewer.account.id, story.id, { revision: 0, composition })).rejects.toMatchObject({ status: 404 });
    await expect(saveTimeline(editor.account.id, story.id, { revision: 0, composition })).resolves.toMatchObject({ revision: 1 });
  });

  it("allows explorer accounts to edit timelines, enforces sequencer entitlement when disabled, and validates asset ownership, project, readiness, archive state, and lane type", async () => {
    const { account, project } = await fixture(setup.db);
    const { story } = await projectStory(account.id, project.id);
    const composition = emptyComposition();
    composition.clips = [{ ...createClip("C1", 0, 1000, null, "A caption"), text: "A caption" }];
    const savedOnExplorer = await saveTimeline(account.id, story.id, { revision: 0, composition });
    expect(savedOnExplorer.revision).toBe(1);

    const [explorerPlan] = await setup.db.select().from(plans).where(eq(plans.code, "explorer"));
    await setup.db.update(plans)
      .set({ limits: { ...explorerPlan.limits, sequencer: false } })
      .where(eq(plans.id, explorerPlan.id));
    await expect(saveTimeline(account.id, story.id, { revision: 1, composition })).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
    });
    await setup.db.update(plans)
      .set({ limits: explorerPlan.limits })
      .where(eq(plans.id, explorerPlan.id));

    await grantSequencer(account.id);
    const foreign = await fixture(setup.db);
    const foreignAsset = await videoAsset(foreign.account.id, foreign.project.id);
    const sameOwnerOtherProject = await videoAsset(account.id, foreign.project.id);
    const unreadyAsset = await videoAsset(account.id, project.id, {
      originalName: null,
      mime: null,
      sha256: null,
      width: null,
      height: null,
      durationMs: null,
      readyAt: null,
    });
    const archivedAsset = await videoAsset(account.id, project.id, { archivedAt: new Date() });

    for (const id of [foreignAsset.id, sameOwnerOtherProject.id, unreadyAsset.id, archivedAsset.id]) {
      const invalid = emptyComposition();
      invalid.clips = [createClip("V1", 0, 1000, id)];
      await expect(saveTimeline(account.id, story.id, { revision: 1, composition: invalid })).rejects.toMatchObject({ status: 404 });
    }

    const usableVideo = await videoAsset(account.id, project.id);
    const wrongLane = emptyComposition();
    wrongLane.clips = [createClip("A1", 0, 1000, usableVideo.id)];
    await expect(saveTimeline(account.id, story.id, { revision: 1, composition: wrongLane })).rejects.toMatchObject({
      status: 422,
      code: "INVALID_TIMELINE",
    });
  });

  it("rejects a shot reference from another story in the same project", async () => {
    const { account, project } = await fixture(setup.db);
    await grantSequencer(account.id);
    const first = await projectStory(account.id, project.id, "First film");
    const second = await projectStory(account.id, project.id, "Second film");
    const asset = await videoAsset(account.id, project.id);
    const composition = emptyComposition();
    composition.clips = [{ ...createClip("V1", 0, 1000, asset.id), shotId: second.shot.id }];

    await expect(saveTimeline(account.id, first.story.id, { revision: 0, composition })).rejects.toMatchObject({ status: 404 });
    const saved = await saveTimeline(account.id, second.story.id, { revision: 0, composition });
    expect(saved.revision).toBe(1);
  });
});
