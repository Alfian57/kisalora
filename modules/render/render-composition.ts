import { execFile as execFileCallback } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { LayeredRenderManifest } from "@/db/schema";
import { compositionSchema, FPS, isTitleTrack, sliceComposition, sourceSpanMs, type Composition } from "@/modules/timeline/composition";
import { computeTransitionMap } from "@/modules/timeline/motion";
import { audioFilter, captionFilters, seconds, titleFilters, visualFilters, type Frame } from "./filters";
import { mediaPath, type SourceAsset } from "./sources";

const execFile = promisify(execFileCallback);
const common = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
const audioCodec = ["-c:a", "aac", "-b:a", "128k"];
const mp4 = ["-movflags", "+faststart", "-f", "mp4"];

function remaining(deadline: number) {
  const ms = deadline - Date.now();
  if (ms <= 0) throw new Error("Render deadline exceeded.");
  return ms;
}

type Media = { path: string; audio: boolean; size: Frame; still: boolean };

async function inspectSource(asset: SourceAsset, deadline: number): Promise<Media> {
  const path = await mediaPath(asset);
  let audio = asset.assetType === "audio";
  let width = asset.width ?? 0;
  let height = asset.height ?? 0;
  if (asset.assetType === "video") {
    const { stdout } = await execFile("ffprobe", [
      "-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries", "stream=codec_type:stream_side_data=rotation",
      "-of", "json", path,
    ], { timeout: Math.min(remaining(deadline), 20_000), maxBuffer: 256_000 });
    const info = JSON.parse(stdout) as { streams: Array<{ codec_type: string; side_data_list?: { rotation?: number }[] }> };
    audio = info.streams.some((s) => s.codec_type === "audio");
    const video = info.streams.find((s) => s.codec_type === "video");
    if (video?.side_data_list?.some(({ rotation }) => Math.abs(rotation ?? 0) % 180 === 90)) [width, height] = [height, width];
  }
  return { path, audio, size: { width, height }, still: asset.assetType === "image" };
}

type Part = { composition: Composition; durationMs: number };

// Bound the number of open decoders for dense cuts. Split on a 100 ms boundary
// (three video frames and 4800 PCM samples), then stream-copy the encoded video.
function splitParts(composition: Composition, durationMs: number): Part[] {
  if (composition.clips.length <= 16 || durationMs < 200) {
    if (composition.clips.length > 64) throw new Error("Too many simultaneous render inputs.");
    return [{ composition, durationMs }];
  }
  const starts = composition.clips.map((c) => c.startMs).sort((a, b) => a - b);
  const half = Math.floor(starts[Math.floor(starts.length / 2)] / 100) * 100;
  const middle = Math.min(Math.max(100, half), Math.floor((durationMs - 100) / 100) * 100);
  return [
    ...splitParts(sliceComposition(composition, { startMs: 0, endMs: middle }), middle),
    ...splitParts(sliceComposition(composition, { startMs: middle, endMs: durationMs }), durationMs - middle),
  ];
}

