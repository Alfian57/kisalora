import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";

const execFile = promisify(execFileCallback);
const FRAME_SIZE = 32 * 32 * 3;

export type VideoQualityIssue = "frozenEnding" | "endFrameSnap" | "lightingShift";

export type FreezeInterval = {
  startSec: number;
  endSec: number;
  durationSec: number;
  position: "start" | "mid" | "tail";
};

export type CatchUpSpikeFinding = {
  staticStartSec: number;
  spikeAtSec: number;
  baselineDiff: number;
  spikeDiff: number;
  ratio: number;
};

export type AudioTechnicalScan = {
  hasAudioStream: boolean;
  meanLufs: number | null;
  truePeakDbfs: number | null;
  clippingDetected: boolean;
  mostlySilent: boolean;
};

export type DeepVideoQualityReport = {
  durationSec: number;
  issues: VideoQualityIssue[];
  freezeIntervals: FreezeInterval[];
  detectedCutsMs: number[];
  catchUpSpikes: CatchUpSpikeFinding[];
  flickerScore: number;
  backgroundFlicker: boolean;
  exposurePumpingDetected: boolean;
  burnedSubtitleRisk: boolean;
  audioScan: AudioTechnicalScan;
  tailFreezeTrimMs: number | null;
  recommendations: string[];
};

function distance(a: Buffer, b: Buffer) {
  let difference = 0;
  for (let i = 0; i < FRAME_SIZE; i++) difference += Math.abs(a[i] - b[i]);
  return difference / (FRAME_SIZE * 255);
}

function borderDistance(a: Buffer, b: Buffer) {
  // Compare outer 4-pixel border ring of 32x32 RGB frame to isolate background flicker
  let diff = 0;
  let count = 0;
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      if (x >= 4 && x < 28 && y >= 4 && y < 28) continue;
      const idx = (y * 32 + x) * 3;
      diff += Math.abs(a[idx]! - b[idx]!) + Math.abs(a[idx + 1]! - b[idx + 1]!) + Math.abs(a[idx + 2]! - b[idx + 2]!);
      count += 3;
    }
  }
  return diff / Math.max(1, count * 255);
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

/**
 * Pure catch-up spike detector (V6 signature): flags >= 1.5s near-static hold
 * immediately followed by a sudden > 3x motion jump.
 */
export function detectCatchUpSpikes(
  frameDiffs: readonly number[],
  fps = 4,
): CatchUpSpikeFinding[] {
  const minStaticFrames = Math.max(4, Math.round(fps * 1.5));
  if (frameDiffs.length <= minStaticFrames) return [];
  const spikes: CatchUpSpikeFinding[] = [];
  let staticRun = 0;
  let staticSum = 0;

  for (let i = 0; i < frameDiffs.length; i += 1) {
    const d = frameDiffs[i]!;
    if (d < 0.015) {
      staticRun += 1;
      staticSum += d;
    } else {
      if (staticRun >= minStaticFrames) {
        const baseline = Math.max(0.002, staticSum / staticRun);
        const ratio = d / baseline;
        if (d > 0.08 && ratio >= 3) {
          spikes.push({
            staticStartSec: Number(((i - staticRun) / fps).toFixed(2)),
            spikeAtSec: Number((i / fps).toFixed(2)),
            baselineDiff: Number(baseline.toFixed(4)),
            spikeDiff: Number(d.toFixed(4)),
            ratio: Number(ratio.toFixed(1)),
          });
        }
      }
      staticRun = 0;
      staticSum = 0;
    }
  }
  return spikes;
}

/**
 * Pure temporal flicker scorer using luminance second-difference oscillation + outer border MAD oscillation.
 * Returns normalized 0..100 flicker score and boolean flag (> 28 indicates noticeable background flicker).
 */
export function computeTemporalFlicker(frames: readonly Buffer[]): {
  flickerScore: number;
  backgroundFlicker: boolean;
} {
  if (frames.length < 5 || frames.some((f) => f.length !== FRAME_SIZE)) {
    return { flickerScore: 0, backgroundFlicker: false };
  }
  const lums = frames.map(luminance);
  let oscCount = 0;
  let secondDiffSum = 0;
  for (let i = 2; i < lums.length; i += 1) {
    const d1 = lums[i - 1]! - lums[i - 2]!;
    const d2 = lums[i]! - lums[i - 1]!;
    // Alternating sign changes indicate flicker oscillation rather than steady pan/fade
    if (d1 * d2 < 0 && Math.abs(d2 - d1) > 4) {
      oscCount += 1;
    }
    secondDiffSum += Math.abs(d2 - d1);
  }
  const avgSecondDiff = secondDiffSum / Math.max(1, lums.length - 2);
  let borderOsc = 0;
  for (let i = 2; i < frames.length; i += 1) {
    const b1 = borderDistance(frames[i - 1]!, frames[i - 2]!);
    const b2 = borderDistance(frames[i]!, frames[i - 1]!);
    if (Math.abs(b2 - b1) > 0.025) borderOsc += 1;
  }
  const oscRatio = oscCount / Math.max(1, lums.length - 2);
  const borderRatio = borderOsc / Math.max(1, frames.length - 2);
  const score = Math.min(100, Math.round(avgSecondDiff * 2.2 + oscRatio * 45 + borderRatio * 35));
  return {
    flickerScore: score,
    backgroundFlicker: score >= 28,
  };
}

