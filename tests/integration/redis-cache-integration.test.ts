import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { plans, portfolioEntries, rateLimit } from "@/db/schema";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import { flushBufferedPortfolioViews } from "@/lib/cache/portfolio-views";
import { closeRedis, pingRedis, resetRedisStateForTests } from "@/lib/cache/redis";
import { enforceRateLimit } from "@/lib/rate-limit";
import { updatePlanFeatures } from "@/modules/admin/plans";
import { activePlanCatalog } from "@/modules/plans/service";
import {
  publicPortfolio,
  publicPortfolioEntry,
  savePortfolioEntry,
  savePortfolioProfile,
} from "@/modules/portfolio/service";
import { createCharacter } from "@/modules/story/references";
import { getUniverseAnalytics } from "@/modules/universe/analytics";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

const testRedisUrl = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL ?? "redis://127.0.0.1:16379/0";

describe("Redis cache end-to-end integration with real Redis + PostgreSQL", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    vi.stubEnv("CACHE_BACKEND", "redis");
    vi.stubEnv("REDIS_URL", testRedisUrl);
    vi.stubEnv("REDIS_KEY_PREFIX", `kisalora:redis-int:${randomUUID().slice(0, 12)}`);
    clearLocalCacheForTests();
    resetRedisStateForTests();

    const health = await pingRedis();
    if (!health.ok) {
      throw new Error(
        `Test Redis at ${testRedisUrl} is not reachable. Start it with: docker compose --env-file env/.env.test -f compose.test.yaml up -d --wait`,
      );
    }
  });

  afterAll(async () => {
    state.db = null;
    await closeRedis().catch(() => undefined);
    await setup?.close();
  });

  it("caches activePlanCatalog in real Redis and invalidates immediately when admin updates plan features", async () => {
    const initial = await activePlanCatalog();
    const explorerBefore = initial.find((p) => p.code === "explorer");
    expect(explorerBefore).toBeDefined();

    // Clear L1 only to prove second read hits real L2 Redis
    clearLocalCacheForTests();
    const fromRedis = await activePlanCatalog();
    expect(fromRedis.find((p) => p.code === "explorer")?.limits.universes).toBe(
      explorerBefore!.limits.universes,
    );

    const [explorerRow] = await setup.db
      .select({ id: plans.id })
      .from(plans)
      .where(eq(plans.code, "explorer"))
      .limit(1);
    const { account: admin } = await fixture(setup.db);
    const nextUniversesLimit = explorerBefore!.limits.universes + 2;

    const rawHeight = explorerBefore!.limits.maxRenderHeight;
    const maxRenderHeight: 0 | 720 | 1080 = rawHeight === 720 ? 720 : rawHeight === 1080 ? 1080 : 0;

    await updatePlanFeatures(admin.id, explorerRow!.id, {
      limits: {
        ...explorerBefore!.limits,
        universes: nextUniversesLimit,
        maxRenderHeight,
      },
    });

    const refreshed = await activePlanCatalog();
    expect(refreshed.find((p) => p.code === "explorer")?.limits.universes).toBe(nextUniversesLimit);
  });

  it("enforces concurrent atomic Lua rate limits in Redis with zero writes to PostgreSQL rate_limits", async () => {
    const rlKey = `int-rl:${randomUUID()}`;
    const outcomes = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        enforceRateLimit({ key: rlKey, max: 5, windowSeconds: 60 }),
      ),
    );

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    }

    const [{ rowsInDb }] = await setup.db.select({ rowsInDb: count() }).from(rateLimit);
    expect(Number(rowsInDb)).toBe(0);
  });

  it("caches public portfolios without leaking owner flags and buffers/flushes viewCount via Redis", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const { account: visitor } = await fixture(setup.db);
    const slug = `creator-${randomUUID().slice(0, 8)}`;

    await savePortfolioProfile(owner.id, {
      slug,
      displayName: "Redis Showcase Creator",
      bio: "Testing buffered views and privacy boundaries",
      isPublic: true,
    });
    const entry = await savePortfolioEntry(owner.id, project.id, {
      title: "Emerald Citadel",
      preview: "A floating archive suspended above the emerald canopy.",
      published: true,
    });

    // Three visitor views should buffer in Redis without hitting PostgreSQL view_count yet
    await publicPortfolioEntry(slug, entry.slug, visitor.id);
    await publicPortfolioEntry(slug, entry.slug, visitor.id);
    const visitorView = await publicPortfolioEntry(slug, entry.slug, visitor.id);

    expect(visitorView).not.toBeNull();
    expect(visitorView!.isOwner).toBe(false);
    expect(visitorView!.ownerUniverseId).toBeNull();
    expect(visitorView!.entry.viewCount).toBe(3);

    // Owner view must NOT increment viewCount, and must get owner flags without polluting visitor cache
    const ownerView = await publicPortfolioEntry(slug, entry.slug, owner.id);
    expect(ownerView!.isOwner).toBe(true);
    expect(ownerView!.ownerUniverseId).toBe(project.id);
    expect(ownerView!.entry.viewCount).toBe(3);

    // Verify publicPortfolio list also merges live buffered deltas and isolates owner fields
    const anonPortfolio = await publicPortfolio(slug);
    expect(anonPortfolio!.isOwner).toBe(false);
    expect(anonPortfolio!.entries[0]!.ownerUniverseId).toBeNull();
    expect(anonPortfolio!.entries[0]!.viewCount).toBe(3);

    // DB row still has 0 before worker flush
    const [beforeFlush] = await setup.db
      .select({ viewCount: portfolioEntries.viewCount })
      .from(portfolioEntries)
      .where(eq(portfolioEntries.id, entry.id));
    expect(beforeFlush!.viewCount).toBe(0);

    // Worker atomic drain flushes all 3 buffered views into PostgreSQL
    const flushed = await flushBufferedPortfolioViews(setup.db);
    expect(flushed).toEqual({ entriesUpdated: 1, totalViews: 3 });

    const [afterFlush] = await setup.db
      .select({ viewCount: portfolioEntries.viewCount })
      .from(portfolioEntries)
      .where(eq(portfolioEntries.id, entry.id));
    expect(afterFlush!.viewCount).toBe(3);
  });

  it("enforces authorization before Redis cache in getUniverseAnalytics and invalidates on studio edits", async () => {
    const { account: owner, project } = await fixture(setup.db);
    const { account: outsider } = await fixture(setup.db);

    const before = await getUniverseAnalytics(owner.id, project.id);
    expect(before.totals.characters).toBe(0);

    // Outsider MUST still get 404 even though owner's analytics are cached in Redis!
    await expect(getUniverseAnalytics(outsider.id, project.id)).rejects.toMatchObject({
      status: 404,
    });

    // Mutating universe content through editUniverseContent immediately invalidates analytics cache
    await createCharacter(owner.id, project.id, {
      name: "Kaelen",
      identity: "Cartographer",
      appearance: "",
      imageId: null,
      profile: {},
    });

    const after = await getUniverseAnalytics(owner.id, project.id);
    expect(after.totals.characters).toBe(1);
  });
});
