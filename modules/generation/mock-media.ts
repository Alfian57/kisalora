import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import type { ModelOperation } from "./model-registry";

const execFile = promisify(execFileCallback);

export async function renderMockVideo(referencePath: string, durationSeconds: number, outputPath: string, nativeAudio = true, audioPath?: string) {
  const frames = durationSeconds * 24;
  await execFile("ffmpeg", [
    "-hide_banner", "-nostdin", "-y", "-threads", "2", "-protocol_whitelist", "file,pipe", "-loop", "1", "-framerate", "24", "-i", referencePath,
    ...(audioPath ? ["-protocol_whitelist", "file,pipe", "-i", audioPath, "-af", "apad"] : nativeAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=" + durationSeconds] : []),
    "-t", String(durationSeconds), "-vf",
    `scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,zoompan=z='min(zoom+0.0005,1.05)':d=${frames}:s=1280x720:fps=24,format=yuv420p`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-c:a", "aac", "-b:a", "96k",
    "-movflags", "+faststart", "-f", "mp4", outputPath,
  ], { timeout: 120_000, maxBuffer: 2_000_000 });
}

export async function renderMockVoice(durationSeconds: number, outputPath: string) {
  await execFile("ffmpeg", [
    "-hide_banner", "-nostdin", "-y", "-f", "lavfi", "-i",
    `sine=frequency=440:sample_rate=44100:duration=${durationSeconds}`,
    "-af", "volume=0.08", "-codec:a", "libmp3lame", "-b:a", "96k", "-f", "mp3", outputPath,
  ], { timeout: 30_000, maxBuffer: 1_000_000 });
}

export async function renderMockAdvancedAudio(
  operation: ModelOperation,
  durationSeconds: number,
  outputPath: string,
) {
  const safeDuration = Math.max(1, Math.min(30, Math.round(durationSeconds || 4)));
  const freqByOp: Record<string, number> = {
    tts: 440,
    dialogue: 392,
    sfx: 220,
    music: 330,
    video_to_music: 294,
    stem_separation: 349,
    audio_isolation: 494,
    voice_changer: 523,
    voice_design: 466,
    dubbing: 415,
  };
  const freq = freqByOp[operation] ?? 440;
  await execFile("ffmpeg", [
    "-hide_banner", "-nostdin", "-y", "-f", "lavfi", "-i",
    `sine=frequency=${freq}:sample_rate=44100:duration=${safeDuration}`,
    "-af", "volume=0.08", "-codec:a", "libmp3lame", "-b:a", "96k", "-f", "mp3", outputPath,
  ], { timeout: 30_000, maxBuffer: 1_000_000 });
}

export async function renderMockLipSyncVideo(videoPath: string, audioPath: string, outputPath: string) {
  await execFile("ffmpeg", [
    "-hide_banner", "-nostdin", "-y", "-threads", "2",
    "-protocol_whitelist", "file,pipe", "-i", videoPath,
    "-protocol_whitelist", "file,pipe", "-i", audioPath,
    "-map", "0:v:0",
    "-map", "1:a:0",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "96k",
    "-af", "apad", "-shortest",
    "-movflags", "+faststart", "-f", "mp4", outputPath,
  ], { timeout: 120_000, maxBuffer: 2_000_000 });
}