/**
 * Pure bottom-band high-contrast edge anomaly detector for accidental AI burned-in
 * gibberish subtitles/captions (bottom 22% horizontal stroke spike vs mid-frame).
 */
export function detectBottomBandTextArtifact(frames: Buffer[]): boolean {
  if (frames.length < 3) return false;
  let flaggedFrames = 0;
  for (const frame of frames) {
    if (frame.length !== FRAME_SIZE) continue;
    let midEdges = 0;
    let midCount = 0;
    let botEdges = 0;
    let botCount = 0;
    for (let y = 10; y < 31; y += 1) {
      const isBottom = y >= 25;
      for (let x = 4; x < 27; x += 1) {
        const i1 = (y * 32 + x) * 3;
        const i2 = (y * 32 + x + 1) * 3;
        const l1 = 0.2126 * frame[i1]! + 0.7152 * frame[i1 + 1]! + 0.0722 * frame[i1 + 2]!;
        const l2 = 0.2126 * frame[i2]! + 0.7152 * frame[i2 + 1]! + 0.0722 * frame[i2 + 2]!;
        const edge = Math.abs(l1 - l2);
        if (isBottom) {
          botEdges += edge;
          botCount += 1;
        } else if (y < 23) {
          midEdges += edge;
          midCount += 1;
        }
      }
    }
    const midMean = midEdges / Math.max(1, midCount);
    const botMean = botEdges / Math.max(1, botCount);
    if (botMean > 28 && botMean > midMean * 2.1) {
      flaggedFrames += 1;
    }
  }
  return flaggedFrames >= Math.ceil(frames.length * 0.4);
}

/**
 * Detects night/low-light auto-exposure pumping (repeated up-and-down global brightness surges
 * across consecutive frames, distinct from a single motivated lighting transition).
 */
export function detectExposurePumping(frames: Buffer[]): boolean {
  if (frames.length < 6) return false;
  const lums = frames.filter((f) => f.length === FRAME_SIZE).map(luminance);
  if (lums.length < 6) return false;
  let reversals = 0;
  let prevDelta = 0;
  for (let i = 1; i < lums.length; i += 1) {
    const delta = lums[i]! - lums[i - 1]!;
    if (Math.abs(delta) < 6) continue;
    if (prevDelta !== 0 && Math.sign(delta) !== Math.sign(prevDelta)) {
      reversals += 1;
    }
    prevDelta = delta;
  }
  return reversals >= 3;
}

export function parseFreezedetectStderr(stderr: string, durationSec: number): FreezeInterval[] {
  const intervals: FreezeInterval[] = [];
  let currentStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = /freeze_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = /freeze_end:\s*([0-9.]+)/.exec(line);
    const durMatch = /freeze_duration:\s*([0-9.]+)/.exec(line);
    if (endMatch && currentStart !== null) {
      const endSec = Number(endMatch[1]);
      const durSec = durMatch ? Number(durMatch[1]) : Math.max(0, endSec - currentStart);
      const position: FreezeInterval["position"] =
        currentStart <= 0.25
          ? "start"
          : endSec >= durationSec - 0.35
            ? "tail"
            : "mid";
      intervals.push({
        startSec: Number(currentStart.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        durationSec: Number(durSec.toFixed(2)),
        position,
      });
      currentStart = null;
    }
  }
  // Handle freeze that extends to EOF without freeze_end
  if (currentStart !== null && durationSec - currentStart >= 0.45) {
    intervals.push({
      startSec: Number(currentStart.toFixed(2)),
      endSec: Number(durationSec.toFixed(2)),
      durationSec: Number(Math.max(0, durationSec - currentStart).toFixed(2)),
      position: currentStart <= 0.25 ? "start" : "tail",
    });
  }
  return intervals;
}

