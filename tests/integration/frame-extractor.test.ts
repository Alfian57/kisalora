import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { assetDependencies, storedImages, universes, user } from "@/db/schema";
import { extractAndPersistVideoTailFrame } from "@/modules/generation/frame-extractor";
import { startTestDatabase } from "./database";

const execFile = promisify(execFileCallback);

vi.mock("server-only", () => ({}));

describe("frame-extractor real MP4 tail frame & savepoint rollback (TEST-P1-5, BUG-015)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let ownerId: string;
  let universeId: string;
  let videoAssetId: string;
  let storageDir: string;
  let prevRoot: string | undefined;
  let prevBackend: string | undefined;
  let prevScratch: string | undefined;

  beforeAll(async () => {
    prevRoot = process.env.STORAGE_ROOT;
    prevBackend = process.env.STORAGE_BACKEND;
    prevScratch = process.env.SCRATCH_DIR;
    storageDir = await mkdtemp(join(tmpdir(), "kisalora-frame-ext-"));
    process.env.STORAGE_ROOT = storageDir;
    process.env.SCRATCH_DIR = storageDir;
    process.env.STORAGE_BACKEND = "local";

    setup = await startTestDatabase();
    db = setup.db;
    const [u] = await db
      .insert(user)
      .values({ name: "Frame Owner", email: "frame-ext@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    ownerId = u!.id;
    const [uni] = await db
      .insert(universes)
      .values({ ownerUserId: ownerId, name: "Frame World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    universeId = uni!.id;

    const [vid] = await db
      .insert(storedImages)
      .values({
        ownerUserId: ownerId,
        universeId,
        assetType: "video",
        mime: "video/mp4",
        bytes: 1024,
        width: 160,
        height: 90,
        durationMs: 1000,
        readyAt: new Date(),
        approvedAt: new Date(),
        originalName: "clip.mp4",
        sha256: "c".repeat(64),
      })
      .returning({ id: storedImages.id });
    videoAssetId = vid!.id;
  });

  afterAll(async () => {
    if (prevRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevRoot;
    if (prevBackend === undefined) delete process.env.STORAGE_BACKEND;
    else process.env.STORAGE_BACKEND = prevBackend;
    if (prevScratch === undefined) delete process.env.SCRATCH_DIR;
    else process.env.SCRATCH_DIR = prevScratch;
    await rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
    await setup?.close();
  });

  it("extracts final PNG frame from real MP4, records assetDependencies, and stays safe on corrupt video", async () => {
    const mp4Path = join(storageDir, "sample.mp4");
    await execFile("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=0x165238:s=160x90:d=0.6:r=10",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4Path,
    ], { timeout: 15_000 });

    const tailId = await db.transaction((tx) =>
      extractAndPersistVideoTailFrame(tx, {
        ownerUserId: ownerId,
        universeId,
        videoAssetId,
        videoPath: mp4Path,
        videoTitle: "Sample Shot",
        folder: "Generated",
        now: new Date(),
      }),
    );
    expect(tailId).toBeTruthy();

    const [tailRow] = await db.select().from(storedImages).where(eq(storedImages.id, tailId!));
    expect(tailRow?.renderSource).toBe("extract");
    expect(tailRow?.parentAssetId).toBe(videoAssetId);
    expect(tailRow?.mime).toBe("image/png");
    expect(tailRow?.width).toBe(160);
    expect(tailRow?.height).toBe(90);

    const deps = await db.select().from(assetDependencies).where(eq(assetDependencies.sourceAssetId, videoAssetId));
    expect(deps.some((d) => d.targetAssetId === tailId)).toBe(true);

    // Corrupt MP4 must return null cleanly without aborting outer transaction (SAVEPOINT guard, BUG-015)
    const badPath = join(storageDir, "corrupt.mp4");
    await writeFile(badPath, Buffer.from("not-a-valid-video"));
    const corruptResult = await db.transaction(async (tx) => {
      const extracted = await extractAndPersistVideoTailFrame(tx, {
        ownerUserId: ownerId,
        universeId,
        videoAssetId,
        videoPath: badPath,
        videoTitle: "Corrupt",
        folder: "Generated",
        now: new Date(),
      });
      // Outer transaction MUST remain healthy (no SQLSTATE 25P02)
      const [stillAlive] = await tx.select({ id: universes.id }).from(universes).where(eq(universes.id, universeId));
      return { extracted, stillAlive: Boolean(stillAlive) };
    });
    expect(corruptResult).toEqual({ extracted: null, stillAlive: true });
  });

  it("IT2-09: returns null and leaves zero orphaned files when account is over storage quota", async () => {
    const { readdir } = await import("node:fs/promises");
    const [overUser] = await db
      .insert(user)
      .values({ name: "Over Quota", email: "frame-quota@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const [overUni] = await db
      .insert(universes)
      .values({ ownerUserId: overUser!.id, name: "Full World", description: "", genre: "", projectLanguage: "en" })
      .returning({ id: universes.id });
    const [overVid] = await db
      .insert(storedImages)
      .values({
        ownerUserId: overUser!.id,
        universeId: overUni!.id,
        assetType: "video",
        mime: "video/mp4",
        bytes: 1024 * 1024 * 1024 * 10, // exceeds Explorer quota
        width: 160,
        height: 90,
        durationMs: 1000,
        readyAt: new Date(),
        approvedAt: new Date(),
        originalName: "huge.mp4",
        sha256: "d".repeat(64),
      })
      .returning({ id: storedImages.id });

    const mp4Path = join(storageDir, "quota-sample.mp4");
    await execFile("ffmpeg", [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=0x165238:s=160x90:d=0.6:r=10",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4Path,
    ], { timeout: 15_000 });

    const result = await db.transaction((tx) =>
      extractAndPersistVideoTailFrame(tx, {
        ownerUserId: overUser!.id,
        universeId: overUni!.id,
        videoAssetId: overVid!.id,
        videoPath: mp4Path,
        videoTitle: "Quota Blocked",
        folder: "Generated",
        now: new Date(),
      }),
    );
    expect(result).toBeNull();

    const userStorageDir = join(storageDir, overUser!.id);
    const exists = await readdir(userStorageDir).catch(() => [] as string[]);
    expect(exists).toHaveLength(0);
  });
});
