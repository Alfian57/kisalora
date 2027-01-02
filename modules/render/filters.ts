import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { resolveColor } from "@/modules/timeline/color";
import {
  envelope, FPS, geometry,
  type Background, type BlendMode, type Clip, type Track,
} from "@/modules/timeline/composition";
import { hasActiveSpeedCurve, speedCurveSamples } from "@/modules/timeline/speed";
import type { VideoEffect } from "@/modules/timeline/effects";
import { hasDynamicMotion, type ClipTransitions } from "@/modules/timeline/motion";
import { renderMaskSvg, renderVectorShapeSvg } from "@/modules/timeline/shapes";
import {
  needsRichTextRaster, renderStyledTextSvg, serverFontPath, textLayout,
} from "@/modules/timeline/text";
import {
  compileClipMotion, compileGainExpr, compileSpeedCurvePtsExpr, frameStepCount, hasCameraShake,
} from "./motion-expr";

export const seconds = (ms: number) => (ms / 1000).toFixed(6);

export function watermarkEmblemPath(): string {
  return resolve(process.cwd(), "public/brand/kisalora-emblem-transparent.png");
}

export async function rasterizeSvgToPng(svg: string, outputPath: string): Promise<void> {
  const png = await sharp(Buffer.from(svg, "utf8")).png().toBuffer();
  await writeFile(outputPath, png, { mode: 0o600 });
}

export async function writeMaskPng(
  directory: string,
  index: number,
  clip: Clip,
  width: number,
  height: number,
): Promise<string> {
  const file = join(directory, `mask-${index}.png`);
  const svg = renderMaskSvg(clip.mask, width, height);
  await rasterizeSvgToPng(svg, file);
  return file;
}

export async function writeShapePng(
  directory: string,
  index: number,
  clip: Clip,
  width: number,
  height: number,
): Promise<string> {
  const file = join(directory, `shape-${index}.png`);
  const svg = renderVectorShapeSvg(clip.shape!, width, height);
  await rasterizeSvgToPng(svg, file);
  return file;
}

export async function writeRichTextPng(
  directory: string,
  tag: string,
  clip: Clip,
  width: number,
  height: number,
  mode: "caption" | "title",
  options?: { activeWordIndex?: number; visibleChars?: number; alpha?: number; bounce?: number },
): Promise<string> {
  const file = join(directory, `rtxt-${tag}.png`);
  const svg = renderStyledTextSvg(clip.text, clip.textStyle, width, height, mode, options);
  await rasterizeSvgToPng(svg, file);
  return file;
}

/**
 * Un-bypassable server-side Kisalora watermark composited in the top-right corner
 * (safe from bottom-center C1 subtitles and bottom-left lower-thirds across all aspect ratios).
 */
export async function watermarkFilters(
  directory: string,
  frame: Frame,
  base: string,
  watermarkInputIndex: number,
): Promise<{ filters: string[]; out: string }> {
  const baseDim = Math.min(frame.width, frame.height);
  const pad = Math.max(12, Math.round(baseDim * 0.03));
  const iconSize = Math.max(20, Math.round((baseDim * 0.05) / 2) * 2);
  const fontSize = Math.max(14, Math.round(baseDim * 0.032));
  const gap = Math.max(6, Math.round(iconSize * 0.22));
  const borderW = Math.max(1, Math.round(fontSize * 0.09));
  const fontfile = serverFontPath("serif", true);
  const file = "watermark.txt";
  await writeFile(join(directory, file), "Kisalora", { mode: 0o600 });

  const out = "watermarked";
  return {
    filters: [
      `[${watermarkInputIndex}:v:0]scale=${iconSize}:${iconSize}:flags=lanczos,format=rgba,colorchannelmixer=aa=0.80[wm_icon]`,
      `[${base}][wm_icon]overlay=x=W-w-${pad}:y=${pad}:format=auto:eof_action=repeat:repeatlast=1[wm_iconed]`,
      `[wm_iconed]drawtext=fontfile=${fontfile}:textfile=${file}:expansion=none:`
        + `fontcolor=0xF1EFE7@0.88:fontsize=${fontSize}:borderw=${borderW}:bordercolor=0x101214@0.82:`
        + `shadowx=1:shadowy=1:shadowcolor=0x101214@0.65:`
        + `x=w-text_w-${pad + iconSize + gap}:y=${pad}+(${iconSize}-text_h)/2[${out}]`,
    ],
    out,
  };
}

