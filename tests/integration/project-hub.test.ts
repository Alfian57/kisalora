import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { mockSubscriptions, plans, universeMembers, universePreferences, universes } from "@/db/schema";
import { createStory } from "@/modules/story/service";
import {
  createProjectFolder,
  deleteProjectFolder,
  getProjectHub,
  getProjectHubPage,
  getProjectPreferences,
  getProjectSummary,
  projectHubQuery,
  renameProjectFolder,
  updateProjectPreferences,
} from "@/modules/universe/hub";
import { createUniverse, deleteUniverse, setUniverseState } from "@/modules/universe/service";
import { readUsage } from "@/modules/credit/usage";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("private project hub preferences with PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
  });
  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("keeps folders, favorite state, and episode cursor private per project member", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const member = await fixture(setup.db);
    const [starter] = await setup.db.select().from(plans).where(eq(plans.code, "starter"));
    await setup.db.insert(mockSubscriptions).values({
      ownerUserId: owner.id,
      planId: starter.id,
      periodStart: new Date(Date.now() - 60_000),
      periodEnd: new Date(Date.now() + 600_000),
    });
    await setup.db.insert(universeMembers).values({
      universeId: project.id,
      userId: member.account.id,
      role: "editor",
      invitedBy: owner.id,
    });
    const first = await createStory(owner.id, project.id, { title: "Arrival", synopsis: "" });
    const second = await createStory(owner.id, project.id, { title: "Afterlight", synopsis: "" });
    const ownerFolder = await createProjectFolder(owner.id, "My films");
    const memberFolder = await createProjectFolder(member.account.id, "My films");

    await updateProjectPreferences(owner.id, project.id, {
      favorite: true,
      folderId: ownerFolder.id,
      lastStoryId: first.id,
      lastMode: "edit",
      playheadMs: 42_000,
      selectedClipId: crypto.randomUUID(),
    });
    await updateProjectPreferences(member.account.id, project.id, {
      favorite: false,
      folderId: memberFolder.id,
      lastStoryId: first.id,
      lastMode: "storyboard",
      playheadMs: 8000,
    });

    expect(await getProjectPreferences(owner.id, project.id)).toMatchObject({
      favorite: true,
      folderId: ownerFolder.id,
      lastStoryId: first.id,
      lastMode: "edit",
      playheadMs: 42_000,
    });
    expect(await getProjectPreferences(member.account.id, project.id)).toMatchObject({
      favorite: false,
      folderId: memberFolder.id,
      lastStoryId: first.id,
      lastMode: "storyboard",
      playheadMs: 8000,
    });
    expect(await getProjectPreferences(member.account.id, project.id)).not.toMatchObject({
      folderId: ownerFolder.id,
      favorite: true,
      playheadMs: 42_000,
    });

    await updateProjectPreferences(owner.id, project.id, { lastStoryId: second.id, lastMode: "storyboard" });
    expect(await getProjectPreferences(owner.id, project.id)).toMatchObject({
      lastStoryId: second.id,
      lastMode: "storyboard",
      playheadMs: 0,
      selectedClipId: null,
    });
    expect(await getProjectPreferences(member.account.id, project.id)).toMatchObject({
      lastStoryId: first.id,
      playheadMs: 8000,
    });

    const ownerHub = await getProjectHub(owner.id);
    const memberHub = await getProjectHub(member.account.id);
    expect(ownerHub.folders).toContainEqual(ownerFolder);
    expect(memberHub.folders).toContainEqual(memberFolder);
    expect(ownerHub.projects.find(({ id }) => id === project.id)).toMatchObject({
      owned: true,
      favorite: true,
      folderId: ownerFolder.id,
    });
    expect(memberHub.projects.find(({ id }) => id === project.id)).toMatchObject({
      owned: false,
      favorite: false,
      folderId: memberFolder.id,
    });
    await expect(getProjectSummary(member.account.id, project.id)).resolves.toMatchObject({ owned: false });
  });

  it("rejects foreign folders and episodes and prevents preference writes to archived or deleted projects", async () => {
    const { account, project } = await fixture(setup.db);
    const other = await fixture(setup.db);
    const foreignFolder = await createProjectFolder(other.account.id, "Private folder");
    const foreignStory = await createStory(other.account.id, other.project.id, { title: "Private episode", synopsis: "" });

    await expect(updateProjectPreferences(account.id, project.id, { folderId: foreignFolder.id })).rejects.toMatchObject({ status: 404 });
    await expect(updateProjectPreferences(account.id, project.id, { lastStoryId: foreignStory.id })).rejects.toMatchObject({ status: 404 });
    await expect(updateProjectPreferences("0a6c822c-249f-489b-87e1-1d6e8dd6a4b9", project.id, { favorite: true }))
      .rejects.toMatchObject({ status: 404 });

    await updateProjectPreferences(account.id, project.id, { favorite: true });
    await setUniverseState(account.id, project.id, "archive");
    await expect(updateProjectPreferences(account.id, project.id, { favorite: false })).rejects.toMatchObject({ status: 404 });
    expect(await getProjectPreferences(account.id, project.id)).toMatchObject({ favorite: true });
    await setUniverseState(account.id, project.id, "restore");
    await deleteUniverse(account.id, project.id);
    await expect(updateProjectPreferences(account.id, project.id, { favorite: true })).rejects.toMatchObject({ status: 404 });
    await expect(getProjectSummary(account.id, project.id)).rejects.toMatchObject({ status: 404 });
    await expect(setUniverseState(account.id, project.id, "restore")).rejects.toMatchObject({ status: 404 });
  });

  it("filters and keyset-paginates project hub results from server query state", async () => {
    const { account, project } = await fixture(setup.db);
    await setup.db.insert(universes).values({ ownerUserId: account.id, name: "A private sequel", projectLanguage: "en" });
    const query = projectHubQuery.parse({ sort: "byName", limit: 1 });
    const first = await getProjectHubPage(account.id, query, "all");
    expect(first.total).toBe(2);
    expect(first.projects).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const second = await getProjectHubPage(account.id, { ...query, cursor: first.nextCursor ?? undefined }, "all");
    expect(second.projects).toHaveLength(1);
    expect(second.projects[0]?.id).not.toBe(first.projects[0]?.id);
    expect(second.nextCursor).toBeNull();

    const filtered = await getProjectHubPage(account.id, projectHubQuery.parse({ q: project.name }), "all");
    expect(filtered.total).toBe(1);
    expect(filtered.projects[0]?.id).toBe(project.id);
  });

  it("selects project hub categories independently from browse query parameters", async () => {
    const { account, project } = await fixture(setup.db);
    const shared = await fixture(setup.db);
    await setup.db.insert(universeMembers).values({
      universeId: shared.project.id,
      userId: account.id,
      role: "reviewer",
      invitedBy: shared.account.id,
    });
    const query = projectHubQuery.parse({ sort: "byName" });

    const sharedPage = await getProjectHubPage(account.id, query, "shared");
    expect(sharedPage.projects.map(({ id }) => id)).toEqual([shared.project.id]);

    await updateProjectPreferences(account.id, project.id, { favorite: true });
    const favoritesPage = await getProjectHubPage(account.id, query, "favorites");
    expect(favoritesPage.projects.map(({ id }) => id)).toEqual([project.id]);

    await setUniverseState(account.id, project.id, "archive");
    const archivedPage = await getProjectHubPage(account.id, query, "archived");
    expect(archivedPage.projects.map(({ id }) => id)).toEqual([project.id]);

    await setUniverseState(account.id, project.id, "restore");
    await deleteUniverse(account.id, project.id);
    const allAfterDelete = await getProjectHubPage(account.id, query, "all");
    expect(allAfterDelete.projects.some(({ id }) => id === project.id)).toBe(false);
    expect(allAfterDelete.counts).toMatchObject({ all: 1, favorites: 0, shared: 1, archived: 0 });
  });

  it("permanently deletes projects and immediately releases project quota so a new project can be created", async () => {
    const { account, project } = await fixture(setup.db);
    // Explorer plan allows 3 projects; creating 2 more fills the cap and a 4th fails before deletion.
    await createUniverse(account.id, {
      name: "Second project", description: "", genre: "", projectLanguage: "id", template: "blank",
    });
    await createUniverse(account.id, {
      name: "Third project", description: "", genre: "", projectLanguage: "id", template: "blank",
    });
    await expect(createUniverse(account.id, {
      name: "Fourth project", description: "", genre: "", projectLanguage: "id", template: "blank",
    })).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Deleting an existing project removes it and frees the quota immediately.
    await deleteUniverse(account.id, project.id);
    const usageAfterDelete = await readUsage(setup.db, account.id);
    expect(usageAfterDelete.projectCount).toBe(2);

    const created = await createUniverse(account.id, {
      name: "Replacement project", description: "", genre: "", projectLanguage: "id", template: "blank",
    });
    expect(created.name).toBe("Replacement project");
    const usageAfterCreate = await readUsage(setup.db, account.id);
    expect(usageAfterCreate.projectCount).toBe(3);
  });

  it("handles folder naming, case-insensitive duplicates, deletion, and per-account references", async () => {
    const { account, project } = await fixture(setup.db);
    const first = await createProjectFolder(account.id, "Scenes");
    await expect(createProjectFolder(account.id, "SCENES")).rejects.toMatchObject({ status: 409, code: "FOLDER_EXISTS" });
    await expect(renameProjectFolder(account.id, first.id, "Locations")).resolves.toMatchObject({ name: "Locations" });
    const member = await fixture(setup.db);
    await expect(renameProjectFolder(member.account.id, first.id, "Other")).rejects.toMatchObject({ status: 404 });

    await updateProjectPreferences(account.id, project.id, { folderId: first.id, favorite: true });
    await deleteProjectFolder(account.id, first.id);
    expect(await getProjectPreferences(account.id, project.id)).toMatchObject({ folderId: null, favorite: true });
    await expect(deleteProjectFolder(account.id, first.id)).rejects.toMatchObject({ status: 404 });
    await expect(deleteProjectFolder(member.account.id, first.id)).rejects.toMatchObject({ status: 404 });

    const remaining = await setup.db.select().from(universePreferences).where(eq(universePreferences.universeId, project.id));
    expect(remaining).toHaveLength(1);
  });
});
