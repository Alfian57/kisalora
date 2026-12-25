import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { fixture, startTestDatabase } from "./database";
import { createScene, createShot, createStory, readStoryboard } from "@/modules/story/service";
import { createDialogueLine, deleteDialogueLine, listDialogueLines, updateDialogueLine } from "@/modules/story/dialogue";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("shot dialogue", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); state.db = setup.db; });
  afterAll(async () => { state.db = null; await setup?.close(); });

  async function seedShot() {
    const { account, project } = await fixture(setup.db);
    const story = await createStory(account.id, project.id, { title: "A quiet arrival", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "The station", summary: "", locationVersionId: null });
    const shot = await createShot(account.id, scene.id, {
      title: "The doors open", action: "The carriage doors open.", camera: "", durationMs: 5000, characterVersionId: null,
    });
    const input = {
      shotId: shot.id, speaker: "Mira", text: "We made it.", spokenLanguage: "id-ID",
      voiceProfileCode: "licensed-default", voiceProfileVersion: 2, startMs: 1200, endMs: 3100,
    };
    return { account, project, story, scene, shot, input };
  }

  it("stores localized voice timing and includes dialogue in the storyboard", async () => {
    const { account, story, input } = await seedShot();
    const line = await createDialogueLine(account.id, story.id, input);

    expect(line.spokenLanguage).toBe("id-ID");
    expect(await listDialogueLines(account.id, story.id)).toMatchObject([{ text: "We made it." }]);
    expect((await readStoryboard(account.id, story.id)).scenes[0]?.shots[0]?.dialogue).toMatchObject([{ speaker: "Mira" }]);
  });

  it("blocks outsiders from reading or updating another creator's dialogue", async () => {
    const { account, story, input } = await seedShot();
    const outsider = await fixture(setup.db);
    const line = await createDialogueLine(account.id, story.id, input);

    await expect(listDialogueLines(outsider.account.id, story.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateDialogueLine(outsider.account.id, line.id, { ...input, revision: line.revision }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("enforces optimistic revision locking on update and deletes cleanly", async () => {
    const { account, story, input } = await seedShot();
    const line = await createDialogueLine(account.id, story.id, input);
    const updated = await updateDialogueLine(account.id, line.id, { ...input, text: "Kita sampai.", revision: line.revision });

    await expect(updateDialogueLine(account.id, line.id, { ...input, revision: line.revision }))
      .rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    expect(await deleteDialogueLine(account.id, updated.id)).toMatchObject({ deleted: true });
    expect(await listDialogueLines(account.id, story.id)).toEqual([]);
  });

  it("rejects dialogue timing beyond the shot duration", async () => {
    const { account, project } = await fixture(setup.db);
    const story = await createStory(account.id, project.id, { title: "The crossing", synopsis: "" });
    const scene = await createScene(account.id, story.id, { title: "A bridge", summary: "", locationVersionId: null });
    const shot = await createShot(account.id, scene.id, {
      title: "One step", action: "Step forward.", camera: "", durationMs: 1000, characterVersionId: null,
    });
    await expect(createDialogueLine(account.id, story.id, {
      shotId: shot.id, speaker: "Mira", text: "Wait.", spokenLanguage: "en", voiceProfileCode: "default",
      voiceProfileVersion: 1, startMs: 900, endMs: 1100,
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