export function atempoChain(speed: number): string[] {
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new Error(`Invalid playback speed: ${speed}`);
  }
  if (Math.abs(speed - 1) < 0.0001) return [];
  const factors: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    factors.push("atempo=2.000000");
    remaining /= 2;
  }
  while (remaining < 0.5) {
    factors.push("atempo=0.500000");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.0001) factors.push(`atempo=${remaining.toFixed(6)}`);
  return factors;
}

function pitchChain(semitones: number): string[] {
  if (Math.abs(semitones) < 0.05) return [];
  const ratio = Math.pow(2, semitones / 12);
  const rate = Math.max(8000, Math.min(192000, Math.round(48000 * ratio)));
  return [`asetrate=${rate}`, "aresample=48000", ...atempoChain(1 / ratio)];
}

export function audioFxFilters(clip: Clip): string[] {
  const fx = clip.audioFx;
  if (!fx) return [];
  const filters: string[] = [];

  if (fx.denoise) filters.push("afftdn=nf=-25");
  if (Math.abs(fx.eqLow) >= 0.1) filters.push(`bass=g=${fx.eqLow.toFixed(2)}:f=120`);
  if (Math.abs(fx.eqMid) >= 0.1) filters.push(`equalizer=f=1000:t=q:w=1.2:g=${fx.eqMid.toFixed(2)}`);
  if (Math.abs(fx.eqHigh) >= 0.1) filters.push(`treble=g=${fx.eqHigh.toFixed(2)}:f=4500`);

  let totalSemitones = fx.pitchSemitones;
  switch (fx.voiceEffect) {
    case "deep":
      totalSemitones -= 4;
      break;
    case "chipmunk":
      totalSemitones += 6;
      break;
    case "robot":
      filters.push("flanger=delay=4:depth=5:speed=2", "highpass=f=280", "lowpass=f=3200");
      break;
    case "telephone":
      filters.push("highpass=f=350", "lowpass=f=3100");
      break;
    case "megaphone":
      filters.push("highpass=f=500", "lowpass=f=3400", "acompressor=threshold=-18dB:ratio=6");
      break;
    case "radio":
      filters.push("highpass=f=300", "lowpass=f=3800", "acompressor=threshold=-20dB:ratio=4");
      break;
    case "echo":
      filters.push("aecho=0.8:0.7:260:0.4");
      break;
    case "cave":
      filters.push("aecho=0.8:0.88:180|360:0.5|0.35");
      break;
    default:
      break;
  }

  if (Math.abs(totalSemitones) >= 0.1) {
    filters.push(...pitchChain(Math.max(-12, Math.min(12, totalSemitones))));
  }
  if (fx.normalize) filters.push("dynaudnorm=f=150:g=15");
  if (Math.abs(fx.pan) >= 0.01) {
    const left = Math.min(1, 1 - fx.pan).toFixed(3);
    const right = Math.min(1, 1 + fx.pan).toFixed(3);
    filters.push(`pan=stereo|c0=${left}*c0|c1=${right}*c1`);
  }
  return filters;
}

export function audioFilter(clip: Clip, track: Track, index: number) {
  const activeCurve = hasActiveSpeedCurve(clip.speedCurve);
  let inputLabel = `[${index}:a:0]`;
  const prefix: string[] = [];
  if (activeCurve) {
    const samples = speedCurveSamples(clip.durationMs, clip.speedCurve, clip.speed);
    const count = samples.length - 1;
    const normalized = `[normalized${index}]`;
    prefix.push(`${inputLabel}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${clip.reversed ? ",areverse" : ""}${normalized}`);
    const inputs = samples.slice(1).map((_, i) => `[speed${index}_${i}]`);
    if (count > 1) prefix.push(`${normalized}asplit=${count}${inputs.join("")}`);
    const outputs = samples.slice(1).map((end, i) => {
      const start = samples[i];
      const duration = end.outputMs - start.outputMs;
      const tempo = (end.sourceMs - start.sourceMs) / duration;
      const output = `[tempo${index}_${i}]`;
      const source = count === 1 ? normalized : inputs[i];
      prefix.push([
        `${source}atrim=start=${seconds(start.sourceMs)}:end=${seconds(end.sourceMs)}`,
        "asetpts=PTS-STARTPTS", ...atempoChain(tempo), "apad",
        `atrim=duration=${seconds(duration)}`, `asetpts=PTS-STARTPTS${output}`,
      ].join(","));
      return output;
    });
    inputLabel = count > 1 ? `[retimed${index}]` : outputs[0];
    if (count > 1) prefix.push(`${outputs.join("")}concat=n=${count}:v=0:a=1${inputLabel}`);
  }
  const tempo = activeCurve ? [] : atempoChain(clip.speed);
  const fx = audioFxFilters(clip);
  const hasGainKf = clip.keyframes.some((kf) => kf.gain !== undefined);
  const hasCustomCurve = clip.audioFx?.fadeCurve && clip.audioFx.fadeCurve !== "linear";

  const volumeExpr = hasGainKf || hasCustomCurve
    ? compileGainExpr(clip, track.gain)
    : (() => {
        const gain = clip.gain * track.gain;
        const { durationMs, fadeInMs, fadeOutMs, startLevel, endLevel, peakLevel } = clip;
        let factor = String(peakLevel);
        if (fadeOutMs > 0) {
          factor = `if(gt(t,${seconds(durationMs - fadeOutMs)}),${endLevel}+(${peakLevel}-${endLevel})`
            + `*max(0,${seconds(durationMs)}-t)/${seconds(fadeOutMs)},${factor})`;
        }
        if (fadeInMs > 0) {
          factor = `if(lt(t,${seconds(fadeInMs)}),${startLevel}+(${peakLevel}-${startLevel})*t/${seconds(fadeInMs)},${factor})`;
        }
        return `${gain}*${factor}`;
      })();

  const chain = [
    `${inputLabel}aresample=48000`,
    "aformat=sample_fmts=fltp:channel_layouts=stereo",
    ...(!activeCurve && clip.reversed ? ["areverse"] : []),
    ...tempo,
    `atrim=duration=${seconds(clip.durationMs)}`,
    "asetpts=PTS-STARTPTS",
    ...fx,
    `volume='${volumeExpr}':eval=frame`,
    `adelay=${clip.startMs}:all=1[sound${index}]`,
  ];
  return [...prefix, chain.join(",")].join(";");
}