export function parseScdetStderr(stderr: string): number[] {
  const cuts: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    const m = /lavfi\.scd\.time:\s*([0-9.]+)/.exec(line);
    if (m) {
      const ms = Math.round(Number(m[1]) * 1000);
      if (Number.isFinite(ms) && ms > 0) cuts.push(ms);
    }
  }
  return cuts;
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
    frames,
  };
}

/**
 * Detects visual trailing freeze duration via FFmpeg `freezedetect` (used by Sequencer Auto Tail-Freeze Trim).
 * Returns target trimmed duration in ms (`freezeStartMs + 250ms`) when tail freeze >= 800ms, else null.
 */
export async function detectVisualTailFreezeMs(path: string, durationMs: number): Promise<number | null> {
  const durationSec = Math.min(120, Math.max(0.5, durationMs / 1000));
  try {
    const { stderr } = await execFile(
      "ffmpeg",
      [
        "-nostdin", "-protocol_whitelist", "file,pipe", "-threads", "2",
        "-i", path, "-t", String(durationSec), "-an",
        "-vf", "freezedetect=n=-50dB:d=0.5",
        "-f", "null", "-",
      ],
      { timeout: 20_000, maxBuffer: 512_000 },
    );
    const intervals = parseFreezedetectStderr(stderr, durationSec);
    const tail = intervals.findLast((iv) => iv.position === "tail" && iv.durationSec >= 0.8);
    if (!tail) return null;
    const trimmedMs = Math.round(tail.startSec * 1000) + 250;
    return trimmedMs >= 500 && trimmedMs < durationMs - 300 ? trimmedMs : null;
  } catch {
    return null;
  }
}

