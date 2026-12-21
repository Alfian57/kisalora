import { execFile as execFileCallback } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { LegacyRenderManifest } from "@/db/schema";
import { mediaPath, type SourceAsset } from "./sources";

const execFile = promisify(execFileCallback);

function seconds(milliseconds: number) {
  return (milliseconds / 1000).toFixed(3);
}

function encodeSubtitleText(text: string) {
  return text.replace(/[\r\n]+/g, " ").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

function subtitleDocument(manifest: LegacyRenderManifest) {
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

export async function renderLegacy(manifest: LegacyRenderManifest, assets: Map<string, SourceAsset>, output: string, subtitlePath: string, renderTimeoutMs: number) {
  if (manifest.subtitles.length) await writeFile(subtitlePath, subtitleDocument(manifest), { flag: "wx", mode: 0o600 });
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