export type Frame = { width: number; height: number };

async function drawTextFilters(
  directory: string, frame: Frame, clip: Clip, index: number, mode: "caption" | "title", withEnable: boolean,
) {
  const style = clip.textStyle;
  const { lines, fontSize, lineHeight, firstBaseline, padY } = textLayout(clip.text, style, frame.width, frame.height, mode);
  const fontfile = serverFontPath(style.font, style.bold);
  const fontcolor = `0x${style.color.slice(1)}`;
  const borderw = style.strokeWidth > 0 ? Math.max(1, Math.round(fontSize * style.strokeWidth)) : 0;
  const bordercolor = `0x${style.strokeColor.slice(1)}`;
  const xExpr = style.align === "left" ? String(Math.round(frame.width * 0.08))
    : style.align === "right" ? `w-text_w-${Math.round(frame.width * 0.08)}` : "(w-text_w)/2";
  const box = style.bgColor
    ? `:box=1:boxcolor=0x${style.bgColor.slice(1)}@${style.bgOpacity.toFixed(2)}:boxborderw=${Math.max(4, padY)}`
    : "";
  const shadow = style.shadowBlur > 0
    ? `:shadowx=${style.shadowOffsetX}:shadowy=${style.shadowOffsetY}:shadowcolor=0x${style.shadowColor.slice(1)}@0.7`
    : "";
  const enable = withEnable
    ? `:enable='gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})'`
    : "";
  const filters: string[] = [];
  for (const [lineIndex, text] of lines.entries()) {
    const file = `text-${index}-${lineIndex}.txt`;
    await writeFile(join(directory, file), text, { mode: 0o600 });
    const baseline = firstBaseline + lineIndex * lineHeight;
    filters.push(`drawtext=fontfile=${fontfile}:textfile=${file}:expansion=none:`
      + `fontcolor=${fontcolor}:fontsize=${fontSize}:borderw=${borderw}:bordercolor=${bordercolor}${box}${shadow}:`
      + `x=${xExpr}:y=${baseline}-ascent${enable}`);
  }
  return filters;
}

export function captionFilters(directory: string, frame: Frame, clip: Clip, index: number) {
  return drawTextFilters(directory, frame, clip, index, "caption", true);
}

export { needsRichTextRaster };

async function frameOpacityFilter(
  directory: string, tag: string, durationMs: number, sampleAlpha: (localMs: number) => number, dynamic: boolean, fps = FPS,
) {
  const alpha = (ms: number) => sampleAlpha(ms).toFixed(6);
  const target = `colorchannelmixer@alpha${tag}`;
  const filter = `${target}=aa=${alpha(0)}`;
  if (!dynamic) return filter;
  const commands: string[] = [];
  let previous = alpha(0);
  const totalFrames = frameStepCount(durationMs, fps);
  for (let frame = 1; frame < totalFrames; frame++) {
    const elapsed = frame * 1000 / fps;
    const value = alpha(elapsed);
    if (previous !== value) {
      commands.push(`${seconds(elapsed - 0.5)} ${target} aa ${value};`);
      previous = value;
    }
  }
  if (!commands.length) return filter;
  const file = `fade-${tag}.txt`;
  await writeFile(join(directory, file), commands.join("\n"), { mode: 0o600 });
  return `sendcmd=f=${file},${filter}`;
}

