import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";

const execFile = promisify(execFileCallback);
const FRAME_SIZE = 32 * 32 * 3;

export type VideoQualityIssue = "frozenEnding" | "endFrameSnap" | "lightingShift";

function distance(a: Buffer, b: Buffer) {
  let difference = 0;
  for (let i = 0; i < FRAME_SIZE; i++) difference += Math.abs(a[i] - b[i]);
  return difference / (FRAME_SIZE * 255);
}

function luminance(frame: Buffer) {
  let sum = 0;
  for (let i = 0; i < frame.length; i += 3) sum += 0.2126 * frame[i] + 0.7152 * frame[i + 1] + 0.0722 * frame[i + 2];
  return sum / (frame.length / 3);
}

/** Low-resolution temporal signals are advisory, including for intentional static shots and cuts. */
export function inspectVideoSamples(frames: Buffer[]): VideoQualityIssue[] {
  if (frames.length < 4 || frames.some((frame) => frame.length !== FRAME_SIZE)) return [];
  const differences = frames.slice(1).map((frame, index) => distance(frame, frames[index]));
  const ending = differences.slice(-2);
  const issues: VideoQualityIssue[] = [];
  if (ending.every((value) => value < 0.005)) issues.push("frozenEnding");
  if (ending.some((value) => value > 0.22) && differences.slice(-6, -2).every((value) => value < 0.06)) {
    issues.push("endFrameSnap");
  }
  if (Math.abs(luminance(frames[0]) - luminance(frames[frames.length - 1])) > 40) issues.push("lightingShift");
  return issues;
}

export async function sampleVideoQuality(path: string, durationMs: number) {
  // Sample up to 60 seconds at 4 fps; no audio, network protocols or unbounded decoded output.
  const duration = Math.min(60, durationMs / 1000);
  const { stdout } = await execFile("ffmpeg", [
    "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-threads", "2",
    "-i", path, "-t", String(duration), "-an", "-vf", "fps=4,scale=32:32:flags=area",
    "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ], { encoding: "buffer", timeout: 25000, maxBuffer: 800_000 });
  const frames: Buffer[] = [];
  for (let offset = 0; offset + FRAME_SIZE <= stdout.length; offset += FRAME_SIZE) {
    frames.push(stdout.subarray(offset, offset + FRAME_SIZE));
  }
  const final = frames.at(-1);
  if (!final) throw new Error("No video samples decoded.");
  return {
    issues: inspectVideoSamples(frames),
    lastFrame: await sharp(final, { raw: { width: 32, height: 32, channels: 3 } }).png().toBuffer(),
  };
}