async function renderPart(
  folder: string, frame: Frame, part: Part, sourceFor: (id: string) => Promise<Media>, deadline: number,
  output: string, intermediate: boolean,
) {
  const { composition, durationMs } = part;
  const duration = seconds(durationMs);
  const args = [...common, "-filter_complex_threads", "2"];
  const bgColor = composition.background.mode === "color" ? `0x${composition.background.color.slice(1)}` : "black";
  const filters = [
    `color=c=${bgColor}:s=${frame.width}x${frame.height}:r=${FPS}:d=${duration},format=rgba[base]`,
    `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[silence]`,
  ];
  const audio = ["[silence]"];
  const captions: string[] = [];
  const titles: { clip: Composition["clips"][number]; index: number }[] = [];
  const tracks = new Map(composition.tracks.map((track) => [track.id, track]));
  const clips = [...composition.clips].sort((a, b) => a.trackId.localeCompare(b.trackId) || a.startMs - b.startMs);
  const transitions = computeTransitionMap(clips);
  const blurTrackId = composition.background.mode === "blur"
    ? clips.find((clip) => clip.trackId.startsWith("V") && !tracks.get(clip.trackId)?.hidden && (clip.opacity > 0 || clip.keyframes.length > 0))?.trackId
    : undefined;
  let base = "base";
  let inputCount = 0;
  for (const [i, clip] of clips.entries()) {
    const track = tracks.get(clip.trackId)!;
    if (clip.trackId === "C1") {
      if (!track.hidden) captions.push(...await captionFilters(folder, frame, clip, i));
      continue;
    }
    if (isTitleTrack(clip.trackId)) {
      if (!track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0)) titles.push({ clip, index: i });
      continue;
    }
    if (!clip.assetId) throw new Error("Missing source asset.");
    const source = await sourceFor(clip.assetId);
    const audible = !clip.muted && !track.muted && track.gain > 0 && clip.gain > 0 && source.audio;
    const visible = clip.trackId.startsWith("V") && !track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0);
    if (!audible && !visible) continue;
    const index = inputCount++;
    args.push("-protocol_whitelist", "file,pipe", "-threads", "1");
    if (source.still) {
      // Decode static art once. The loop filter reuses the scaled frame.
      args.push("-framerate", String(FPS));
    } else {
      args.push("-ss", seconds(clip.sourceMs), "-t", seconds(sourceSpanMs(clip)));
    }
    args.push("-i", source.path);
    if (visible) {
      const blur = blurTrackId === clip.trackId ? composition.background : undefined;
      const visual = await visualFilters(folder, frame, source.size, clip, index, source.still, base, blur, transitions.get(clip.id));
      filters.push(visual.source, visual.overlay);
      base = visual.out;
    }
    if (audible) {
      filters.push(audioFilter(clip, track, index));
      audio.push(`[sound${index}]`);
    }
  }
  if (captions.length) {
    filters.push(`[${base}]${captions.join(",")}[captioned]`);
    base = "captioned";
  }
  for (const { clip, index } of titles) {
    const title = await titleFilters(folder, frame, clip, index, base);
    filters.push(title.source, title.overlay);
    base = title.out;
  }
  filters.push(`[${base}]format=yuv420p[video]`);
  filters.push(audio.length === 1 ? "[silence]anull[mix]"
    : `${audio.join("")}amix=inputs=${audio.length}:duration=first:normalize=0[mix]`);
  const bitrate = frame.height === 720 ? "3200k" : "7500k";
  // The script lives in an isolated attempt directory and avoids OS argument-size limits.
  await writeFile(join(folder, "composition.txt"), filters.join(";\n"), { mode: 0o600 });
  args.push("-filter_complex_script", "composition.txt", "-map", "[video]", "-map", "[mix]",
    "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "21",
    "-maxrate", bitrate, "-bufsize", bitrate, "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-t", duration, ...(intermediate ? ["-c:a", "pcm_s16le", "-f", "matroska"] : [...audioCodec, ...mp4]), output);
  await execFile("ffmpeg", args, { cwd: folder, timeout: remaining(deadline), maxBuffer: 1_000_000 });
}

export async function renderComposition(
  manifest: LayeredRenderManifest, assets: Map<string, SourceAsset>, output: string, timeoutMs: number,
) {
  const directory = `${output}.parts`;
  const deadline = Date.now() + timeoutMs;
  const sources = new Map<string, Media>();
  async function sourceFor(id: string) {
    const existing = sources.get(id);
    if (existing) return existing;
    const asset = assets.get(id);
    if (!asset) throw new Error("Source missing.");
    const media = await inspectSource(asset, deadline);
    sources.set(id, media);
    return media;
  }

  const parts = splitParts(compositionSchema.parse(manifest.composition), manifest.durationMs);
  await mkdir(directory, { mode: 0o700 });
  try {
    const names: string[] = [];
    for (const [index, part] of parts.entries()) {
      const path = parts.length > 1 ? `part-${index}.mkv` : output;
      await renderPart(directory, manifest, part, sourceFor, deadline, path, parts.length > 1);
      names.push(`file ${path}\nduration ${seconds(part.durationMs)}`);
    }
    if (parts.length > 1) {
      await writeFile(join(directory, "parts.txt"), names.join("\n"), { mode: 0o600 });
      await execFile("ffmpeg", [...common, "-protocol_whitelist", "file,pipe", "-f", "concat",
        "-safe", "1", "-i", "parts.txt", "-c:v", "copy", ...audioCodec, "-t", seconds(manifest.durationMs),
        ...mp4, output], { cwd: directory, timeout: remaining(deadline), maxBuffer: 1_000_000 });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