export async function scanAudioTechnical(path: string): Promise<AudioTechnicalScan> {
  try {
    const { stdout } = await execFile(
      "ffprobe",
      ["-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
      { timeout: 10_000, maxBuffer: 32_000 },
    );
    if (!stdout.trim()) {
      return { hasAudioStream: false, meanLufs: null, truePeakDbfs: null, clippingDetected: false, mostlySilent: true };
    }
    const { stderr } = await execFile(
      "ffmpeg",
      [
        "-nostdin", "-protocol_whitelist", "file,pipe", "-threads", "2",
        "-i", path, "-t", "60", "-vn",
        "-af", "ebur128=peak=true",
        "-f", "null", "-",
      ],
      { timeout: 20_000, maxBuffer: 512_000 },
    );
    const iMatch = /I:\s*(-?[0-9.]+)\s*LUFS/.exec(stderr);
    const peakMatch = /Peak:\s*(-?[0-9.]+)\s*dBFS/.exec(stderr);
    const meanLufs = iMatch ? Number(iMatch[1]) : null;
    const truePeakDbfs = peakMatch ? Number(peakMatch[1]) : null;
    return {
      hasAudioStream: true,
      meanLufs: Number.isFinite(meanLufs) ? meanLufs : null,
      truePeakDbfs: Number.isFinite(truePeakDbfs) ? truePeakDbfs : null,
      clippingDetected: typeof truePeakDbfs === "number" && truePeakDbfs >= -0.5,
      mostlySilent: typeof meanLufs === "number" && meanLufs <= -55,
    };
  } catch {
    return { hasAudioStream: false, meanLufs: null, truePeakDbfs: null, clippingDetected: false, mostlySilent: true };
  }
}

/**
 * Extracts PNG frame pair (`before`, `after`) around a cut timestamp (t_cut - 42ms, t_cut + 42ms)
 * for visual continuity inspection across multi-angle cuts.
 */
export async function extractCutBoundaryFrames(
  path: string,
  cutTimeMs: number,
): Promise<{ beforePng: Buffer; afterPng: Buffer }> {
  const beforeSec = Math.max(0, (cutTimeMs - 42) / 1000).toFixed(3);
  const afterSec = Math.max(0, (cutTimeMs + 42) / 1000).toFixed(3);
  const grab = async (sec: string) => {
    const { stdout } = await execFile(
      "ffmpeg",
      [
        "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-ss", sec, "-i", path, "-frames:v", "1", "-vf", "scale=640:-2", "-f", "image2pipe", "-vcodec", "png", "pipe:1",
      ],
      { encoding: "buffer", timeout: 15_000, maxBuffer: 2_000_000 },
    );
    return stdout;
  };
  const [beforePng, afterPng] = await Promise.all([grab(beforeSec), grab(afterSec)]);
  return { beforePng, afterPng };
}

/**
 * Comprehensive 0-credit Deep FFmpeg Video & Audio QC:
 * Combines 4fps frame sampling, `freezedetect`, `scdet` scene cut detection,
 * V6 catch-up spike detection, temporal background flicker scoring, and `ebur128` audio scan.
 */
export async function analyzeVideoQualityDeep(
  path: string,
  durationMs: number,
  preSampled?: Awaited<ReturnType<typeof sampleVideoQuality>>,
): Promise<DeepVideoQualityReport> {
  const durationSec = Math.min(60, Math.max(0.5, durationMs / 1000));
  const [sampled, freezeStderr, scdetStderr, audioScan] = await Promise.all([
    preSampled ? Promise.resolve(preSampled) : sampleVideoQuality(path, durationMs),
    execFile(
      "ffmpeg",
      [
        "-nostdin", "-protocol_whitelist", "file,pipe", "-threads", "2",
        "-i", path, "-t", String(durationSec), "-an",
        "-vf", "freezedetect=n=-50dB:d=0.5",
        "-f", "null", "-",
      ],
      { timeout: 25_000, maxBuffer: 512_000 },
    ).then((r) => r.stderr).catch(() => ""),
    execFile(
      "ffmpeg",
      [
        "-nostdin", "-protocol_whitelist", "file,pipe", "-threads", "2",
        "-i", path, "-t", String(durationSec), "-an",
        "-vf", "scdet=threshold=10",
        "-f", "null", "-",
      ],
      { timeout: 25_000, maxBuffer: 512_000 },
    ).then((r) => r.stderr).catch(() => ""),
    scanAudioTechnical(path),
  ]);

  const frames = sampled.frames;
  const diffs = frames.slice(1).map((frame, i) => distance(frame, frames[i]!));
  const freezeIntervals = parseFreezedetectStderr(freezeStderr, durationSec);
  const detectedCutsMs = parseScdetStderr(scdetStderr);
  const catchUpSpikes = detectCatchUpSpikes(diffs, 4);
  const { flickerScore, backgroundFlicker } = computeTemporalFlicker(frames);
  const exposurePumpingDetected = detectExposurePumping(frames);
  const burnedSubtitleRisk = detectBottomBandTextArtifact(frames);

  const tailFreeze = freezeIntervals.findLast((iv) => iv.position === "tail" && iv.durationSec >= 0.8);
  const tailFreezeTrimMs = tailFreeze
    ? Math.max(500, Math.round(tailFreeze.startSec * 1000) + 250)
    : null;

  const issues = [...sampled.issues];
  if (tailFreeze && !issues.includes("frozenEnding")) issues.push("frozenEnding");
  if (catchUpSpikes.length > 0 && !issues.includes("endFrameSnap")) issues.push("endFrameSnap");

  const recommendations: string[] = [];
  if (tailFreezeTrimMs !== null) {
    recommendations.push(`Trailing freeze detected (${tailFreeze!.durationSec}s) — run Auto Rough-Cut Tail-Freeze Trim to cut cleanly at ${(tailFreezeTrimMs / 1000).toFixed(2)}s.`);
  }
  if (freezeIntervals.some((iv) => iv.position === "mid")) {
    recommendations.push("Mid-clip freeze detected — shorten action hold or split into two focused beats.");
  }
  if (catchUpSpikes.length > 0) {
    recommendations.push(`Sudden catch-up motion spike at ${catchUpSpikes[0]!.spikeAtSec}s (${catchUpSpikes[0]!.ratio}x jump) — avoid static holds with locked end frames.`);
  }
  if (backgroundFlicker) {
    recommendations.push(`Temporal background flicker detected (score ${flickerScore}/100) — enable Deflicker effect in Sequencer or render at native 720p.`);
  }
  if (audioScan.clippingDetected) {
    recommendations.push(`Audio clipping detected (True Peak ${audioScan.truePeakDbfs?.toFixed(1)} dBFS) — enable audio normalization in Sequencer.`);
  }
  if (exposurePumpingDetected) {
    recommendations.push("Auto-exposure pumping detected across frames (common in night/firelight clips) — apply Temporal Deflicker in Sequencer.");
  }
  if (burnedSubtitleRisk) {
    recommendations.push("High-contrast bottom-band artifact detected (possible AI burned-in gibberish subtitles) — run 106% Clean-Crop in Sequencer.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Deep FFmpeg video & audio technical checks passed cleanly.");
  }

  return {
    durationSec,
    issues,
    freezeIntervals,
    detectedCutsMs,
    catchUpSpikes,
    flickerScore,
    backgroundFlicker,
    exposurePumpingDetected,
    burnedSubtitleRisk,
    audioScan,
    tailFreezeTrimMs,
    recommendations,
  };
}
