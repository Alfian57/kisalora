import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { createStory } from "@/modules/story/service";
import {
  acceptInvitation, createInvitation, listCollaborators, removeCollaborator, revokeInvitation,
} from "@/modules/universe/collaboration";
import { getUniverse, listUniverses } from "@/modules/universe/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("project collaboration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); state.db = setup.db; });
  afterAll(async () => { state.db = null; await setup?.close(); });

  it("accepts email-bound editor links, shares project access, and revokes editor access", async () => {
    const owner = await fixture(setup.db);
    const editor = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: editor.account.email, role: "editor",
    }, "en");
    const token = invitation.invitePath.split("/").at(-1)!;
    await expect(acceptInvitation(editor.account.id, "x".repeat(40))).rejects.toMatchObject({ status: 404 });
    await expect(acceptInvitation(outsider.account.id, token)).rejects.toMatchObject({ status: 404 });
    await expect(acceptInvitation(editor.account.id, token)).resolves.toMatchObject({ role: "editor", universeId: owner.project.id });
    const editorProjects = await listUniverses(editor.account.id, { limit: 20 });
    expect(editorProjects.items.map(({ id }) => id).sort()).toEqual([editor.project.id, owner.project.id].sort());
    await expect(getUniverse(editor.account.id, owner.project.id)).resolves.toMatchObject({ ownerUserId: owner.account.id });
    await createStory(editor.account.id, owner.project.id, { title: "A shared scene", synopsis: "" });
    const roster = await listCollaborators(owner.account.id, owner.project.id);
    expect(roster.members).toMatchObject([{ userId: editor.account.id, role: "editor" }]);
    await removeCollaborator(owner.account.id, owner.project.id, editor.account.id);
    await expect(getUniverse(editor.account.id, owner.project.id)).rejects.toMatchObject({ status: 404 });
  });

  it("keeps reviewers read-only and allows owners to revoke pending links", async () => {
    const owner = await fixture(setup.db);
    const reviewer = await fixture(setup.db);
    const pending = await createInvitation(owner.account.id, owner.project.id, {
      email: reviewer.account.email, role: "reviewer",
    }, "id");
    const token = pending.invitePath.split("/").at(-1)!;
    await acceptInvitation(reviewer.account.id, token);
    await expect(createStory(reviewer.account.id, owner.project.id, { title: "Cannot edit", synopsis: "" }))
      .rejects.toMatchObject({ status: 404 });
    const other = await fixture(setup.db);
    const invite = await createInvitation(owner.account.id, owner.project.id, { email: other.account.email, role: "editor" }, "en");
    await revokeInvitation(owner.account.id, owner.project.id, invite.id);
    const revokedToken = invite.invitePath.split("/").at(-1)!;
    await expect(acceptInvitation(other.account.id, revokedToken)).rejects.toMatchObject({ status: 404 });
  });
});
