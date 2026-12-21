import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mockSubscriptions, plans, storedImages, stories, storyTimelines } from "@/db/schema";
import { assetFiles } from "@/modules/asset/storage";
import { renderInput } from "@/modules/render/contracts";
import { createRenderJob, readRenderJob } from "@/modules/render/service";
import { processNextRender } from "@/modules/render/worker";
import { createClip, emptyComposition } from "@/modules/timeline/composition";
import { fixture, startTestDatabase } from "./database";

const execFile = promisify(execFileCallback);

describe("layered MP4 rendering", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  beforeAll(async () => { setup = await startTestDatabase(); });
  afterAll(async () => { await setup?.close(); });

  it("renders video and extra audio with transformed WebP overlays across segmented parts and reuses a v2 request", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Layered render", language: "en" }).returning();

    const videoId = randomUUID();
    const videoPaths = await assetFiles(account.id, project.id, "video", videoId, true);
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=1280x720:r=30:d=2", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mp4", videoPaths.original]);
    const videoBytes = await readFile(videoPaths.original);
    await db.insert(storedImages).values({ id: videoId, ownerUserId: account.id, universeId: project.id,
      assetType: "video", renderSource: "mock", originalName: "source.mp4", mime: "video/mp4", bytes: videoBytes.length,
      sha256: createHash("sha256").update(videoBytes).digest("hex"), width: 1280, height: 720, durationMs: 2000, readyAt: new Date() });

    const overlayId = randomUUID();
    const overlayPaths = await assetFiles(account.id, project.id, "image", overlayId, true);
    const overlay = await sharp({ create: { width: 160, height: 100, channels: 4, background: { r: 255, g: 20, b: 20, alpha: 1 } } }).webp().toBuffer();
    await writeFile(overlayPaths.original, overlay);
    await db.insert(storedImages).values({ id: overlayId, ownerUserId: account.id, universeId: project.id,
      assetType: "image", renderSource: "mock", originalName: "overlay.webp", mime: "image/webp", bytes: overlay.length,
      sha256: createHash("sha256").update(overlay).digest("hex"), width: 160, height: 100, readyAt: new Date() });

    const audioId = randomUUID();
    const audioPaths = await assetFiles(account.id, project.id, "audio", audioId, true);
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=2", "-c:a", "libmp3lame", "-f", "mp3", audioPaths.original]);
    const audioBytes = await readFile(audioPaths.original);
    await db.insert(storedImages).values({ id: audioId, ownerUserId: account.id, universeId: project.id,
      assetType: "audio", renderSource: "mock", originalName: "extra.mp3", mime: "audio/mpeg", bytes: audioBytes.length,
      sha256: createHash("sha256").update(audioBytes).digest("hex"), durationMs: 2000, readyAt: new Date() });

    const composition = emptyComposition();
    composition.clips = [
      createClip("V1", 0, 2000, videoId),
      ...Array.from({ length: 16 }, (_, index) => {
        const clip = createClip("V2", index * 100, 100, overlayId);
        clip.opacity = 0.65; clip.crop = { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 }; clip.rotation = 12;
        clip.x = 0.35; clip.y = -0.25;
        return clip;
      }),
      { ...createClip("A1", 300, 1600, audioId), sourceMs: 200 },
    ];
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 2000 }, height: 720 });
    const key = randomUUID();
    const job = await createRenderJob(db, account.id, request, key);
    expect((await createRenderJob(db, account.id, request, key)).id).toBe(job.id);
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED", outputReadyAt: expect.any(Date) });
    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", output.original]);
    const probe = JSON.parse(stdout) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(Number(probe.format.duration)).toBeGreaterThan(1.8);
    expect(Number(probe.format.duration)).toBeLessThan(2.2);
    expect(probe.streams.some(({ codec_type }) => codec_type === "audio")).toBe(true);
    expect(probe.streams.find(({ codec_type }) => codec_type === "video")).toMatchObject({ width: 1280, height: 720 });
    const { stdout: pixels } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.75", "-i", output.original,
      "-frames:v", "1", "-vf", "crop=1:1:1050:180,format=rgb24", "-f", "rawvideo", "-"]);
    const [red, green, blue] = Buffer.from(pixels, "binary");
    expect(red).toBeGreaterThan(green * 1.5);
    expect(red).toBeGreaterThan(blue * 1.5);
    for (const frequency of [440, 880]) {
      const { stderr: audioStats } = await execFile("ffmpeg", ["-v", "info", "-ss", frequency === 880 ? "0.5" : "0.1", "-i", output.original,
        "-t", "0.8", "-af", `bandpass=f=${frequency}:width_type=h:width=80,volumedetect`, "-f", "null", "-"]);
      const mean = audioStats.match(/mean_volume: (-?[\d.]+) dB/);
      expect(mean, `expected ${frequency} Hz audio in output`).not.toBeNull();
      expect(Number(mean?.[1])).toBeGreaterThan(-40);
    }
  });
});