export async function graphicOverlayFilters(
  directory: string,
  frame: Frame,
  clip: Clip,
  index: number,
  base: string,
  inputIndex: number,
  fps = FPS,
  animated = false,
) {
  const duration = seconds(clip.durationMs);
  const out = `gfx${index}`;
  const dynamic = hasDynamicMotion(clip) || hasCameraShake(clip);

  if (dynamic) {
    const m = compileClipMotion(clip, frame.width, frame.height);
    const scaleFilter = m.scaleVaries
      ? `scale=w='max(2,trunc(${frame.width}*(${m.scaleExpr})/2)*2)':h='max(2,trunc(${frame.height}*(${m.scaleExpr})/2)*2)':eval=frame:flags=bicubic`
      : Math.abs(clip.scale - 1) > 0.001
        ? `scale=${Math.max(2, Math.round(frame.width * clip.scale / 2) * 2)}:${Math.max(2, Math.round(frame.height * clip.scale / 2) * 2)}:flags=bicubic`
        : null;
    const rotBox = Math.max(2, Math.ceil(Math.hypot(frame.width * m.maxScale, frame.height * m.maxScale) / 2) * 2);
    const chain = [
      `[${inputIndex}:v:0]format=rgba`,
      ...(animated ? [`fps=${fps}`, `tpad=stop_mode=clone:stop_duration=${duration}`] : ["loop=loop=-1:size=1:start=0"]),
      `setpts=N/(${fps}*TB)`,
      `trim=duration=${duration}`,
      ...(scaleFilter ? [scaleFilter] : []),
      ...(m.rotationActive ? [`rotate=a='${m.rotationExpr}':ow=${rotBox}:oh=${rotBox}:c=none`] : []),
      await frameOpacityFilter(directory, `g${index}`, m.visDurationMs, m.alphaAtFrame, true, fps),
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(m.visStartMs)}/TB`,
    ];
    const overlay = `[${base}][gsrc${index}]overlay=x='${m.centerXExpr}-overlay_w/2':y='${m.centerYExpr}-overlay_h/2'`
      + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(m.visStartMs)})*lt(t,${seconds(m.visEndMs)})'[${out}]`;
    return { source: `${chain.join(",")}[gsrc${index}]`, overlay, out };
  }

  const scaledW = Math.max(2, Math.round(frame.width * clip.scale / 2) * 2);
  const scaledH = Math.max(2, Math.round(frame.height * clip.scale / 2) * 2);
  const rotation = (clip.rotation * Math.PI / 180).toFixed(9);
  const centerX = Math.round(frame.width * (0.5 + clip.x));
  const centerY = Math.round(frame.height * (0.5 + clip.y));
  const tail = seconds(clip.startMs + clip.durationMs);
  const chain = [
    `[${inputIndex}:v:0]format=rgba`,
    ...(Math.abs(clip.scale - 1) > 0.001 ? [`scale=${scaledW}:${scaledH}:flags=bicubic`] : []),
    ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
    ...(animated ? [`fps=${fps}`, `tpad=stop_mode=clone:stop_duration=${duration}`] : ["loop=loop=-1:size=1:start=0"]),
    `setpts=N/(${fps}*TB)`,
    `trim=duration=${duration}`,
    await frameOpacityFilter(directory, `g${index}`, clip.durationMs, (ms) => clip.opacity * envelope(clip, ms), !!(clip.fadeInMs || clip.fadeOutMs), fps),
    `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
  ];
  const overlay = `[${base}][gsrc${index}]overlay=x=${centerX}-overlay_w/2:y=${centerY}-overlay_h/2`
    + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(clip.startMs)})*lt(t,${tail})'[${out}]`;
  return { source: `${chain.join(",")}[gsrc${index}]`, overlay, out };
}

export async function titleFilters(directory: string, frame: Frame, clip: Clip, index: number, base: string, fps = FPS) {
  const draws = await drawTextFilters(directory, frame, clip, index, "title", false);
  const duration = seconds(clip.durationMs);
  const out = `title${index}`;

  if (hasDynamicMotion(clip) || hasCameraShake(clip)) {
    const m = compileClipMotion(clip, frame.width, frame.height);
    const scaleFilter = m.scaleVaries
      ? `scale=w='max(2,trunc(${frame.width}*(${m.scaleExpr})/2)*2)':h='max(2,trunc(${frame.height}*(${m.scaleExpr})/2)*2)':eval=frame:flags=bicubic`
      : Math.abs(clip.scale - 1) > 0.001
        ? `scale=${Math.max(2, Math.round(frame.width * clip.scale / 2) * 2)}:${Math.max(2, Math.round(frame.height * clip.scale / 2) * 2)}:flags=bicubic`
        : null;
    const rotBox = Math.max(2, Math.ceil(Math.hypot(frame.width * m.maxScale, frame.height * m.maxScale) / 2) * 2);
    const chain = [
      `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${fps}:d=0.04`,
      "format=rgba",
      ...draws,
      "loop=loop=-1:size=1:start=0",
      `setpts=N/(${fps}*TB)`,
      `trim=duration=${duration}`,
      ...(scaleFilter ? [scaleFilter] : []),
      ...(m.rotationActive ? [`rotate=a='${m.rotationExpr}':ow=${rotBox}:oh=${rotBox}:c=none`] : []),
      await frameOpacityFilter(directory, `t${index}`, m.visDurationMs, m.alphaAtFrame, true, fps),
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(m.visStartMs)}/TB`,
    ];
    const overlay = `[${base}][tsrc${index}]overlay=x='${m.centerXExpr}-overlay_w/2':y='${m.centerYExpr}-overlay_h/2'`
      + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(m.visStartMs)})*lt(t,${seconds(m.visEndMs)})'[${out}]`;
    return { source: `${chain.join(",")}[tsrc${index}]`, overlay, out };
  }

  const scaledW = Math.max(2, Math.round(frame.width * clip.scale / 2) * 2);
  const scaledH = Math.max(2, Math.round(frame.height * clip.scale / 2) * 2);
  const rotation = (clip.rotation * Math.PI / 180).toFixed(9);
  const centerX = Math.round(frame.width * (0.5 + clip.x));
  const centerY = Math.round(frame.height * (0.5 + clip.y));
  const tail = seconds(clip.startMs + clip.durationMs);
  const chain = [
    `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${fps}:d=0.04`,
    "format=rgba",
    ...draws,
    ...(Math.abs(clip.scale - 1) > 0.001 ? [`scale=${scaledW}:${scaledH}:flags=bicubic`] : []),
    ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
    "loop=loop=-1:size=1:start=0",
    `setpts=N/(${fps}*TB)`,
    `trim=duration=${duration}`,
    await frameOpacityFilter(directory, `t${index}`, clip.durationMs, (ms) => clip.opacity * envelope(clip, ms), !!(clip.fadeInMs || clip.fadeOutMs), fps),
    `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
  ];
  const overlay = `[${base}][tsrc${index}]overlay=x=${centerX}-overlay_w/2:y=${centerY}-overlay_h/2`
    + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(clip.startMs)})*lt(t,${tail})'[${out}]`;
  return { source: `${chain.join(",")}[tsrc${index}]`, overlay, out };
}

export function colorGradingFilters(clip: Clip): string[] {
  const chain: string[] = [];
  const resolved = resolveColor(clip.color);
  if (!resolved.neutral) {
    const [rr, rg, rb, gr, gg, gb, br, bg, bb] = resolved.rgb.map((n) => n.toFixed(5));
    chain.push(
      `colorchannelmixer=rr=${rr}:rg=${rg}:rb=${rb}:gr=${gr}:gg=${gg}:gb=${gb}:br=${br}:bg=${bg}:bb=${bb}:aa=1`,
    );
    if (Math.abs(resolved.contrast - 1) > 0.0005 || Math.abs(resolved.offset) > 0.0005) {
      const c = resolved.contrast.toFixed(5);
      const off = (resolved.offset * 255).toFixed(3);
      const expr = `'clip(val*${c}+(${off}),0,255)'`;
      chain.push(`lutrgb=r=${expr}:g=${expr}:b=${expr}:a=val`);
    }
  }
  if ((clip.color.sharpen ?? 0) > 0.02) {
    const amount = (clip.color.sharpen * 1.4).toFixed(2);
    chain.push(`unsharp=5:5:${amount}:5:5:0.0`);
  }
  if ((clip.color.vignette ?? 0) > 0.02) {
    const angle = (0.2 + clip.color.vignette * 1.05).toFixed(3);
    chain.push(`vignette=angle=${angle}`);
  }
  return chain;
}

export function videoEffectFilters(effects: readonly VideoEffect[] | undefined, frame: Frame): string[] {
  if (!effects?.length) return [];
  const chain: string[] = [];
  for (const fx of effects) {
    if (!fx.enabled || fx.intensity <= 0) continue;
    switch (fx.kind) {
      case "gaussianBlur":
        chain.push(`gblur=sigma=${Math.max(0.5, fx.intensity * 18).toFixed(2)}`);
        break;
      case "vignette":
        chain.push(`vignette=angle=${(0.2 + fx.intensity * 1.1).toFixed(3)}`);
        break;
      case "filmGrain": {
        const strength = Math.max(2, Math.round(fx.intensity * 30));
        chain.push(`noise=alls=${strength}:allf=t+u`);
        break;
      }
      case "chromaticGlitch": {
        const shift = Math.max(2, Math.round(fx.intensity * Math.min(frame.width, frame.height) * 0.018));
        chain.push(`rgbashift=rh=${shift}:bh=${-shift}:edge=smear`);
        break;
      }
      case "pixelate": {
        const factor = Math.max(2, Math.round(2 + fx.intensity * 26));
        chain.push(`scale=max(2\\,trunc(iw/${factor})):max(2\\,trunc(ih/${factor})):flags=neighbor,scale=iw*${factor}:ih*${factor}:flags=neighbor`);
        break;
      }
      case "letterbox": {
        const bar = (0.04 + fx.intensity * 0.14).toFixed(3);
        chain.push(
          `drawbox=x=0:y=0:w=iw:h=ih*${bar}:color=black:t=fill`,
          `drawbox=x=0:y=ih*(1-${bar}):w=iw:h=ih*${bar}:color=black:t=fill`,
        );
        break;
      }
      case "posterize": {
        const levels = Math.max(2, Math.round(12 - fx.intensity * 9));
        const step = Math.max(16, Math.round(256 / levels));
        const expr = `'trunc(val/${step})*${step}'`;
        chain.push(`lutrgb=r=${expr}:g=${expr}:b=${expr}:a=val`);
        break;
      }
      case "tint": {
        const hex = fx.color ?? "#d6b56e";
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const k = (fx.intensity * 0.55).toFixed(3);
        const inv = (1 - fx.intensity * 0.55).toFixed(3);
        chain.push(
          `lutrgb=r='clip(val*${inv}+${(r * Number(k)).toFixed(1)},0,255)':g='clip(val*${inv}+${(g * Number(k)).toFixed(1)},0,255)':b='clip(val*${inv}+${(b * Number(k)).toFixed(1)},0,255)':a=val`,
        );
        break;
      }
      case "cameraShake":
        // Handled cleanly in compileClipMotion()
        break;
      case "deflicker": {
        const size = Math.max(3, Math.min(15, Math.round(3 + fx.intensity * 8)));
        chain.push(`deflicker=size=${size}:mode=am`);
        break;
      }
      case "slowPanSmooth": {
        const mode = fx.intensity >= 0.5 ? "mci:mc_mode=aobmc:vsbmc=1" : "blend";
        chain.push(`minterpolate=fps=24:mi_mode=${mode}`);
        break;
      }
      case "deband": {
        const range = Math.max(8, Math.min(24, Math.round(8 + fx.intensity * 16)));
        const thr = (0.01 + fx.intensity * 0.02).toFixed(3);
        const dither = Math.max(3, Math.round(3 + fx.intensity * 6));
        chain.push(`deband=range=${range}:1thr=${thr}:2thr=${thr}:3thr=${thr}:blur=1`, `noise=alls=${dither}:allf=t+u`);
        break;
      }
    }
  }
  return chain;
}

export function adjustmentLayerFilters(frame: Frame, clip: Clip, index: number, base: string) {
  const grade = [...colorGradingFilters(clip), ...videoEffectFilters(clip.effects, frame)];
  if (!grade.length) return null;
  const out = `adj${index}`;
  const enable = `gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})`;
  return {
    filter: [
      `[${base}]split=2[adjorig${index}][adjfxin${index}]`,
      `[adjfxin${index}]${grade.join(",")}[adjfx${index}]`,
      `[adjorig${index}][adjfx${index}]overlay=0:0:format=auto:enable='${enable}'[${out}]`,
    ].join(";\n"),
    out,
  };
}

function ffmpegBlendMode(mode: BlendMode): string {
  switch (mode) {
    case "add": return "addition";
    case "hardLight": return "hardlight";
    default: return mode;
  }
}

export async function visualFilters(
  directory: string, frame: Frame, source: Frame, clip: Clip, index: number, still: boolean, base: string,
  blurBackground?: Background, transitions?: ClipTransitions, maskInputIndex?: number, fps = FPS,
) {
  const g = geometry(clip, source.width, source.height, frame.width, frame.height);
  const duration = seconds(clip.durationMs);
  const speedCurveExpr = !still ? compileSpeedCurvePtsExpr(clip) : null;
  const speedPts = still
    ? "setpts=PTS-STARTPTS"
    : speedCurveExpr
      ? `setpts='${speedCurveExpr}'`
      : Math.abs(clip.speed - 1) > 0.0001
        ? `setpts=(PTS-STARTPTS)/${clip.speed.toFixed(6)}`
        : "setpts=PTS-STARTPTS";

  const out = `layer${index}`;
  const dynamic = hasDynamicMotion(clip, transitions) || hasCameraShake(clip);

  const preEffects: string[] = [];
  if (!still && clip.reversed) preEffects.push("reverse");
  if (clip.flipH) preEffects.push("hflip");
  if (clip.flipV) preEffects.push("vflip");
  if (clip.chromaKey?.enabled) {
    preEffects.push(
      `colorkey=0x${clip.chromaKey.color.slice(1)}:${clip.chromaKey.similarity.toFixed(3)}:${clip.chromaKey.blend.toFixed(3)}`,
    );
  }
  const colorAndFx = [...colorGradingFilters(clip), ...videoEffectFilters(clip.effects, frame)];

  let fgChain: string[];
  let visStartSec: string;
  let visEndSec: string;
  let overlayX: string;
  let overlayY: string;

  if (dynamic) {
    const m = compileClipMotion(clip, frame.width, frame.height, transitions);
    const fitBase = Math.min(frame.width / g.cropWidth, frame.height / g.cropHeight);
    const baseW = g.cropWidth * fitBase;
    const baseH = g.cropHeight * fitBase;
    const tpadParts: string[] = [];
    if (m.padBeforeMs > 0) tpadParts.push(`start_mode=clone:start_duration=${seconds(m.padBeforeMs)}`);
    if (m.padAfterMs > 0) tpadParts.push(`stop_mode=clone:stop_duration=${seconds(m.padAfterMs)}`);
    const scaleFilter = m.scaleVaries
      ? `scale=w='max(2,trunc(${baseW.toFixed(3)}*(${m.scaleExpr})/2)*2)':h='max(2,trunc(${baseH.toFixed(3)}*(${m.scaleExpr})/2)*2)':eval=frame:flags=bicubic`
      : `scale=${Math.max(2, Math.round(baseW * m.maxScale / 2) * 2)}:${Math.max(2, Math.round(baseH * m.maxScale / 2) * 2)}:flags=bicubic`;
    const rotBox = Math.max(2, Math.ceil(Math.hypot(baseW * m.maxScale, baseH * m.maxScale) / 2) * 2);

    fgChain = [
      `crop=${g.cropWidth}:${g.cropHeight}:${g.cropX}:${g.cropY}:exact=1`,
      "setsar=1", "format=rgba",
      ...preEffects,
      ...colorAndFx,
      ...(!still && clip.fpsEffect === "on_twos" ? ["fps=12"] : []),
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${fps}*TB)`] : [`fps=${fps}:eof_action=pass`]),
      `trim=duration=${duration}`,
      ...(tpadParts.length ? [`tpad=${tpadParts.join(":")}`, "setpts=PTS-STARTPTS", `trim=duration=${seconds(m.visDurationMs)}`] : []),
      scaleFilter,
      ...(m.rotationActive ? [`rotate=a='${m.rotationExpr}':ow=${rotBox}:oh=${rotBox}:c=none`] : []),
      await frameOpacityFilter(directory, String(index), m.visDurationMs, m.alphaAtFrame, true, fps),
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(m.visStartMs)}/TB`,
    ];
    visStartSec = seconds(m.visStartMs);
    visEndSec = seconds(m.visEndMs);
    overlayX = `'${m.centerXExpr}-overlay_w/2'`;
    overlayY = `'${m.centerYExpr}-overlay_h/2'`;
  } else {
    const rotation = (clip.rotation * Math.PI / 180).toFixed(9);
    fgChain = [
      `crop=${g.cropWidth}:${g.cropHeight}:${g.cropX}:${g.cropY}:exact=1`,
      `scale=${g.scaledWidth}:${g.scaledHeight}:flags=bicubic`, "setsar=1", "format=rgba",
      ...preEffects,
      ...colorAndFx,
      ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
      ...(!still && clip.fpsEffect === "on_twos" ? ["fps=12"] : []),
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${fps}*TB)`] : [`fps=${fps}:eof_action=pass`]),
      `trim=duration=${duration}`,
      await frameOpacityFilter(directory, String(index), clip.durationMs, (ms) => clip.opacity * envelope(clip, ms), !!(clip.fadeInMs || clip.fadeOutMs), fps),
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
    ];
    visStartSec = seconds(clip.startMs);
    visEndSec = seconds(clip.startMs + clip.durationMs);
    overlayX = `${g.centerX}-overlay_w/2`;
    overlayY = `${g.centerY}-overlay_h/2`;
  }

  const enable = `gte(t,${visStartSec})*lt(t,${visEndSec})`;
  const bgEnable = `gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})`;

  const applyMaskToFullCanvas = (rawOverlay: string, targetLabel: string): string[] => {
    if (maskInputIndex === undefined) return [];
    return [
      `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${fps}:d=${seconds(clip.startMs + clip.durationMs + 500)},format=rgba[mcanvas${index}]`,
      `[mcanvas${index}][${rawOverlay}]overlay=x=${overlayX}:y=${overlayY}:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[mplaced${index}]`,
      `[${maskInputIndex}:v:0]scale=${frame.width}:${frame.height},format=gray[mgray${index}]`,
      `[mplaced${index}][mgray${index}]alphamerge[${targetLabel}]`,
    ];
  };

  const compositeOntoBase = (baseLabel: string, srcLabel: string, outLabel: string): string => {
    if (clip.blendMode && clip.blendMode !== "normal") {
      const mode = ffmpegBlendMode(clip.blendMode);
      const opacity = Math.max(0.01, Math.min(1, clip.opacity)).toFixed(3);
      if (maskInputIndex !== undefined) {
        return [
          `[${baseLabel}]split=2[bbase${index}][bref${index}]`,
          `[bref${index}][${srcLabel}]blend=all_mode=${mode}:all_opacity=${opacity}:shortest=1[bblended${index}]`,
          `[bbase${index}][bblended${index}]overlay=0:0:format=auto:enable='${enable}'[${outLabel}]`,
        ].join(";\n");
      }
      return [
        `[${baseLabel}]split=2[bbase${index}][bref${index}]`,
        `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${fps}:d=${seconds(clip.startMs + clip.durationMs + 500)},format=rgba[bcanvas${index}]`,
        `[bcanvas${index}][${srcLabel}]overlay=x=${overlayX}:y=${overlayY}:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[bplaced${index}]`,
        `[bref${index}][bplaced${index}]blend=all_mode=${mode}:all_opacity=${opacity}:shortest=1[bblended${index}]`,
        `[bbase${index}][bblended${index}]overlay=0:0:format=auto:enable='${enable}'[${outLabel}]`,
      ].join(";\n");
    }
    if (maskInputIndex !== undefined) {
      return `[${baseLabel}][${srcLabel}]overlay=0:0:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[${outLabel}]`;
    }
    return `[${baseLabel}][${srcLabel}]overlay=x=${overlayX}:y=${overlayY}:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[${outLabel}]`;
  };

  if (blurBackground?.mode === "blur") {
    const bw = Math.max(16, Math.round(frame.width / 8) * 2);
    const bh = Math.max(16, Math.round(frame.height / 8) * 2);
    const sigma = Math.max(1, blurBackground.blur * (frame.height / 540) / 4).toFixed(2);
    const bgChain = [
      `scale=${bw}:${bh}:force_original_aspect_ratio=increase`, `crop=${bw}:${bh}`, "setsar=1",
      `gblur=sigma=${sigma}`, "eq=brightness=-0.12",
      `scale=${frame.width}:${frame.height}:flags=bilinear`, "format=rgba",
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${fps}*TB)`] : [`fps=${fps}:eof_action=pass`]),
      `trim=duration=${duration}`,
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
    ];
    const withBg = `withbg${index}`;
    const maskLines = applyMaskToFullCanvas(`source${index}`, `masked${index}`);
    const finalSrc = maskLines.length ? `masked${index}` : `source${index}`;
    return {
      source: [
        `[${index}:v:0]${speedPts},split=2[bgraw${index}][fgraw${index}]`,
        `[bgraw${index}]${bgChain.join(",")}[bg${index}]`,
        `[fgraw${index}]${fgChain.join(",")}[source${index}]`,
        ...maskLines,
      ].join(";\n"),
      overlay: [
        `[${base}][bg${index}]overlay=0:0:format=auto:eof_action=repeat:repeatlast=1:enable='${bgEnable}'[${withBg}]`,
        compositeOntoBase(withBg, finalSrc, out),
      ].join(";\n"),
      out,
    };
  }

  const maskLines = applyMaskToFullCanvas(`source${index}`, `masked${index}`);
  const finalSrc = maskLines.length ? `masked${index}` : `source${index}`;
  return {
    source: [
      `[${index}:v:0]${speedPts},${fgChain.join(",")}[source${index}]`,
      ...maskLines,
    ].join(";\n"),
    overlay: compositeOntoBase(base, finalSrc, out),
    out,
  };
}
