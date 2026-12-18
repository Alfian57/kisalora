import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { mockSubscriptions, plans } from "@/db/schema";
import { eq } from "drizzle-orm";
import { createQuote, submitJob } from "@/modules/generation/service";
import { quoteInput } from "@/modules/generation/contracts";
import { editScene, editShot, reorderScenes } from "@/modules/story/editing";
import { createScene, createShot, createStory, readStoryboard } from "@/modules/story/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("storyboard editing and generation with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); state.db = setup.db; });
  afterAll(async () => { state.db = null; await setup?.close(); });

  it("reorders owned scenes, preserves retained positions, and rejects stale or foreign changes", async () => {
    const { account, project } = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    const story = await createStory(account.id, project.id, { title: "The archive", synopsis: "" });
    const first = await createScene(account.id, story.id, { title: "First", summary: "", locationVersionId: null });
    const second = await createScene(account.id, story.id, { title: "Second", summary: "", locationVersionId: null });
    const before = await readStoryboard(account.id, story.id);
    await expect(reorderScenes(outsider.account.id, story.id, { ids: [second.id, first.id], revision: before.revision }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await reorderScenes(account.id, story.id, { ids: [second.id, first.id], revision: before.revision });
    await expect(reorderScenes(account.id, story.id, { ids: [first.id, second.id], revision: before.revision }))
      .rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    const ordered = await readStoryboard(account.id, story.id);
    expect(ordered.scenes.map(({ id }) => id)).toEqual([second.id, first.id]);
    await editScene(account.id, first.id, { revision: first.revision });
    const third = await createScene(account.id, story.id, { title: "Third", summary: "", locationVersionId: null });
    expect(third.position).toBeGreaterThan(2);
    expect((await readStoryboard(account.id, story.id)).scenes.map(({ id }) => id)).toEqual([second.id, third.id]);
  });

  it("requires acknowledgement of current warnings and expires the quote when the storyboard changes", async () => {
    const { account, project } = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 600_000),
    });
    const story = await createStory(account.id, project.id, { title: "The archive", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "Library", summary: "", locationVersionId: null });
    const fields = { title: "The gate", action: "Reveal the gate", camera: "wide", durationMs: 5000, characterVersionId: null };
    const shot = await createShot(account.id, scene.id, fields);
    const input = quoteInput.parse({
      universeId: project.id, shotId: shot.id, modelCode: "image-draft", kind: "image", parameters: { prompt: "A warm light" },
    });
    const quote = await createQuote(setup.db, account.id, input);
    expect(quote.warnings.map(({ code }) => code)).toEqual(["missingLocation", "missingCharacter"]);
    await expect(submitJob(setup.db, account.id, { quoteId: quote.quoteId, acknowledgedWarningIds: [] }, randomUUID()))
      .rejects.toMatchObject({ code: "CONTINUITY_WARNING" });
    await editShot(account.id, shot.id, { ...fields, revision: shot.revision, camera: "close-up" });
    await expect(submitJob(setup.db, account.id, {
      quoteId: quote.quoteId, acknowledgedWarningIds: quote.warnings.map(({ id }) => id),
    }, randomUUID())).rejects.toMatchObject({ code: "QUOTE_EXPIRED" });
    const revised = await createQuote(setup.db, account.id, input);
    await expect(submitJob(setup.db, account.id, {
      quoteId: revised.quoteId, acknowledgedWarningIds: revised.warnings.map(({ id }) => id),
    }, randomUUID())).resolves.toMatchObject({ creditsReserved: 2 });
    const acknowledged = await createQuote(setup.db, account.id, input);
    expect(acknowledged.warnings.every((warning) => warning.acknowledged)).toBe(true);
  });
});
