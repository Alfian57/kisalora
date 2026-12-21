import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { auditLogs, universes, user } from "@/db/schema";
import type { Database } from "@/db/connect";
import { fixture, startTestDatabase } from "./database";
import {
  addPortfolioComment, moderatePortfolio, portfolioModerationQueue, publicPortfolio,
  reportPortfolio, savePortfolioEntry, savePortfolioProfile,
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
});
