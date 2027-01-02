import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { accountBans, universeInvitations, user } from "@/db/schema";
import { createStory } from "@/modules/story/service";
import {
  acceptInvitation, createInvitation, listCollaborators, removeCollaborator, revokeInvitation,
} from "@/modules/universe/collaboration";
import { getUniverse, listUniverses } from "@/modules/universe/service";
import { fixture, grantPlan, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

function extractToken(invitePath: string) {
  return invitePath.split("/").at(-1)!;
}

describe("project collaboration", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); state.db = setup.db; });
  afterAll(async () => { state.db = null; await setup?.close(); });

  async function studioOwner() {
    const owner = await fixture(setup.db);
    await grantPlan(setup.db, owner.account.id, "studio");
    return owner;
  }

  it("blocks Explorer owners from inviting collaborators (0 collaborator seats)", async () => {
    const explorer = await fixture(setup.db);
    const invitee = await fixture(setup.db);
    await expect(
      createInvitation(explorer.account.id, explorer.project.id, {
        email: invitee.account.email,
        role: "editor",
      }, "en"),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });
  });

  it("accepts an email-bound editor invitation and shares project access", async () => {
    const owner = await studioOwner();
    const editor = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: editor.account.email, role: "editor",
    }, "en");
    const token = extractToken(invitation.invitePath);

    await expect(acceptInvitation(editor.account.id, token))
      .resolves.toMatchObject({ role: "editor", universeId: owner.project.id });
    const editorProjects = await listUniverses(editor.account.id, { limit: 20 });
    expect(editorProjects.items.map(({ id }) => id).sort()).toEqual([editor.project.id, owner.project.id].sort());
    await expect(getUniverse(editor.account.id, owner.project.id))
      .resolves.toMatchObject({ ownerUserId: owner.account.id });
    await createStory(editor.account.id, owner.project.id, { title: "A shared scene", synopsis: "" });
    const roster = await listCollaborators(owner.account.id, owner.project.id);
    expect(roster.members).toMatchObject([{ userId: editor.account.id, role: "editor" }]);
  });

  it("rejects an unknown invitation token", async () => {
    const editor = await fixture(setup.db);
    await expect(acceptInvitation(editor.account.id, "x".repeat(40))).rejects.toMatchObject({ status: 404 });
  });

  it("rejects accepting an invitation with the wrong account email", async () => {
    const owner = await studioOwner();
    const invitee = await fixture(setup.db);
    const outsider = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: invitee.account.email, role: "editor",
    }, "en");

    await expect(acceptInvitation(outsider.account.id, extractToken(invitation.invitePath)))
      .rejects.toMatchObject({ status: 404 });
  });

  it("rejects re-accepting an already accepted invitation", async () => {
    const owner = await studioOwner();
    const editor = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: editor.account.email, role: "editor",
    }, "en");
    const token = extractToken(invitation.invitePath);

    await expect(acceptInvitation(editor.account.id, token)).resolves.toMatchObject({ role: "editor" });
    await expect(acceptInvitation(editor.account.id, token)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects an expired invitation link", async () => {
    const owner = await studioOwner();
    const invitee = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: invitee.account.email, role: "reviewer",
    }, "en");

    await setup.db.update(universeInvitations)
      .set({
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: new Date("2026-01-08T00:00:00.000Z"),
      })
      .where(and(eq(universeInvitations.id, invitation.id), eq(universeInvitations.universeId, owner.project.id)));

    await expect(acceptInvitation(invitee.account.id, extractToken(invitation.invitePath)))
      .rejects.toMatchObject({ status: 404 });
  });

  it("revokes an active collaborator session immediately", async () => {
    const owner = await studioOwner();
    const editor = await fixture(setup.db);
    const invitation = await createInvitation(owner.account.id, owner.project.id, {
      email: editor.account.email, role: "editor",
    }, "en");
    await acceptInvitation(editor.account.id, extractToken(invitation.invitePath));
    await expect(getUniverse(editor.account.id, owner.project.id)).resolves.toMatchObject({ id: owner.project.id });

    await removeCollaborator(owner.account.id, owner.project.id, editor.account.id);
    await expect(getUniverse(editor.account.id, owner.project.id)).rejects.toMatchObject({ status: 404 });
    await expect(createStory(editor.account.id, owner.project.id, { title: "After revoke", synopsis: "" }))
      .rejects.toMatchObject({ status: 404 });
  });

  it("prevents the owner from removing themselves from their own project", async () => {
    const owner = await fixture(setup.db);
    await expect(removeCollaborator(owner.account.id, owner.project.id, owner.account.id))
      .rejects.toMatchObject({ status: 404 });
    await expect(getUniverse(owner.account.id, owner.project.id)).resolves.toMatchObject({ ownerUserId: owner.account.id });
  });

  it("keeps reviewers read-only", async () => {
    const owner = await studioOwner();
    const reviewer = await fixture(setup.db);
    const pending = await createInvitation(owner.account.id, owner.project.id, {
      email: reviewer.account.email, role: "reviewer",
    }, "id");
    await acceptInvitation(reviewer.account.id, extractToken(pending.invitePath));

    await expect(getUniverse(reviewer.account.id, owner.project.id)).resolves.toMatchObject({ id: owner.project.id });
    await expect(createStory(reviewer.account.id, owner.project.id, { title: "Cannot edit", synopsis: "" }))
      .rejects.toMatchObject({ status: 404 });
  });

  it("allows owners to revoke pending invitation links before acceptance", async () => {
    const owner = await studioOwner();
    const other = await fixture(setup.db);
    const invite = await createInvitation(owner.account.id, owner.project.id, {
      email: other.account.email, role: "editor",
    }, "en");
    await revokeInvitation(owner.account.id, owner.project.id, invite.id);
    await expect(acceptInvitation(other.account.id, extractToken(invite.invitePath)))
      .rejects.toMatchObject({ status: 404 });
  });

  it("rejects invitations from an unverified invitee account", async () => {
    const owner = await studioOwner();
    const unverified = await fixture(setup.db, false);
    const invite = await createInvitation(owner.account.id, owner.project.id, {
      email: unverified.account.email, role: "reviewer",
    }, "en");
    await expect(acceptInvitation(unverified.account.id, extractToken(invite.invitePath)))
      .rejects.toMatchObject({ status: 403, code: "EMAIL_UNVERIFIED" });
  });

  it("rate limits owners to 10 invitations per hour on Studio plan", async () => {
    const owner = await studioOwner();
    for (let i = 0; i < 10; i += 1) {
      await createInvitation(owner.account.id, owner.project.id, {
        email: `limit-${i}@example.test`, role: "reviewer",
      }, "en");
    }
    await expect(
      createInvitation(owner.account.id, owner.project.id, { email: "limit-10@example.test", role: "reviewer" }, "en"),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
  });

  it("IT3-06: allows re-sending pending invite at collaborator cap and rejects accepting invite from banned/deleted owner", async () => {
    const owner = await fixture(setup.db);
    await grantPlan(setup.db, owner.account.id, "creator");
    const alice = await fixture(setup.db);
    const bob = await fixture(setup.db);

    const { readEffectivePlan } = await import("@/modules/plans/entitlements");
    const { limits } = await setup.db.transaction((tx) => readEffectivePlan(tx, owner.account.id));
    expect(limits.collaborators).toBeGreaterThanOrEqual(1);

    // Fill slots up to cap with alice as the last pending invitee
    for (let i = 0; i < limits.collaborators - 1; i += 1) {
      await createInvitation(owner.account.id, owner.project.id, {
        email: `cap-filler-${i}@example.test`, role: "reviewer",
      }, "en");
    }
    await createInvitation(owner.account.id, owner.project.id, {
      email: alice.account.email, role: "reviewer",
    }, "en");

    // Different email MUST still hit PLAN_LIMIT_REACHED
    await expect(
      createInvitation(owner.account.id, owner.project.id, {
        email: bob.account.email, role: "reviewer",
      }, "en"),
    ).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Re-sending to alice MUST succeed and issue a fresh token
    const resent = await createInvitation(owner.account.id, owner.project.id, {
      email: alice.account.email, role: "editor",
    }, "en");
    const resentToken = extractToken(resent.invitePath);

    // Banning owner blocks accepting invite
    const [ban] = await setup.db.insert(accountBans).values({
      userId: owner.account.id,
      reason: "Test owner ban",
      expiresAt: null,
    }).returning({ id: accountBans.id });
    await expect(acceptInvitation(alice.account.id, resentToken)).rejects.toMatchObject({ status: 404 });

    // Lift ban, soft-delete owner -> STILL blocked
    await setup.db.delete(accountBans).where(eq(accountBans.id, ban!.id));
    await setup.db.update(user).set({ deletedAt: new Date() }).where(eq(user.id, owner.account.id));
    await expect(acceptInvitation(alice.account.id, resentToken)).rejects.toMatchObject({ status: 404 });
  });
});
