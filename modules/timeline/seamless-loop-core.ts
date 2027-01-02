import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { ApiError } from "@/lib/api-error";

const execFile = promisify(execFileCallback);

export type SeamlessLoopMode = "crossfade" | "boomerang";

export type VideoProbeResult = {
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
};

export async function probeVideoFile(filePath: string): Promise<VideoProbeResult> {
  const { stdout } = await execFile(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-show_entries",
      "format=duration",
      "-show_entries",
      "stream=codec_type,width,height",
      "-of",
      "json",
      filePath,
    ],
    { timeout: 15_000, maxBuffer: 256_000 },
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
  const hasAudio = Boolean(parsed.streams?.some((s) => s.codec_type === "audio"));
  const durationSec = Number(parsed.format?.duration ?? 0);
  const width = videoStream?.width ?? 0;
  const height = videoStream?.height ?? 0;
  if (!Number.isFinite(durationSec) || durationSec <= 0 || width <= 0 || height <= 0) {
    throw new Error("Unable to probe source video stream.");
  }
  return {
    durationMs: Math.round(durationSec * 1000),
    width,
    height,
    hasAudio,
  };
}

/**
 * Pure local FFmpeg 0-credit Seamless Loop / Boomerang B-Roll generator.
 * - `crossfade`: splits clip at midpoint, puts 2nd half before 1st half, and dissolves the original
 *   end→start seam in the middle via `xfade` (plus `acrossfade` for audio). Because frame 0 and the
 *   final frame both originate from the continuous midpoint, playback loops seamlessly with zero jump.
 * - `boomerang`: concatenates forward + reversed video (and audio if present) for ping-pong ambient loops.
 */
export async function createSeamlessLoopFile(
  inputPath: string,
  outputPath: string,
  mode: SeamlessLoopMode,
  crossfadeSeconds = 0.6,
): Promise<VideoProbeResult> {
  const info = await probeVideoFile(inputPath);
  const durationSec = info.durationMs / 1000;

  if (mode === "crossfade") {
    if (durationSec < 1.2) {
      throw new ApiError(422, "VIDEO_TOO_SHORT", "errors.validation");
    }
    const mid = Number((durationSec / 2).toFixed(3));
    const fade = Number(Math.min(Math.max(0.25, crossfadeSeconds), Math.max(0.25, mid * 0.4)).toFixed(3));
    const offset = Number(Math.max(0.1, durationSec - mid - fade).toFixed(3));

    const vFilter = [
      `[0:v]trim=start=${mid},setpts=PTS-STARTPTS,fps=30,format=yuv420p,settb=AVTB[v1]`,
      `[0:v]trim=start=0:end=${mid},setpts=PTS-STARTPTS,fps=30,format=yuv420p,settb=AVTB[v2]`,
      `[v1][v2]xfade=transition=fade:duration=${fade}:offset=${offset},format=yuv420p[vout]`,
    ];
    const aFilter = info.hasAudio
      ? [
          `[0:a]atrim=start=${mid},asetpts=PTS-STARTPTS[a1]`,
          `[0:a]atrim=start=0:end=${mid},asetpts=PTS-STARTPTS[a2]`,
          `[a1][a2]acrossfade=d=${fade}:c1=tri:c2=tri[aout]`,
        ]
      : [];

    const args = [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      inputPath,
      "-filter_complex",
      [...vFilter, ...aFilter].join(";"),
      "-map",
      "[vout]",
      ...(info.hasAudio ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outputPath,
    ];
    await execFile("ffmpeg", args, { timeout: 60_000, maxBuffer: 512_000 });
  } else {
    if (durationSec < 0.4) {
      throw new ApiError(422, "VIDEO_TOO_SHORT", "errors.validation");
    }
    const vFilter = [
      "[0:v]fps=30,format=yuv420p,split[vf][vr0]",
      "[vr0]reverse,setpts=PTS-STARTPTS[vr]",
      "[vf][vr]concat=n=2:v=1:a=0,format=yuv420p[vout]",
    ];
    const aFilter = info.hasAudio
      ? [
          "[0:a]asplit[af][ar0]",
          "[ar0]areverse,asetpts=PTS-STARTPTS[ar]",
          "[af][ar]concat=n=2:v=0:a=1[aout]",
        ]
      : [];

    const args = [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      inputPath,
      "-filter_complex",
      [...vFilter, ...aFilter].join(";"),
      "-map",
      "[vout]",
      ...(info.hasAudio ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "128k"] : ["-an"]),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outputPath,
    ];
    await execFile("ffmpeg", args, { timeout: 60_000, maxBuffer: 512_000 });
  }

  return probeVideoFile(outputPath);
}
