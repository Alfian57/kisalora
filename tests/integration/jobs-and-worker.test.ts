import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import {
  creditGrants,
  creditLedger,
  generationJobs,
  generationModelCatalog,
  generationQuotes,
  renderJobs,
  storedImages,
  universes,
  user,
} from "@/db/schema";
import { grantCredit } from "@/modules/credit/ledger";
import { listJobs, requestCancellation } from "@/modules/generation/service";
import { listRenderHistory } from "@/modules/render/service";
import { emptyComposition } from "@/modules/timeline/composition";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ db: null as Database | null }));
vi.mock("@/db/client", () => ({
  getDatabase: () => {
    if (!state.db) throw new Error("Test database not started.");
    return state.db;
  },
}));

describe("jobs history pagination, isolation, and cancellation", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let ownerId: string;
  let otherId: string;
  let ownerUniverseId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    state.db = setup.db;

    const [owner, other] = await setup.db
      .insert(user)
      .values([
        { name: "Jobs Owner", email: "jobs-owner@example.test", emailVerified: true },
        { name: "Jobs Other", email: "jobs-other@example.test", emailVerified: true },
      ])
      .returning({ id: user.id });
    ownerId = owner!.id;
    otherId = other!.id;

    const [u] = await setup.db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "Jobs World", projectLanguage: "en" })
      .returning({ id: universes.id });
    ownerUniverseId = u!.id;

    const [existingDraft] = await setup.db
      .select({ version: generationModelCatalog.version })
      .from(generationModelCatalog)
      .where(and(eq(generationModelCatalog.code, "image-draft"), eq(generationModelCatalog.active, true)))
      .limit(1);

    if (!existingDraft) {
      await setup.db
        .insert(generationModelCatalog)
        .values({
          code: "image-draft",
          version: 3,
          active: true,
          enabled: true,
          credits: 4,
          kind: "image",
          displayName: "Z-Image Turbo (Fast Draft)",
          provider: "alibaba",
          endpoint: "alibaba/image/z-image-turbo",
          tier: "draft",
          estimatedCostMicroUsd: 15_000,
        })
        .onConflictDoNothing({ target: [generationModelCatalog.code, generationModelCatalog.version] });
    }

    await setup.db.transaction(async (tx) => {
      await grantCredit(tx, ownerId, "WELCOME", "jobs-welcome", 100, null, "mock");
    });
  });

  afterAll(async () => {
    state.db = null;
    await setup?.close();
  });

  it("paginates >=21 generation and >=21 render jobs stably with identical timestamps and isolates users", async () => {
    const shared = new Date("2026-06-10T10:00:00.000Z");

    for (let i = 0; i < 22; i += 1) {
      const [quote] = await setup.db
        .insert(generationQuotes)
        .values({
          ownerUserId: ownerId,
          universeId: ownerUniverseId,
          kind: "image",
          modelCode: "image-draft",
          modelVersion: 1,
          credits: 4,
          prompt: `Prompt ${i}`,
          parameters: { prompt: `Prompt ${i}` },
          estimatedStorageBytes: 100_000,
          expiresAt: new Date(shared.getTime() + 600_000),
        })
        .returning({ id: generationQuotes.id });
      await setup.db.insert(generationJobs).values({
        ownerUserId: ownerId,
        universeId: ownerUniverseId,
        quoteId: quote!.id,
        idempotencyKey: `gen-${i}-${randomUUID()}`,
        status: i === 0 ? "QUEUED" : i === 1 ? "PROCESSING" : "COMPLETED",
        createdAt: i < 2 ? shared : new Date(shared.getTime() - i * 1_000),
      });
    }

    const genSeen = new Set<string>();
    let genCursor: string | undefined;
    do {
      const page = await listJobs(setup.db, ownerId, { limit: 10, cursor: genCursor });
      for (const item of page.items) {
        expect(genSeen.has(item.id)).toBe(false);
        genSeen.add(item.id);
      }
      genCursor = page.nextCursor ?? undefined;
    } while (genCursor);
    expect(genSeen.size).toBe(22);

    const otherGen = await listJobs(setup.db, otherId, { limit: 20 });
    expect(otherGen.items).toHaveLength(0);

    for (let i = 0; i < 22; i += 1) {
      const [asset] = await setup.db
        .insert(storedImages)
        .values({
          ownerUserId: ownerId,
          universeId: ownerUniverseId,
          assetType: "video",
          originalName: i === 0 ? null : `render-${i}.mp4`,
          mime: "video/mp4",
          bytes: 1024,
          sha256: i === 0 ? null : "a".repeat(64),
          width: i === 0 ? null : 1280,
          height: i === 0 ? null : 720,
          durationMs: i === 0 ? null : 2000,
          readyAt: i === 0 ? null : shared,
        })
        .returning({ id: storedImages.id });

      await setup.db.insert(renderJobs).values({
        ownerUserId: ownerId,
        universeId: ownerUniverseId,
        outputAssetId: asset!.id,
        idempotencyKey: `rnd-${i}-${randomUUID()}`,
        status: i === 0 ? "FAILED" : "COMPLETED",
        errorCode: i === 0 ? "RENDER_FAILED" : null,
        manifest: {
          schemaVersion: 2,
          storyId: randomUUID(),
          revision: 1,
          range: { startMs: 0, endMs: 2000 },
          width: 1280,
          height: 720,
          durationMs: 2000,
          composition: emptyComposition(),
        },
        createdAt: i < 2 ? shared : new Date(shared.getTime() - i * 1_000),
      });
    }

    const renderSeen = new Set<string>();
    let renderCursor: string | undefined;
    do {
      const page = await listRenderHistory(setup.db, ownerId, { limit: 10, cursor: renderCursor });
      for (const item of page.items) {
        expect(renderSeen.has(item.id)).toBe(false);
        renderSeen.add(item.id);
      }
      renderCursor = page.nextCursor ?? undefined;
    } while (renderCursor);
    expect(renderSeen.size).toBe(22);

    const otherRenders = await listRenderHistory(setup.db, otherId, { limit: 20 });
    expect(otherRenders.items).toHaveLength(0);

    // Queued job cancel releases reservation once; processing job rejects cancel
    const allJobs = await setup.db.select().from(generationJobs).where(eq(generationJobs.ownerUserId, ownerId));
    const queued = allJobs.find((j) => j.status === "QUEUED")!;
    const processing = allJobs.find((j) => j.status === "PROCESSING")!;
    const [grant] = await setup.db.select().from(creditGrants).where(eq(creditGrants.ownerUserId, ownerId));
    await setup.db.insert(creditLedger).values({
      grantId: grant!.id,
      ownerUserId: ownerId,
      eventKey: `reserve:${queued.id}`,
      type: "RESERVE",
      availableDelta: -4,
      reservedDelta: 4,
      jobId: queued.id,
    });
    const canceled = await requestCancellation(setup.db, ownerId, queued.id);
    expect(canceled.status).toBe("CANCELLED");
    const requested = await requestCancellation(setup.db, ownerId, processing.id);
    expect(requested.status).toBe("PROCESSING");
    expect(requested.cancelRequestedAt).not.toBeNull();
  });
});
