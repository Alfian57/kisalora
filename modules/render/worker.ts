import { createHash, randomUUID } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { createReadStream } from "node:fs";
import { link, realpath, rm, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { renderJobs, storedImages, universes } from "@/db/schema";
import type { RenderManifest } from "@/db/schema";
import { assetFiles } from "@/modules/asset/storage";

const execFile = promisify(execFileCallback);
const renderTimeoutMs = 30 * 60_000;

type RenderClaim = typeof renderJobs.$inferSelect;
type SourceAsset = Pick<typeof storedImages.$inferSelect, "id" | "ownerUserId" | "universeId" | "assetType" | "mime" | "durationMs" | "readyAt">;

function seconds(milliseconds: number) {
  return (milliseconds / 1000).toFixed(3);
}

function encodeSubtitleText(text: string) {
  return text.replace(/[\r\n]+/g, " ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

function subtitleDocument(manifest: RenderManifest) {
  return manifest.subtitles.map((line, index) => [
    String(index + 1),
    `${formatSrtTime(line.startMs)} --> ${formatSrtTime(line.endMs)}`,
    encodeSubtitleText(line.text),
    "",
  ].join("\n")).join("\n");
}

function formatSrtTime(milliseconds: number) {
  const whole = Math.floor(milliseconds / 1000);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole % 3600 / 60);
  const secondsPart = whole % 60;
  const fraction = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secondsPart).padStart(2, "0")},${String(fraction).padStart(3, "0")}`;
}

async function mediaPath(asset: SourceAsset) {
  if (!asset.readyAt || !asset.mime || (asset.assetType !== "image" && asset.assetType !== "audio" && asset.assetType !== "video")) {
    throw new Error("Render source is not a ready media asset.");
  }
  const paths = await assetFiles(asset.ownerUserId, asset.universeId, asset.assetType, asset.id);
  if (await realpath(paths.original) !== paths.original) throw new Error("Render source path is invalid.");
  return paths.original;
}

async function claimRender(db: Database) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - renderTimeoutMs - 5 * 60_000);
    const [pending] = await tx.select().from(renderJobs).where(or(eq(renderJobs.status, "QUEUED"),
      and(eq(renderJobs.status, "PROCESSING"), lt(renderJobs.updatedAt, cutoff))))
      .orderBy(asc(renderJobs.createdAt), asc(renderJobs.id)).limit(1).for("update", { skipLocked: true });
    if (!pending) return null;
    const [claim] = await tx.update(renderJobs).set({ status: "PROCESSING", attempt: randomUUID(), updatedAt: now })
      .where(eq(renderJobs.id, pending.id)).returning();
    return claim ? { ...claim, previousAttempt: pending.attempt, recovered: pending.status === "PROCESSING" } : null;
  });
}

async function renderCommand(manifest: RenderManifest, assets: Map<string, SourceAsset>, output: string, subtitlePath: string) {
  const args: string[] = ["-hide_banner", "-nostdin", "-y", "-threads", "2"];
  const filter: string[] = [];
  const clipLabels: string[] = [];
  let index = 0;

  for (const clip of manifest.clips) {
    const asset = assets.get(clip.assetId);
    if (!asset) throw new Error("Render source is missing.");
    const path = await mediaPath(asset);
    const duration = clip.trimEndMs - clip.trimStartMs;
    args.push("-protocol_whitelist", "file,pipe");
    if (asset.assetType === "image") {
      args.push("-loop", "1", "-framerate", "30", "-t", seconds(duration), "-i", path);
    } else if (asset.assetType === "video") {
      args.push("-ss", seconds(clip.trimStartMs), "-t", seconds(duration), "-i", path);
    } else {
      throw new Error("Audio cannot be used as a video clip.");
    }
    const label = `clip${index}`;
    filter.push(`[${index}:v]trim=duration=${seconds(duration)},setpts=PTS-STARTPTS,scale=${manifest.width}:${manifest.height}:force_original_aspect_ratio=decrease,pad=${manifest.width}:${manifest.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[${label}]`);
    clipLabels.push(`[${label}]`);
    index += 1;
  }
  filter.push(`${clipLabels.join("")}concat=n=${clipLabels.length}:v=1:a=0[vbase]`);
  let videoOutput = "vbase";
  if (manifest.subtitles.length) {
    filter.push(`[${videoOutput}]subtitles=${subtitlePath}[vout]`);
    videoOutput = "vout";
  }

  const audioLabels: string[] = [];
  for (const track of manifest.audio) {
    const asset = assets.get(track.assetId);
    if (!asset || asset.assetType !== "audio") throw new Error("Render audio source is missing.");
    const path = await mediaPath(asset);
    const duration = track.endMs - track.startMs;
    args.push("-protocol_whitelist", "file,pipe", "-t", seconds(duration), "-i", path);
    const delay = Math.round(track.startMs);
    const label = `audio${audioLabels.length}`;
    filter.push(`[${index}:a]volume=${track.gain.toFixed(3)},adelay=${delay}|${delay},apad,atrim=duration=${seconds(manifest.durationMs)}[${label}]`);
    audioLabels.push(`[${label}]`);
    index += 1;
  }
  if (!audioLabels.length) {
    args.push("-f", "lavfi", "-t", seconds(manifest.durationMs), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    filter.push(`[${index}:a]atrim=duration=${seconds(manifest.durationMs)}[aout]`);
  } else if (audioLabels.length === 1) {
    filter.push(`${audioLabels[0]}atrim=duration=${seconds(manifest.durationMs)}[aout]`);
  } else {
    filter.push(`${audioLabels.join("")}amix=inputs=${audioLabels.length}:duration=longest:normalize=0,atrim=duration=${seconds(manifest.durationMs)}[aout]`);
  }
  args.push(
    "-filter_complex", filter.join(";"), "-map", `[${videoOutput}]`, "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-r", "30", "-c:a", "aac", "-b:a", "128k", "-t", seconds(manifest.durationMs),
    "-movflags", "+faststart", "-f", "mp4", output,
  );
  await execFile("ffmpeg", args, { timeout: renderTimeoutMs, maxBuffer: 2_000_000 });
}

async function probe(path: string) {
  const { stdout } = await execFile("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", path], {
    timeout: 30_000, maxBuffer: 256_000,
  });
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const video = parsed.streams?.find((stream) => stream.codec_type === "video");
  const audio = parsed.streams?.some((stream) => stream.codec_type === "audio");
  const duration = Number(parsed.format?.duration);
  if (!video?.width || !video.height || !audio || !Number.isFinite(duration)) throw new Error("Rendered media failed validation.");
  return { width: video.width, height: video.height, durationMs: Math.round(duration * 1000) };
}

async function finalize(db: Database, claim: RenderClaim, paths: Awaited<ReturnType<typeof assetFiles>>, metadata: Awaited<ReturnType<typeof probe>>, outputBytes: number, digest: string) {
  const now = new Date();
  await db.transaction(async (tx) => {
    const [owned] = await tx.select({ id: renderJobs.id }).from(renderJobs).where(and(
      eq(renderJobs.id, claim.id), eq(renderJobs.status, "PROCESSING"), eq(renderJobs.attempt, claim.attempt!),
    )).for("update");
    if (!owned) return;
    const [project] = await tx.select({ id: universes.id }).from(universes).where(and(
      eq(universes.id, claim.universeId), eq(universes.ownerUserId, claim.ownerUserId),
      isNull(universes.deletedAt),
    ));
    if (!project) throw new Error("Render project was removed.");
    await rm(paths.original, { force: true });
    await link(paths.temporary, paths.original);
    const [asset] = await tx.update(storedImages).set({
      assetType: "video", renderSource: "render", originalName: `render-${claim.id}.mp4`,
      mime: "video/mp4", bytes: outputBytes, sha256: digest,
      width: metadata.width, height: metadata.height, durationMs: metadata.durationMs, readyAt: now,
    }).where(and(eq(storedImages.id, claim.outputAssetId), isNull(storedImages.readyAt))).returning({ id: storedImages.id });
    if (!asset) throw new Error("Render reservation was already finalized.");
    await tx.update(renderJobs).set({ status: "COMPLETED", errorCode: null, updatedAt: now })
      .where(eq(renderJobs.id, claim.id));
  });
}

async function fail(db: Database, claim: RenderClaim, paths?: Awaited<ReturnType<typeof assetFiles>>) {
  await db.transaction(async (tx) => {
    const [owned] = await tx.update(renderJobs).set({ status: "FAILED", errorCode: "RENDER_FAILED", updatedAt: new Date() })
      .where(and(eq(renderJobs.id, claim.id), eq(renderJobs.status, "PROCESSING"), eq(renderJobs.attempt, claim.attempt!)))
      .returning({ id: renderJobs.id });
    if (!owned) return;
    if (paths) await rm(paths.original, { force: true });
    await tx.update(storedImages).set({ bytes: 1 }).where(and(
      eq(storedImages.id, claim.outputAssetId), isNull(storedImages.readyAt),
    ));
  });
}

export async function processNextRender(db: Database) {
  const claim = await claimRender(db);
  if (!claim) return false;
  let paths: Awaited<ReturnType<typeof assetFiles>> | undefined;
  let subtitlePath: string | undefined;
  try {
    const manifest = claim.manifest;
    const destination = await assetFiles(claim.ownerUserId, claim.universeId, "video", claim.outputAssetId, true);
    paths = { ...destination, temporary: `${destination.temporary}.${claim.attempt}` };
    if (claim.recovered) {
      const previous = claim.previousAttempt ? `${destination.temporary}.${claim.previousAttempt}` : destination.temporary;
      await rm(previous, { force: true });
      await rm(`${previous}.srt`, { force: true });
    }
    const ids = [...new Set([...manifest.clips.map((clip) => clip.assetId), ...manifest.audio.map((track) => track.assetId)])];
    const sourceRows = await db.select({
      id: storedImages.id, ownerUserId: storedImages.ownerUserId, universeId: storedImages.universeId,
      assetType: storedImages.assetType, mime: storedImages.mime, durationMs: storedImages.durationMs,
      readyAt: storedImages.readyAt,
    }).from(storedImages).where(and(
      inArray(storedImages.id, ids), eq(storedImages.ownerUserId, claim.ownerUserId),
      eq(storedImages.universeId, claim.universeId), isNotNull(storedImages.readyAt),
    ));
    if (sourceRows.length !== ids.length) throw new Error("Render sources changed before processing.");
    const assets = new Map(sourceRows.map((asset) => [asset.id, asset]));
    subtitlePath = `${paths.temporary}.srt`;
    if (manifest.subtitles.length) await writeFile(subtitlePath, subtitleDocument(manifest), { flag: "wx", mode: 0o600 });
    await renderCommand(manifest, assets, paths.temporary, subtitlePath);
    const metadata = await probe(paths.temporary);
    if (metadata.width !== manifest.width || metadata.height !== manifest.height
      || Math.abs(metadata.durationMs - manifest.durationMs) > 1500) throw new Error("Rendered output does not match its timeline.");
    const fileStats = await stat(paths.temporary);
    if (!fileStats.size || fileStats.size > 500_000_000) throw new Error("Rendered output exceeds the file limit.");
    const reservation = await db.select({ bytes: storedImages.bytes }).from(storedImages)
      .where(eq(storedImages.id, claim.outputAssetId)).limit(1);
    if (!reservation[0] || fileStats.size > reservation[0].bytes) throw new Error("Rendered output exceeded its reserved storage.");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(paths.temporary)) hash.update(chunk);
    const digest = hash.digest("hex");
    await finalize(db, claim, paths, metadata, fileStats.size, digest);
  } catch {
    await fail(db, claim, paths).catch(() => console.error("[render] Failed render needs storage reconciliation.", { jobId: claim.id }));
  } finally {
    if (paths) await rm(paths.temporary, { force: true }).catch(() => undefined);
    if (subtitlePath) await rm(subtitlePath, { force: true }).catch(() => undefined);
  }
  return true;
}
