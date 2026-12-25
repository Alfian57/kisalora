import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { generationJobs, generationQuotes, storedImages } from "@/db/schema";
import { browseAssets } from "@/modules/asset/service";
import { listJobs } from "@/modules/generation/service";
import { fixture, startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("list query pagination stability and N+1 guard at 1,000+ rows", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let ownerId: string;
  let universeId: string;
  const TOTAL_ROWS = 1_050;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;
    const { account, project } = await fixture(setup.db);
    ownerId = account.id;
    universeId = project.id;

    const baseTime = new Date("2026-06-01T12:00:00.000Z");

    // Batch insert 1,050 ready assets with tied timestamps across batches
    for (let offset = 0; offset < TOTAL_ROWS; offset += 250) {
      const size = Math.min(250, TOTAL_ROWS - offset);
      await setup.db.insert(storedImages).values(
        Array.from({ length: size }, (_, i) => {
          const idx = offset + i;
          return {
            ownerUserId: ownerId,
            universeId,
            assetType: "image" as const,
            renderSource: "upload" as const,
            originalName: `perf-${idx}.png`,
            title: `Asset ${String(idx).padStart(4, "0")}`,
            mime: "image/png",
            bytes: 1024,
            sha256: idx.toString(16).padStart(64, "0"),
            width: 512,
            height: 512,
            readyAt: baseTime,
            // Deliberately create tied timestamps in groups of 25 to stress cursor tie-breaking
            createdAt: new Date(baseTime.getTime() - Math.floor(idx / 25) * 1_000),
          };
        }),
      );
    }

    // Batch insert 1,050 generation quotes + jobs with tied timestamps
    for (let offset = 0; offset < TOTAL_ROWS; offset += 250) {
      const size = Math.min(250, TOTAL_ROWS - offset);
      const quoteRows = await setup.db
        .insert(generationQuotes)
        .values(
          Array.from({ length: size }, (_, i) => {
            const idx = offset + i;
            return {
              ownerUserId: ownerId,
              universeId,
              kind: "image" as const,
              modelCode: "image-draft",
              modelVersion: 1,
              credits: 2,
              prompt: `Perf prompt ${idx}`,
              parameters: { prompt: `Perf prompt ${idx}` },
              estimatedStorageBytes: 50_000,
              expiresAt: new Date(baseTime.getTime() + 600_000),
            };
          }),
        )
        .returning({ id: generationQuotes.id });

      await setup.db.insert(generationJobs).values(
        quoteRows.map((quote, i) => {
          const idx = offset + i;
          return {
            ownerUserId: ownerId,
            universeId,
            quoteId: quote.id,
            idempotencyKey: `perf-job-${idx}-${randomUUID()}`,
            status: "COMPLETED" as const,
            createdAt: new Date(baseTime.getTime() - Math.floor(idx / 25) * 1_000),
          };
        }),
      );
    }
  }, 60_000);

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("paginates 1,050 assets stably without duplicates and executes a bounded query count per page (no N+1)", async () => {
    let queryCount = 0;
    const origQuery = setup.pool.query.bind(setup.pool);
    const spy = vi.spyOn(setup.pool, "query").mockImplementation(((...args: Parameters<typeof origQuery>) => {
      queryCount += 1;
      return origQuery(...args);
    }) as typeof setup.pool.query);

    try {
      const firstPage = await browseAssets(ownerId, universeId, { q: "", tag: "", limit: 100 });
      expect(firstPage.items).toHaveLength(100);
      // Bounded constant queries per page regardless of page size (no N+1)
      expect(queryCount).toBeLessThanOrEqual(5);

      const seen = new Set<string>(firstPage.items.map((item) => item.id));
      let cursor = firstPage.nextCursor;
      let pages = 1;
      while (cursor && pages < 20) {
        const next = await browseAssets(ownerId, universeId, { q: "", tag: "", limit: 100, cursor });
        for (const item of next.items) {
          expect(seen.has(item.id)).toBe(false);
          seen.add(item.id);
        }
        cursor = next.nextCursor;
        pages += 1;
      }
      expect(cursor).toBeNull();
      expect(seen.size).toBe(TOTAL_ROWS);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);

  it("paginates 1,050 generation jobs stably without duplicates and executes a bounded query count per page (no N+1)", async () => {
    let queryCount = 0;
    const origQuery = setup.pool.query.bind(setup.pool);
    const spy = vi.spyOn(setup.pool, "query").mockImplementation(((...args: Parameters<typeof origQuery>) => {
      queryCount += 1;
      return origQuery(...args);
    }) as typeof setup.pool.query);

    try {
      const firstPage = await listJobs(setup.db, ownerId, { limit: 100 });
      expect(firstPage.items).toHaveLength(100);
      // Single page fetch must NOT scale with page size (no N+1)
      expect(queryCount).toBeLessThanOrEqual(4);

      const seen = new Set<string>(firstPage.items.map((item) => item.id));
      let cursor = firstPage.nextCursor;
      let pages = 1;
      while (cursor && pages < 20) {
        const next = await listJobs(setup.db, ownerId, { limit: 100, cursor });
        for (const item of next.items) {
          expect(seen.has(item.id)).toBe(false);
          seen.add(item.id);
        }
        cursor = next.nextCursor;
        pages += 1;
      }
      expect(cursor).toBeNull();
      expect(seen.size).toBe(TOTAL_ROWS);
    } finally {
      spy.mockRestore();
    }
  }, 30_000);
});
