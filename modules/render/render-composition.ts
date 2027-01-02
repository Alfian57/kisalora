import { execFile as execFileCallback } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { LayeredRenderManifest } from "@/db/schema";
import {
  compositionSchema, FPS, isTitleTrack, sliceComposition, sourceSpanMs,
  type Clip, type Composition,
} from "@/modules/timeline/composition";
import { textAnimationState } from "@/modules/timeline/text";
import { computeTransitionMap } from "@/modules/timeline/motion";
import { hasActiveMask } from "@/modules/timeline/shapes";
import {
  adjustmentLayerFilters, audioFilter, captionFilters, graphicOverlayFilters,
  needsRichTextRaster, seconds, titleFilters, visualFilters, watermarkEmblemPath,
  watermarkFilters, writeMaskPng, writeRichTextPng, writeShapePng,
  type Frame,
} from "./filters";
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

type Media = { path: string; audio: boolean; size: Frame; still: boolean; durationMs: number | null };

async function inspectSource(asset: SourceAsset, deadline: number, workDir: string): Promise<Media> {
  const path = await mediaPath(asset, workDir);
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
  return { path, audio, size: { width, height }, still: asset.assetType === "image", durationMs: asset.durationMs ?? null };
}

async function textInput(folder: string, tag: string, clip: Clip, frame: Frame, mode: "caption" | "title", fps: number, deadline: number) {
  const animation = clip.textStyle.textAnim;
  if (animation !== "typewriter" && animation !== "bounce" && animation !== "fadeWords") {
    const path = await writeRichTextPng(folder, tag, clip, frame.width, frame.height, mode);
    return { args: ["-i", path], animated: false };
  }
  const frames = Math.max(1, Math.ceil(clip.durationMs * fps / 1000));
  const animationMs = animation === "typewriter" ? clip.durationMs * 0.85 : Math.min(450, clip.durationMs);
  const animatedFrames = Math.min(frames, Math.ceil(animationMs * fps / 1000) + 1);
  const runs: { path: string; frames: number; key: string }[] = [];
  for (let index = 0; index < animatedFrames; index += 1) {
    remaining(deadline);
    const state = textAnimationState(clip.text, clip.textStyle, index * 1000 / fps, clip.durationMs);
    const key = JSON.stringify(state);
    const previous = runs.at(-1);
    if (previous?.key === key) previous.frames += 1;
    else {
      const path = await writeRichTextPng(folder, `${tag}-${index}`, clip, frame.width, frame.height, mode, state);
      runs.push({ path, frames: 1, key });
    }
  }
  runs[runs.length - 1].frames += frames - animatedFrames;
  const concatPath = join(folder, `${tag}-animation.txt`);
  const content = ["ffconcat version 1.0", ...runs.flatMap((run) => [
    `file ${basename(run.path)}`, `option framerate ${fps}`, `duration ${(run.frames / fps).toFixed(9)}`,
  ]), `file ${basename(runs[runs.length - 1].path)}`, `option framerate ${fps}`].join("\n");
  await writeFile(concatPath, content, { mode: 0o600 });
  return { args: ["-f", "concat", "-safe", "0", "-i", concatPath], animated: true };
}

type Part = { composition: Composition; durationMs: number };

// Bound the number of open decoders for dense cuts while NEVER bisecting an active
// transition window (fixes dropped transitions across >16-clip render chunks).
export function findTransitionSafeSplitMs(composition: Composition, durationMs: number): number {
  const starts = composition.clips.map((c) => c.startMs).sort((a, b) => a - b);
  const target = Math.floor(starts[Math.floor(starts.length / 2)] / 100) * 100;
  const clampedTarget = Math.min(Math.max(100, target), Math.floor((durationMs - 100) / 100) * 100);

  const transitionZones: Array<{ start: number; end: number }> = [];
  for (const clip of composition.clips) {
    if (clip.transitionIn && clip.transitionIn.kind !== "none" && clip.transitionIn.durationMs > 0) {
      transitionZones.push({
        start: Math.max(0, clip.startMs - clip.transitionIn.durationMs),
        end: clip.startMs + clip.transitionIn.durationMs,
      });
    }
  }
  const insideTransition = (ms: number) =>
    transitionZones.some((zone) => ms > zone.start && ms < zone.end);

  if (!insideTransition(clampedTarget)) return clampedTarget;

  // Search outward in 100ms steps for nearest clean boundary outside any transition window
  const maxOffset = Math.floor(durationMs / 2);
  for (let delta = 100; delta <= maxOffset; delta += 100) {
    const right = clampedTarget + delta;
    if (right <= durationMs - 100 && !insideTransition(right)) return right;
    const left = clampedTarget - delta;
    if (left >= 100 && !insideTransition(left)) return left;
  }
  return clampedTarget;
}

