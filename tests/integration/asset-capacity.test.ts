import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { renderJobs, storedImages, universes, user } from "@/db/schema";
import { reserveImageBytes } from "@/modules/asset/capacity";
import { plansCatalog } from "@/modules/plans/catalog";
import { startTestDatabase } from "./database";

vi.mock("server-only", () => ({}));

describe("reserveImageBytes capacity, quota & concurrency lock (TEST-P0-6)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let ownerId: string;
  let universeId: string;
  let storageDir: string;
  let envBackup: Record<string, string | undefined> = {};
  const keys = ["STORAGE_BACKEND", "STORAGE_ROOT", "SCRATCH_DIR", "STORAGE_MAX_DISK_BYTES", "STORAGE_MIN_FREE_BYTES"];

  beforeAll(async () => {
    setup = await startTestDatabase();
    db = setup.db;
    storageDir = await mkdtemp(join(tmpdir(), "kisalora-cap-"));
    const [u] = await db
      .insert(user)
      .values({ name: "Cap Owner", email: "cap-owner@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    ownerId = u!.id;
    const [uni] = await db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "Cap World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    universeId = uni!.id;
  });

  beforeEach(() => {
    envBackup = {};
    for (const k of keys) envBackup[k] = process.env[k];
    process.env.STORAGE_BACKEND = "s3";
    process.env.SCRATCH_DIR = storageDir;
    process.env.STORAGE_ROOT = storageDir;
    process.env.STORAGE_MIN_FREE_BYTES = "1024";
    delete process.env.STORAGE_MAX_DISK_BYTES;
  });

  afterEach(() => {
    for (const k of keys) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  afterAll(async () => {
    await rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
    await setup?.close();
  });

  it("enforces exact STORAGE_QUOTA_EXCEEDED, JOB_LIMIT_REACHED (ignoring failed renders), and STORAGE_MAX_DISK_BYTES", async () => {
    const explorer = plansCatalog.find((p) => p.code === "explorer")!;
    const tightLimits = { ...explorer.limits, storageBytes: 1000, jobs: 1 };

    // Reserve 600 bytes -> ok
    const id1 = await db.transaction((tx) => reserveImageBytes(tx, ownerId, universeId, 600, tightLimits));
    expect(id1).toBeTruthy();

    // Exceeding storage quota -> 403 STORAGE_QUOTA_EXCEEDED
    await expect(
      db.transaction((tx) => reserveImageBytes(tx, ownerId, universeId, 401, tightLimits)),
    ).rejects.toMatchObject({ status: 403, code: "STORAGE_QUOTA_EXCEEDED" });

    // Within storage quota but active job already running -> 429 JOB_LIMIT_REACHED
    await expect(
      db.transaction((tx) => reserveImageBytes(tx, ownerId, universeId, 200, tightLimits)),
    ).rejects.toMatchObject({ status: 429, code: "JOB_LIMIT_REACHED" });

    // Failed render job linked to reservation must NOT count as active job
    await db.insert(renderJobs).values({
      ownerUserId: ownerId,
      universeId,
      outputAssetId: id1,
      status: "FAILED",
      idempotencyKey: `cap-failed-${Date.now()}`,
      manifest: {
        schemaVersion: 2,
        storyId: "00000000-0000-4000-8000-000000000001",
        revision: 1,
        fps: 30,
        composition: { aspectRatio: "16:9", fps: 30, background: { mode: "black", color: "#000000", blur: 0 }, markers: [], loopRange: null, tracks: [], clips: [] },
        range: { startMs: 0, endMs: 1000 },
        durationMs: 1000,
        width: 1280,
        height: 720,
      },
    });
    const id2 = await db.transaction((tx) => reserveImageBytes(tx, ownerId, universeId, 200, tightLimits));
    expect(id2).toBeTruthy();

    // Global max disk bytes -> 503 STORAGE_UNAVAILABLE
    process.env.STORAGE_MAX_DISK_BYTES = "850";
    await expect(
      db.transaction((tx) => reserveImageBytes(tx, ownerId, universeId, 100, { ...tightLimits, storageBytes: 10_000, jobs: 10 })),
    ).rejects.toMatchObject({ status: 503, code: "STORAGE_UNAVAILABLE" });
  });

  it("serializes concurrent reserveImageBytes calls with pg_advisory_xact_lock", async () => {
    const [u2] = await db
      .insert(user)
      .values({ name: "Cap Concurrent", email: "cap-conc@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [uni2] = await db
      .insert(universes)
      .values({ ownerUserId: u2!.id, name: "Cap Conc World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    const explorer = plansCatalog.find((p) => p.code === "explorer")!;
    const limits = { ...explorer.limits, storageBytes: 1500, jobs: 5 };

    // 3 concurrent calls of 600 bytes each = 1800 > 1500; exactly 2 should succeed and 1 fail with 403
    const outcomes = await Promise.allSettled([
      db.transaction((tx) => reserveImageBytes(tx, u2!.id, uni2!.id, 600, limits)),
      db.transaction((tx) => reserveImageBytes(tx, u2!.id, uni2!.id, 600, limits)),
      db.transaction((tx) => reserveImageBytes(tx, u2!.id, uni2!.id, 600, limits)),
    ]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ status: 403, code: "STORAGE_QUOTA_EXCEEDED" });

    // Confirm dummy file doesn't affect DB-backed total
    await writeFile(join(storageDir, "note.txt"), "ok");
    const rows = await db.select().from(storedImages).where((await import("drizzle-orm")).eq(storedImages.ownerUserId, u2!.id));
    expect(rows).toHaveLength(2);
  });
});
