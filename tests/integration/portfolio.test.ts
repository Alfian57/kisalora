import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { accountBans, auditLogs, storedImages, universes, user } from "@/db/schema";
import { proxy } from "@/proxy";
import { setUniverseState } from "@/modules/universe/service";
import type { Database } from "@/db/connect";
import { fixture, startTestDatabase } from "./database";
import {
  addPortfolioComment, listPublishedPortfolios, moderatePortfolio, portfolioModerationQueue, publicPortfolio,
  readPublicPortfolioMedia, reportPortfolio, savePortfolioEntry, savePortfolioProfile,
} from "@/modules/portfolio/service";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("public creator portfolios", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); state.db = setup.db; });
  afterAll(async () => { state.db = null; await setup?.close(); });

  it("rejects entries for another owner's or archived project", async () => {
    const owner = await fixture(setup.db);
    const other = await fixture(setup.db);
    await savePortfolioProfile(owner.account.id, {
      slug: "owned-worlds", displayName: "Owned Worlds", bio: "", isPublic: true,
    });

    const entry = { title: "A public world", preview: "An approved text preview.", published: true };
    await expect(savePortfolioEntry(owner.account.id, other.project.id, entry))
      .rejects.toMatchObject({ status: 404 });
    await setup.db.update(universes).set({ archivedAt: new Date() }).where(eq(universes.id, owner.project.id));
    await expect(savePortfolioEntry(owner.account.id, owner.project.id, entry))
      .rejects.toMatchObject({ status: 404 });
  });

  it("publishes only the separately written text preview and hides it when the profile is private", async () => {
    const { account, project } = await fixture(setup.db);
    const profile = { slug: "forest-maker", displayName: "Forest Maker", bio: "A short bio", isPublic: false };
    await savePortfolioProfile(account.id, profile);
    await expect(savePortfolioEntry(account.id, project.id, {
      title: "Hidden library", preview: "A separate public summary.", published: true,
    })).rejects.toMatchObject({ code: "PORTFOLIO_PRIVATE" });

    await savePortfolioProfile(account.id, { ...profile, isPublic: true });
    await savePortfolioEntry(account.id, project.id, {
      title: "Hidden library", preview: "A separate public summary.", published: true,
    });
    expect(await publicPortfolio("forest-maker")).toMatchObject({
      profile: { displayName: "Forest Maker", bio: "A short bio" },
      entries: [{ title: "Hidden library", preview: "A separate public summary." }],
      comments: [],
    });
    expect(JSON.stringify(await publicPortfolio("forest-maker"))).not.toContain(project.id);
    await setUniverseState(account.id, project.id, "archive");
    expect((await publicPortfolio("forest-maker"))?.entries).toHaveLength(0);
    await setUniverseState(account.id, project.id, "restore");
    expect((await publicPortfolio("forest-maker"))?.entries).toHaveLength(1);
    await setUniverseState(account.id, project.id, "archive");
    await setUniverseState(account.id, project.id, "restore", true);
    expect((await publicPortfolio("forest-maker"))?.entries).toHaveLength(0);

    await savePortfolioProfile(account.id, { ...profile, isPublic: false });
    expect(await publicPortfolio("forest-maker")).toBeNull();
  });

  it("holds comments for moderation, restricts moderator actions, and de-duplicates reports", async () => {
    const { account, project } = await fixture(setup.db);
    const visitor = await fixture(setup.db);
    const admin = await fixture(setup.db);
    await setup.db.update(user).set({ role: "admin" }).where(eq(user.id, admin.account.id));
    await savePortfolioProfile(account.id, { slug: "story-garden", displayName: "Story Garden", bio: "", isPublic: true });
    await savePortfolioEntry(account.id, project.id, { title: "Garden", preview: "A world in progress.", published: true });

    const comment = await addPortfolioComment(visitor.account.id, "story-garden", "A thoughtful world.");
    expect(comment.status).toBe("pending");
    expect((await publicPortfolio("story-garden"))?.comments).toEqual([]);
    await expect(moderatePortfolio("user", { kind: "comment", id: comment.id, status: "approved" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await moderatePortfolio("admin", { kind: "comment", id: comment.id, status: "approved" }, admin.account.id);
    expect((await publicPortfolio("story-garden"))?.comments).toMatchObject([{ body: "A thoughtful world." }]);
    const [commentAudit] = await setup.db.select().from(auditLogs).where(and(
      eq(auditLogs.entityId, comment.id), eq(auditLogs.action, "portfolio.comment.approved"),
    ));
    expect(commentAudit).toMatchObject({ actorUserId: admin.account.id, entityType: "portfolio_comment" });

    const contested = await addPortfolioComment(visitor.account.id, "story-garden", "Resolve this comment once.");
    const decisions = await Promise.allSettled([
      moderatePortfolio("admin", { kind: "comment", id: contested.id, status: "approved" }, admin.account.id),
      moderatePortfolio("admin", { kind: "comment", id: contested.id, status: "rejected" }, admin.account.id),
    ]);
    expect(decisions.filter((decision) => decision.status === "fulfilled")).toHaveLength(1);
    expect(decisions.filter((decision) => decision.status === "rejected")).toMatchObject([
      { reason: { code: "MODERATION_CONFLICT" } },
    ]);
    const [contestedAudits] = await setup.db.select({ total: count() }).from(auditLogs).where(and(
      eq(auditLogs.entityId, contested.id), eq(auditLogs.entityType, "portfolio_comment"),
    ));
    expect(contestedAudits.total).toBe(1);

    const report = await reportPortfolio(visitor.account.id, "story-garden", { reason: "privacy", details: "Please review this profile." });
    expect(report.status).toBe("pending");
    await expect(reportPortfolio(visitor.account.id, "story-garden", { reason: "privacy", details: "Again." }))
      .rejects.toMatchObject({ code: "REPORT_ALREADY_SENT" });
    const queue = await portfolioModerationQueue("admin");
    expect(queue.reports).toMatchObject([{ id: report.id, reason: "privacy", slug: "story-garden" }]);
    await moderatePortfolio("admin", { kind: "report", id: report.id, status: "dismissed" }, admin.account.id);
  });

  it("paginates published portfolios from other creators without leaking private project ids", async () => {
    const viewer = await fixture(setup.db);
    const creatorA = await fixture(setup.db);
    const creatorB = await fixture(setup.db);
    const hiddenCreator = await fixture(setup.db);

    await savePortfolioProfile(viewer.account.id, { slug: "viewer-self", displayName: "Viewer Self", bio: "", isPublic: true });
    await savePortfolioEntry(viewer.account.id, viewer.project.id, { title: "My Own World", preview: "Own preview", published: true });

    await savePortfolioProfile(creatorA.account.id, { slug: "creator-alpha", displayName: "Creator Alpha", bio: "", isPublic: true });
    await savePortfolioEntry(creatorA.account.id, creatorA.project.id, { title: "Alpha Tale", preview: "Alpha public text", published: true });

    await savePortfolioProfile(creatorB.account.id, { slug: "creator-beta", displayName: "Creator Beta", bio: "", isPublic: true });
    await savePortfolioEntry(creatorB.account.id, creatorB.project.id, { title: "Beta Tale", preview: "Beta public text", published: true });

    await savePortfolioProfile(hiddenCreator.account.id, { slug: "creator-hidden", displayName: "Hidden", bio: "", isPublic: false });
    await savePortfolioEntry(hiddenCreator.account.id, hiddenCreator.project.id, { title: "Private Draft", preview: "Draft text", published: false });

    const page1 = await listPublishedPortfolios({ viewerId: viewer.account.id, page: 1, pageSize: 1, excludeOwn: true });
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(1);
    expect(page1.items).toHaveLength(1);
    expect(page1.total).toBeGreaterThanOrEqual(2);
    expect(page1.totalPages).toBe(page1.total);

    const allOther = await listPublishedPortfolios({ viewerId: viewer.account.id, page: 1, pageSize: 20, excludeOwn: true });
    const slugs = allOther.items.map((item) => item.creatorSlug);
    expect(slugs).toContain("creator-alpha");
    expect(slugs).toContain("creator-beta");
    expect(slugs).not.toContain("viewer-self");
    expect(slugs).not.toContain("creator-hidden");
    expect(JSON.stringify(allOther)).not.toContain(creatorA.project.id);
    expect(JSON.stringify(allOther)).not.toContain(creatorB.project.id);

    const ownerView = await publicPortfolio("viewer-self", viewer.account.id);
    expect(ownerView?.isOwner).toBe(true);
    const visitorView = await publicPortfolio("creator-alpha", viewer.account.id);
    expect(visitorView?.isOwner).toBe(false);
  });

  it("B-27: deduplicates duplicate and non-Latin entry slugs within the same profile", async () => {
    const owner = await fixture(setup.db);
    const second = await fixture(setup.db);
    const third = await fixture(setup.db);
    await savePortfolioProfile(owner.account.id, {
      slug: "slug-dedup-creator",
      displayName: "Slug Dedup",
      bio: "",
      isPublic: true,
    });

    const firstEntry = await savePortfolioEntry(owner.account.id, owner.project.id, {
      title: "Same World Title",
      preview: "First world preview",
      published: true,
    });
    const [secondOwned] = await setup.db.update(universes)
      .set({ ownerUserId: owner.account.id })
      .where(eq(universes.id, second.project.id))
      .returning();
    const secondEntry = await savePortfolioEntry(owner.account.id, secondOwned!.id, {
      title: "Same World Title",
      preview: "Second world preview",
      published: true,
    });
    const [thirdOwned] = await setup.db.update(universes)
      .set({ ownerUserId: owner.account.id })
      .where(eq(universes.id, third.project.id))
      .returning();
    const nonLatinEntry = await savePortfolioEntry(owner.account.id, thirdOwned!.id, {
      title: "世界の記録",
      preview: "Non-Latin preview",
      published: true,
    });

    expect(firstEntry.slug).not.toBe(secondEntry.slug);
    expect(secondEntry.slug).toMatch(/^same-world-title-2$/);
    expect(nonLatinEntry.slug.length).toBeGreaterThan(0);

    const view = await publicPortfolio("slug-dedup-creator");
    expect(view?.entries).toHaveLength(3);
  });

  it("IT1-10: proxy returns real HTTP 404 for banned creators and unpublished/missing project slugs", async () => {
    const owner = await fixture(setup.db);
    await savePortfolioProfile(owner.account.id, {
      slug: "proxy-vis-creator",
      displayName: "Proxy Vis",
      bio: "",
      isPublic: true,
    });
    const entry = await savePortfolioEntry(owner.account.id, owner.project.id, {
      title: "Visible Project",
      preview: "Published summary",
      published: true,
    });

    const prevDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://example.test/db";
    try {
      const okProfile = await proxy(new NextRequest("https://kisalora.example/en/creators/proxy-vis-creator"));
      expect(okProfile.status).toBe(200);

      const okEntry = await proxy(new NextRequest(`https://kisalora.example/en/creators/proxy-vis-creator/${entry.slug}`));
      expect(okEntry.status).toBe(200);

      const missingEntry = await proxy(new NextRequest("https://kisalora.example/en/creators/proxy-vis-creator/non-existent-proj"));
      expect(missingEntry.status).toBe(404);

      await setup.db.insert(accountBans).values({
        userId: owner.account.id,
        reason: "Banned creator portfolio check",
        expiresAt: null,
      });

      const bannedProfile = await proxy(new NextRequest("https://kisalora.example/en/creators/proxy-vis-creator"));
      expect(bannedProfile.status).toBe(404);

      const bannedEntry = await proxy(new NextRequest(`https://kisalora.example/en/creators/proxy-vis-creator/${entry.slug}`));
      expect(bannedEntry.status).toBe(404);
    } finally {
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
    }
  });

  it("IT3-03: hides soft-deleted creators from public media, comments, reports, and directory listing", async () => {
    const owner = await fixture(setup.db);
    const visitor = await fixture(setup.db);
    const [cover] = await setup.db.insert(storedImages).values({
      ownerUserId: owner.account.id,
      universeId: owner.project.id,
      assetType: "image",
      originalName: "cover.png",
      mime: "image/png",
      bytes: 128,
      sha256: "e".repeat(64),
      width: 64,
      height: 64,
      readyAt: new Date(),
      approvedAt: new Date(),
    }).returning({ id: storedImages.id });

    await savePortfolioProfile(owner.account.id, {
      slug: "soft-deleted-creator",
      displayName: "Soon Deleted",
      bio: "Temp bio",
      isPublic: true,
    });
    const entry = await savePortfolioEntry(owner.account.id, owner.project.id, {
      title: "Temporary Public Entry",
      preview: "Published before account deletion",
      published: true,
      coverAssetId: cover!.id,
    });

    expect(await readPublicPortfolioMedia("soft-deleted-creator", entry.slug, cover!.id)).not.toBeNull();
    const beforeList = await listPublishedPortfolios({ viewerId: visitor.account.id, pageSize: 48, excludeOwn: true });
    expect(beforeList.items.some((item) => item.creatorSlug === "soft-deleted-creator")).toBe(true);

    await setup.db.update(user).set({ deletedAt: new Date() }).where(eq(user.id, owner.account.id));

    expect(await readPublicPortfolioMedia("soft-deleted-creator", entry.slug, cover!.id)).toBeNull();
    await expect(addPortfolioComment(visitor.account.id, "soft-deleted-creator", "Should fail"))
      .rejects.toMatchObject({ status: 404 });
    await expect(reportPortfolio(visitor.account.id, "soft-deleted-creator", { reason: "spam", details: "" }))
      .rejects.toMatchObject({ status: 404 });
    const afterList = await listPublishedPortfolios({ viewerId: visitor.account.id, pageSize: 48, excludeOwn: true });
    expect(afterList.items.some((item) => item.creatorSlug === "soft-deleted-creator")).toBe(false);
  });
});