function splitParts(composition: Composition, durationMs: number): Part[] {
  if (composition.clips.length <= 16 || durationMs < 200) {
    if (composition.clips.length > 64) throw new Error("Too many simultaneous render inputs.");
    return [{ composition, durationMs }];
  }
  const middle = findTransitionSafeSplitMs(composition, durationMs);
  return [
    ...splitParts(sliceComposition(composition, { startMs: 0, endMs: middle }), middle),
    ...splitParts(sliceComposition(composition, { startMs: middle, endMs: durationMs }), durationMs - middle),
  ];
}

async function renderPart(
  folder: string,
  frame: Frame,
  part: Part,
  sourceFor: (id: string) => Promise<Media>,
  deadline: number,
  output: string,
  intermediate: boolean,
  watermark: boolean,
  fps: number,
  masterAudioPreset: LayeredRenderManifest["masterAudioPreset"] = "raw",
  provenanceComment?: string,
  antiBandingExport = false,
) {
  const { composition, durationMs } = part;
  const duration = seconds(durationMs);
  const args = [...common, "-filter_complex_threads", "2"];
  const bgColor = composition.background.mode === "color" ? `0x${composition.background.color.slice(1)}` : "black";
  const filters = [
    `color=c=${bgColor}:s=${frame.width}x${frame.height}:r=${fps}:d=${duration},format=rgba[base]`,
    `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[silence]`,
  ];
  const audio = ["[silence]"];
  const captions: string[] = [];
  const richCaptionClips: { clip: Composition["clips"][number]; index: number }[] = [];
  const titles: { clip: Composition["clips"][number]; index: number }[] = [];
  const tracks = new Map(composition.tracks.map((track) => [track.id, track]));
  const hasSolo = composition.tracks.some((track) => track.solo);
  const clips = [...composition.clips]
    .filter((clip) => !clip.disabled)
    .sort((a, b) => a.trackId.localeCompare(b.trackId) || a.startMs - b.startMs);
  const transitions = computeTransitionMap(clips);
  const blurTrackId = composition.background.mode === "blur"
    ? clips.find(
        (clip) =>
          clip.trackId.startsWith("V")
          && !clip.isAdjustmentLayer
          && !tracks.get(clip.trackId)?.hidden
          && (clip.opacity > 0 || clip.keyframes.length > 0),
      )?.trackId
    : undefined;
  let base = "base";
  let inputCount = 0;

  for (const [i, clip] of clips.entries()) {
    const track = tracks.get(clip.trackId)!;
    if (clip.trackId === "C1") {
      if (!track.hidden) {
        if (needsRichTextRaster(clip.textStyle) || (clip.captionWords?.length ?? 0) > 0) {
          richCaptionClips.push({ clip, index: i });
        } else {
          captions.push(...await captionFilters(folder, frame, clip, i));
        }
      }
      continue;
    }
    if (isTitleTrack(clip.trackId)) {
      if (!track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0)) {
        titles.push({ clip, index: i });
      }
      continue;
    }
    if (clip.isAdjustmentLayer) {
      if (!track.hidden) {
        const adj = adjustmentLayerFilters(frame, clip, i, base);
        if (adj) {
          filters.push(adj.filter);
          base = adj.out;
        }
      }
      continue;
    }
    if (!clip.assetId) throw new Error("Missing source asset.");
    const source = await sourceFor(clip.assetId);
    const soloAllowed = !hasSolo || track.solo;
    const isFrozen = clip.freezeAtSourceMs !== null && clip.freezeAtSourceMs !== undefined;
    const audible = !isFrozen && soloAllowed && !clip.muted && !track.muted && track.gain > 0 && clip.gain > 0 && source.audio;
    const visible = clip.trackId.startsWith("V") && !track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0);
    if (!audible && !visible) continue;

    const index = inputCount++;
    args.push("-protocol_whitelist", "file,pipe", "-threads", "1");
    let inputPath = source.path;
    if (source.still || isFrozen) {
      if (isFrozen && !source.still) {
        inputPath = join(folder, `freeze-${index}.png`);
        const extract = (seekMs: number) => execFile("ffmpeg", [...common, "-protocol_whitelist", "file,pipe",
          "-ss", seconds(seekMs), "-i", source.path,
          "-map", "0:v:0", "-frames:v", "1", "-threads", "1", inputPath],
        { timeout: remaining(deadline), maxBuffer: 1_000_000 });
        await extract(clip.freezeAtSourceMs!);
        if (!(await stat(inputPath).catch(() => null)) && source.durationMs) {
          await extract(Math.max(0, Math.min(clip.freezeAtSourceMs!, source.durationMs - 100)));
        }
      }
      args.push("-framerate", String(fps));
    } else {
      args.push("-ss", seconds(clip.sourceMs), "-t", seconds(sourceSpanMs(clip)));
    }
    args.push("-i", inputPath);

    let maskInputIndex: number | undefined;
    if (visible && hasActiveMask(clip.mask)) {
      const maskPath = await writeMaskPng(folder, index, clip, frame.width, frame.height);
      maskInputIndex = inputCount++;
      args.push("-protocol_whitelist", "file,pipe", "-threads", "1", "-framerate", String(fps), "-i", maskPath);
    }

    if (visible) {
      const blur = blurTrackId === clip.trackId ? composition.background : undefined;
      const visual = await visualFilters(
        folder, frame, source.size, clip, index, source.still || isFrozen, base, blur,
        transitions.get(clip.id), maskInputIndex, fps,
      );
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

  for (const { clip, index } of richCaptionClips) {
    const words = clip.captionWords ?? [];
    const karaoke = (clip.textStyle.textAnim === "karaoke" || clip.textStyle.textAnim === "wordPop") && words.length > 0;
    if (karaoke && words.length <= 16) {
      // Emit word-synchronized highlight overlays for exact CapCut karaoke parity!
      for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
        const w = words[wIdx];
        const pngPath = await writeRichTextPng(folder, `c${index}w${wIdx}`, clip, frame.width, frame.height, "caption", {
          activeWordIndex: wIdx,
        });
        const imgIdx = inputCount++;
        args.push("-protocol_whitelist", "file,pipe", "-threads", "1", "-i", pngPath);
        const wStart = clip.startMs + w.startMs;
        const nextW = words[wIdx + 1];
        const wEnd = nextW ? clip.startMs + nextW.startMs : clip.startMs + clip.durationMs;
        const out = `kar${index}_${wIdx}`;
        filters.push(
          `[${base}][${imgIdx}:v:0]overlay=0:0:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(wStart)})*lt(t,${seconds(Math.max(wStart + 20, wEnd))})'[${out}]`,
        );
        base = out;
      }
    } else {
      const input = await textInput(folder, `c${index}`, clip, frame, "caption", fps, deadline);
      const imgIdx = inputCount++;
      args.push("-protocol_whitelist", "file,pipe", "-threads", "1", ...input.args);
      const overlay = await graphicOverlayFilters(folder, frame, clip, index, base, imgIdx, fps, input.animated);
      filters.push(overlay.source, overlay.overlay);
      base = overlay.out;
    }
  }

  for (const { clip, index } of titles) {
    if (clip.shape) {
      const shapePath = await writeShapePng(folder, index, clip, frame.width, frame.height);
      const shapeIdx = inputCount++;
      args.push("-protocol_whitelist", "file,pipe", "-threads", "1", "-i", shapePath);
      const gfx = await graphicOverlayFilters(folder, frame, clip, index, base, shapeIdx, fps);
      filters.push(gfx.source, gfx.overlay);
      base = gfx.out;
      continue;
    }
    if (needsRichTextRaster(clip.textStyle)) {
      const input = await textInput(folder, `t${index}`, clip, frame, "title", fps, deadline);
      const textIdx = inputCount++;
      args.push("-protocol_whitelist", "file,pipe", "-threads", "1", ...input.args);
      const gfx = await graphicOverlayFilters(folder, frame, clip, index, base, textIdx, fps, input.animated);
      filters.push(gfx.source, gfx.overlay);
      base = gfx.out;
      continue;
    }
    const title = await titleFilters(folder, frame, clip, index, base, fps);
    filters.push(title.source, title.overlay);
    base = title.out;
  }

  if (watermark) {
    const wmIndex = inputCount++;
    args.push("-protocol_whitelist", "file,pipe", "-threads", "1", "-i", watermarkEmblemPath());
    const wm = await watermarkFilters(folder, frame, base, wmIndex);
    filters.push(...wm.filters);
    base = wm.out;
  }

  const finalVideoChain = antiBandingExport
    ? `[${base}]deband=range=16:1thr=0.02:2thr=0.02:3thr=0.02:blur=1,noise=alls=6:allf=t+u,format=yuv420p[video]`
    : `[${base}]format=yuv420p[video]`;
  filters.push(finalVideoChain);
  const masterPreset = masterAudioPreset ?? "raw";
  const usesLoudnorm =
    masterPreset === "youtube_14" || masterPreset === "cinema_24" || masterPreset === "mobile_clarity";
  const masterAudioFilter =
    masterPreset === "youtube_14"
      ? "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,alimiter=limit=0.95"
      : masterPreset === "cinema_24"
        ? "loudnorm=I=-24:TP=-2.0:LRA=14,aresample=48000,alimiter=limit=0.95"
        : masterPreset === "mobile_clarity"
          ? "highpass=f=80,equalizer=f=2500:t=q:w=1.2:g=2.5,loudnorm=I=-14:TP=-1.5:LRA=9,aresample=48000,alimiter=limit=0.95"
          : "alimiter=limit=0.95";
  if (audio.length === 1) {
    filters.push("[silence]anull[mix]");
  } else if (usesLoudnorm) {
    // Mix an imperceptible -100 dBFS pink dither floor so FFmpeg loudnorm never emits NaN/Inf on silent clips.
    filters.push(`anoisesrc=d=${duration}:c=pink:r=48000:a=0.00001,aformat=channel_layouts=stereo[dither]`);
    filters.push(
      `${audio.join("")}[dither]amix=inputs=${audio.length + 1}:duration=first:normalize=0,${masterAudioFilter}[mix]`,
    );
  } else {
    filters.push(
      `${audio.join("")}amix=inputs=${audio.length}:duration=first:normalize=0,${masterAudioFilter}[mix]`,
    );
  }
  const qualitySide = Math.min(frame.width, frame.height);
  const bitrate = qualitySide <= 720 ? "3200k" : "7500k";
  await writeFile(join(folder, "composition.txt"), filters.join(";\n"), { mode: 0o600 });
  const provenanceMetaArgs = !intermediate && provenanceComment
    ? ["-metadata", `comment=${provenanceComment}`, "-metadata", "description=Created with Kisalora AI Studio"]
    : [];
  args.push("-filter_complex_script", "composition.txt", "-map", "[video]", "-map", "[mix]",
    "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "21",
    "-maxrate", bitrate, "-bufsize", bitrate, "-pix_fmt", "yuv420p", "-r", String(fps),
    "-t", duration, ...provenanceMetaArgs, ...(intermediate ? ["-c:a", "pcm_s16le", "-f", "matroska"] : [...audioCodec, ...mp4]), output);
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
    const media = await inspectSource(asset, deadline, directory);
    sources.set(id, media);
    return media;
  }

  const parsedComp = compositionSchema.parse(manifest.composition);
  const fps = manifest.fps ?? parsedComp.fps ?? FPS;
  const watermark = Boolean(manifest.watermark);
  const parts = splitParts(parsedComp, manifest.durationMs);
  await mkdir(directory, { mode: 0o700 });
  try {
    const names: string[] = [];
    for (const [index, part] of parts.entries()) {
      const path = parts.length > 1 ? `part-${index}.mkv` : output;
      await renderPart(
        directory, manifest, part, sourceFor, deadline, path, parts.length > 1, watermark, fps,
        manifest.masterAudioPreset, manifest.provenanceComment, Boolean(manifest.antiBandingExport),
      );
      names.push(`file ${path}\nduration ${seconds(part.durationMs)}`);
    }
    if (parts.length > 1) {
      await writeFile(join(directory, "parts.txt"), names.join("\n"), { mode: 0o600 });
      const finalMetaArgs = manifest.provenanceComment
        ? ["-metadata", `comment=${manifest.provenanceComment}`, "-metadata", "description=Created with Kisalora AI Studio"]
        : [];
      await execFile("ffmpeg", [...common, "-protocol_whitelist", "file,pipe", "-f", "concat",
        "-safe", "1", "-i", "parts.txt", "-c:v", "copy", ...audioCodec, "-t", seconds(manifest.durationMs),
        ...finalMetaArgs, ...mp4, output], { cwd: directory, timeout: remaining(deadline), maxBuffer: 1_000_000 });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
