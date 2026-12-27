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
import { defaultTextStyle } from "@/modules/timeline/text";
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

  it("renders 2x clip speed, extracted audio on A1, and 9:16 blurred canvas background", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Speed & Blur render", language: "en" }).returning();

    const videoId = randomUUID();
    const videoPaths = await assetFiles(account.id, project.id, "video", videoId, true);
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0x2080ff:s=1280x720:r=30:d=2", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mp4", videoPaths.original]);
    const videoBytes = await readFile(videoPaths.original);
    await db.insert(storedImages).values({ id: videoId, ownerUserId: account.id, universeId: project.id,
      assetType: "video", renderSource: "mock", originalName: "fast.mp4", mime: "video/mp4", bytes: videoBytes.length,
      sha256: createHash("sha256").update(videoBytes).digest("hex"), width: 1280, height: 720, durationMs: 2000, readyAt: new Date() });

    const composition = emptyComposition();
    composition.aspectRatio = "9:16";
    composition.background = { mode: "blur", color: "#000000", blur: 24 };
    composition.clips = [
      { ...createClip("V1", 0, 1000, videoId), speed: 2, muted: true },
      { ...createClip("A1", 0, 1000, videoId), speed: 2, extractedAudio: true },
    ];
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720 });
    const job = await createRenderJob(db, account.id, request, randomUUID());
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED" });

    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", output.original]);
    const probe = JSON.parse(stdout) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(Number(probe.format.duration)).toBeGreaterThan(0.85);
    expect(Number(probe.format.duration)).toBeLessThan(1.2);
    expect(probe.streams.find(({ codec_type }) => codec_type === "video")).toMatchObject({ width: 406, height: 720 });

    // Top letterbox area (y=40) should show the dimmed blurred blue backdrop rather than pure black.
    const { stdout: topPixel } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.4", "-i", output.original,
      "-frames:v", "1", "-vf", "crop=1:1:200:40,format=rgb24", "-f", "rawvideo", "-"]);
    const [r, , b] = Buffer.from(topPixel, "binary");
    expect(b).toBeGreaterThan(80);
    expect(b).toBeGreaterThan(r * 2);

    // Extracted 2x audio preserves pitch at 440Hz via atempo.
    const { stderr: audioStats } = await execFile("ffmpeg", ["-v", "info", "-ss", "0.1", "-i", output.original,
      "-t", "0.7", "-af", "bandpass=f=440:width_type=h:width=80,volumedetect", "-f", "null", "-"]);
    const mean = audioStats.match(/mean_volume: (-?[\d.]+) dB/);
    expect(mean).not.toBeNull();
    expect(Number(mean?.[1])).toBeGreaterThan(-40);
  });

  it("renders styled T1 title overlay with background box alongside C1 captions", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Title render", language: "en" }).returning();

    const composition = emptyComposition();
    composition.background = { mode: "color", color: "#101414", blur: 24 };
    const title = createClip("T1", 0, 1000, null, "CHAPTER ONE");
    title.textStyle = {
      ...defaultTextStyle(),
      font: "serif", bold: true, size: 0.1, color: "#17251c", strokeColor: "#000000",
      strokeWidth: 0, bgColor: "#d4b06a", bgOpacity: 1, align: "center", preset: "badge",
    };
    const caption = createClip("C1", 0, 1000, null, "Subtitle line");
    caption.textStyle = { ...caption.textStyle, bgColor: "#000000", bgOpacity: 0.8 };
    composition.clips = [title, caption];

    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720 });
    const job = await createRenderJob(db, account.id, request, randomUUID());
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED" });

    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    // Center of frame should contain gold badge background pixels (not dark #101414).
    const { stdout: buf } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", output.original,
      "-frames:v", "1", "-vf", "crop=80:40:600:320,format=rgb24", "-f", "rawvideo", "-"], { encoding: "buffer" });
    let goldPixels = 0;
    for (let i = 0; i < buf.length; i += 3) {
      if (buf[i] > 160 && buf[i + 1] > 130 && buf[i + 2] < 140) goldPixels++;
    }
    expect(goldPixels).toBeGreaterThan(200);
  });

  it("renders a held video frame with animated typewriter title and a continuing video clip", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Freeze", language: "en" }).returning();
    const videoId = randomUUID();
    const paths = await assetFiles(account.id, project.id, "video", videoId, true);
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=2",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
      "-shortest", "-c:v", "libx264", "-c:a", "aac", "-pix_fmt", "yuv420p", "-f", "mp4", paths.original]);
    const bytes = await readFile(paths.original);
    await db.insert(storedImages).values({ id: videoId, ownerUserId: account.id, universeId: project.id,
      assetType: "video", originalName: "source.mp4", mime: "video/mp4", bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), width: 320, height: 180, durationMs: 2000,
      readyAt: new Date() });
    const frozen = { ...createClip("V1", 0, 1000, videoId), freezeAtSourceMs: 500, muted: true };
    const continuation = { ...createClip("V1", 1000, 1000, videoId), sourceMs: 500 };
    continuation.speedCurve = { preset: "custom", points: [{ t: 0, speed: 0.5 }, { t: 1, speed: 1.5 }] };
    const title = createClip("T1", 0, 1000, null, "CHAPTER ONE");
    title.textStyle = { ...defaultTextStyle(), textAnim: "typewriter" };
    const composition = { ...emptyComposition(), clips: [frozen, continuation, title] };
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const job = await createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 2000 }, height: 720,
    }), randomUUID());
    await processNextRender(db);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED" });
    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", output.original]);
    expect(Number(stdout)).toBeCloseTo(2, 1);
  });

  it("renders B&W color preset on a colorful image while preserving RGBA alpha", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Color grade render", language: "en" }).returning();

    const imageId = randomUUID();
    const imagePaths = await assetFiles(account.id, project.id, "image", imageId, true);
    const redSquare = await sharp({ create: { width: 320, height: 180, channels: 4, background: { r: 230, g: 30, b: 20, alpha: 1 } } }).webp().toBuffer();
    await writeFile(imagePaths.original, redSquare);
    await db.insert(storedImages).values({ id: imageId, ownerUserId: account.id, universeId: project.id,
      assetType: "image", renderSource: "mock", originalName: "red.webp", mime: "image/webp", bytes: redSquare.length,
      sha256: createHash("sha256").update(redSquare).digest("hex"), width: 320, height: 180, readyAt: new Date() });

    const composition = emptyComposition();
    const graded = createClip("V1", 0, 1000, imageId);
    graded.color = { ...graded.color, filter: "bw", filterStrength: 1, brightness: 0.1 };
    composition.clips = [graded];

    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720 });
    const job = await createRenderJob(db, account.id, request, randomUUID());
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED" });

    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout: pixel } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", output.original,
      "-frames:v", "1", "-vf", "crop=1:1:640:360,format=rgb24", "-f", "rawvideo", "-"], { encoding: "buffer" });
    const [r, g, b] = pixel;
    // Originally pure bright red (230, 30, 20); after B&W filter R, G, B should be nearly equal gray!
    expect(Math.abs(r - g)).toBeLessThan(8);
    expect(Math.abs(g - b)).toBeLessThan(8);
    expect(r).toBeGreaterThan(50);
  });

  it("renders keyframes, in-animation, and cut-boundary dissolve transition between adjacent clips", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Motion & Transition", language: "en" }).returning();

    const makeSolid = async (name: string, r: number, g: number, b: number) => {
      const id = randomUUID();
      const paths = await assetFiles(account.id, project.id, "image", id, true);
      const buf = await sharp({ create: { width: 320, height: 180, channels: 4, background: { r, g, b, alpha: 1 } } }).webp().toBuffer();
      await writeFile(paths.original, buf);
      await db.insert(storedImages).values({ id, ownerUserId: account.id, universeId: project.id,
        assetType: "image", renderSource: "mock", originalName: name, mime: "image/webp", bytes: buf.length,
        sha256: createHash("sha256").update(buf).digest("hex"), width: 320, height: 180, readyAt: new Date() });
      return id;
    };

    const blueId = await makeSolid("blue.webp", 20, 40, 230);
    const redId = await makeSolid("red.webp", 230, 30, 20);

    const clipA = createClip("V1", 0, 1000, blueId);
    clipA.animation = { in: { kind: "zoomIn", durationMs: 250 }, out: { kind: "none", durationMs: 500 } };
    clipA.keyframes = [
      { id: randomUUID(), timeMs: 0, easing: "linear", scale: 1 },
      { id: randomUUID(), timeMs: 1000, easing: "linear", scale: 1.1 },
    ];
    const clipB = createClip("V1", 1000, 1000, redId);
    clipB.transitionIn = { kind: "dissolve", durationMs: 600 };

    const composition = emptyComposition();
    composition.clips = [clipA, clipB];

    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 2000 }, height: 720 });
    const job = await createRenderJob(db, account.id, request, randomUUID());
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED" });

    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const sampleCenter = async (sec: string) => {
      const { stdout } = await execFile("ffmpeg", ["-v", "error", "-ss", sec, "-i", output.original,
        "-frames:v", "1", "-vf", "crop=1:1:640:360,format=rgb24", "-f", "rawvideo", "-"], { encoding: "buffer" });
      return [stdout[0], stdout[1], stdout[2]] as const;
    };

    const [rEarly, , bEarly] = await sampleCenter("0.5");
    expect(bEarly).toBeGreaterThan(170);
    expect(rEarly).toBeLessThan(60);

    // At 1.0s cut boundary, dissolve blends blue clip A and red clip B (~50/50).
    const [rMid, , bMid] = await sampleCenter("1.0");
    expect(rMid).toBeGreaterThan(70);
    expect(bMid).toBeGreaterThan(70);

    const [rLate, , bLate] = await sampleCenter("1.6");
    expect(rLate).toBeGreaterThan(170);
    expect(bLate).toBeLessThan(60);
  });

  it("B-23: transitions exhausted stale render jobs to FAILED without retrying ffmpeg", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({ ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000) });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Poison Pill", language: "en" }).returning();
    const imgId = randomUUID();
    const imgPath = await assetFiles(account.id, project.id, "image", imgId, true);
    const buf = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 20, g: 40, b: 230, alpha: 1 } } }).webp().toBuffer();
    await writeFile(imgPath.original, buf);
    await db.insert(storedImages).values({ id: imgId, ownerUserId: account.id, universeId: project.id,
      assetType: "image", renderSource: "mock", originalName: "p.webp", mime: "image/webp", bytes: buf.length,
      sha256: createHash("sha256").update(buf).digest("hex"), width: 64, height: 64, readyAt: new Date() });

    const composition = emptyComposition();
    composition.clips = [createClip("V1", 0, 1000, imgId)];
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const request = renderInput.parse({ schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720 });
    const job = await createRenderJob(db, account.id, request, randomUUID());

    // Simulate a poison-pill job stuck in PROCESSING past lease timeout with 3 attempts already spent
    const { renderJobs } = await import("@/db/schema");
    await db.update(renderJobs).set({
      status: "PROCESSING",
      attempts: 3,
      attempt: randomUUID(),
      updatedAt: new Date(Date.now() - 60 * 60_000),
    }).where(eq(renderJobs.id, job.id));

    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "FAILED", errorCode: "RENDER_FAILED" });
    const [outputRow] = await db.select({ bytes: storedImages.bytes }).from(storedImages).where(eq(storedImages.id, job.outputAssetId));
    expect(outputRow?.bytes).toBe(1);
  });

  it("renders Explorer free plan 720p <=30s MP4 with top-right Kisalora watermark and enforces 30s/720p/quota/downgrade-retry guards", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    // Account stays on Explorer (no subscription)
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "Explorer Watermark", language: "en" }).returning();

    const imgId = randomUUID();
    const imgPath = await assetFiles(account.id, project.id, "image", imgId, true);
    const blueBuf = await sharp({ create: { width: 1280, height: 720, channels: 4, background: { r: 10, g: 24, b: 190, alpha: 1 } } }).webp().toBuffer();
    await writeFile(imgPath.original, blueBuf);
    await db.insert(storedImages).values({ id: imgId, ownerUserId: account.id, universeId: project.id,
      assetType: "image", renderSource: "mock", originalName: "blue.webp", mime: "image/webp", bytes: blueBuf.length,
      sha256: createHash("sha256").update(blueBuf).digest("hex"), width: 1280, height: 720, readyAt: new Date() });

    const composition = emptyComposition();
    composition.clips = [createClip("V1", 0, 35_000, imgId)];
    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });

    // Explorer rejects >30s duration
    await expect(createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 31_000 }, height: 720,
    }), randomUUID())).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Explorer rejects 1080p resolution
    await expect(createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 1080,
    }), randomUUID())).rejects.toMatchObject({ status: 403, code: "PLAN_LIMIT_REACHED" });

    // Explorer allows 720p <= 30s and stamps server-side watermark=true
    const wmJob = await createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720,
    }), randomUUID());
    expect(wmJob.watermark).toBe(true);
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, wmJob.id)).toMatchObject({ status: "COMPLETED", watermark: true });

    // Compare Explorer watermarked top-right region vs Starter clean export on the exact same solid blue frame
    const wmOutput = await assetFiles(account.id, project.id, "video", wmJob.outputAssetId);
    const { stdout: wmCorner } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", wmOutput.original,
      "-frames:v", "1", "-vf", "crop=240:64:1020:16,format=rgb24", "-f", "rawvideo", "-"], { encoding: "buffer" });

    // Create & process 2 more Explorer jobs (total 3/month allowed, 1 concurrent) then verify 4th is rejected
    for (let k = 0; k < 2; k += 1) {
      const extra = await createRenderJob(db, account.id, renderInput.parse({
        schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
        range: { startMs: 0, endMs: 1000 }, height: 720,
      }), randomUUID());
      expect(extra.watermark).toBe(true);
      expect(await processNextRender(db)).toBe(true);
    }
    await expect(createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720,
    }), randomUUID())).rejects.toMatchObject({ status: 403, code: "RENDER_LIMIT_REACHED" });

    // Upgrade to Starter -> clean watermark=false export, and verify downgrade-retry re-applies watermark=true
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const cleanJob = await createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1000 }, height: 720,
    }), randomUUID());
    expect(cleanJob.watermark).toBe(false);
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, cleanJob.id)).toMatchObject({ status: "COMPLETED", watermark: false });

    const cleanOutput = await assetFiles(account.id, project.id, "video", cleanJob.outputAssetId);
    const { stdout: cleanCorner } = await execFile("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", cleanOutput.original,
      "-frames:v", "1", "-vf", "crop=240:64:1020:16,format=rgb24", "-f", "rawvideo", "-"], { encoding: "buffer" });

    // Top-right corner must have significantly higher bright/warm watermark luminance on Explorer than on Starter!
    let diffPixels = 0;
    for (let i = 0; i < Math.min(wmCorner.length, cleanCorner.length); i += 3) {
      const dr = Math.abs(wmCorner[i] - cleanCorner[i]);
      const dg = Math.abs(wmCorner[i + 1] - cleanCorner[i + 1]);
      if (dr + dg > 35) diffPixels += 1;
    }
    expect(diffPixels).toBeGreaterThan(150);

    // Simulate Starter job failure + downgrade back to Explorer -> retry MUST enforce watermark=true
    const { renderJobs } = await import("@/db/schema");
    await db.update(renderJobs).set({ status: "FAILED", errorCode: "RENDER_FAILED" }).where(eq(renderJobs.id, cleanJob.id));
    await db.delete(mockSubscriptions).where(eq(mockSubscriptions.ownerUserId, account.id));
    // Clear earlier Explorer render records so retry fits within Explorer monthly quota
    await db.delete(renderJobs).where(eq(renderJobs.id, wmJob.id));
    const retried = await createRenderJob(db, account.id, renderInput.parse({ retryJobId: cleanJob.id }), randomUUID());
    expect(retried.watermark).toBe(true);
    // Drain the retried job so queue is clean for subsequent tests
    expect(await processNextRender(db)).toBe(true);
  });

  it("renders CapCut-class 4:5 clip with feathered circle mask, flipH, vignette effect, vector shape overlay, and audio voice FX", async () => {
    const { db } = setup;
    const { account, project } = await fixture(db);
    const [starter] = await db.select().from(plans).where(eq(plans.code, "starter"));
    await db.insert(mockSubscriptions).values({
      ownerUserId: account.id, planId: starter.id,
      periodStart: new Date(Date.now() - 60_000), periodEnd: new Date(Date.now() + 60_000),
    });
    const [story] = await db.insert(stories).values({ universeId: project.id, title: "CapCut FX Render", language: "en" }).returning();

    const imgId = randomUUID();
    const imgPath = await assetFiles(account.id, project.id, "image", imgId, true);
    const imgBuf = await sharp({ create: { width: 320, height: 320, channels: 4, background: { r: 220, g: 170, b: 60, alpha: 1 } } }).webp().toBuffer();
    await writeFile(imgPath.original, imgBuf);
    await db.insert(storedImages).values({ id: imgId, ownerUserId: account.id, universeId: project.id,
      assetType: "image", renderSource: "mock", originalName: "gold.webp", mime: "image/webp", bytes: imgBuf.length,
      sha256: createHash("sha256").update(imgBuf).digest("hex"), width: 320, height: 320, readyAt: new Date() });

    const audioId = randomUUID();
    const audioPath = await assetFiles(account.id, project.id, "audio", audioId, true);
    await execFile("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2", "-c:a", "libmp3lame", "-f", "mp3", audioPath.original]);
    const audioBuf = await readFile(audioPath.original);
    await db.insert(storedImages).values({ id: audioId, ownerUserId: account.id, universeId: project.id,
      assetType: "audio", renderSource: "mock", originalName: "voice.mp3", mime: "audio/mpeg", bytes: audioBuf.length,
      sha256: createHash("sha256").update(audioBuf).digest("hex"), durationMs: 2000, readyAt: new Date() });

    const composition = emptyComposition();
    composition.aspectRatio = "4:5";
    composition.fps = 30;
    const v1 = createClip("V1", 0, 1200, imgId);
    v1.flipH = true;
    v1.mask = { shape: "circle", x: 0, y: 0, width: 0.65, height: 0.65, feather: 0.08, rotation: 0, roundness: 0.1, invert: false };
    v1.effects = [{ id: randomUUID(), kind: "vignette", intensity: 0.45, enabled: true }];
    const sticker = createClip("T1", 0, 1200, null);
    sticker.shape = { kind: "arrow", fill: "#d6b56e", fillOpacity: 0.95, stroke: "#10251f", strokeWidth: 4, cornerRadius: 6, progress: 1 };
    const a1 = createClip("A1", 0, 1200, audioId);
    a1.audioFx = { eqLow: 2, eqMid: 0, eqHigh: 2, pan: 0, pitchSemitones: 0, voiceEffect: "radio", denoise: false, normalize: false, fadeCurve: "ease" };
    composition.clips = [v1, sticker, a1];

    await db.insert(storyTimelines).values({ storyId: story.id, revision: 1, composition, updatedBy: account.id });
    const job = await createRenderJob(db, account.id, renderInput.parse({
      schemaVersion: 2, universeId: project.id, storyId: story.id, revision: 1,
      range: { startMs: 0, endMs: 1200 }, height: 720,
    }), randomUUID());
    expect(await processNextRender(db)).toBe(true);
    expect(await readRenderJob(db, account.id, job.id)).toMatchObject({ status: "COMPLETED", watermark: false });

    const output = await assetFiles(account.id, project.id, "video", job.outputAssetId);
    const { stdout } = await execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", output.original]);
    const probe = JSON.parse(stdout) as { format: { duration: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
    expect(Number(probe.format.duration)).toBeGreaterThan(1.0);
    expect(probe.streams.find(({ codec_type }) => codec_type === "video")).toMatchObject({ width: 576, height: 720 });
    expect(probe.streams.some(({ codec_type }) => codec_type === "audio")).toBe(true);
  });
});
