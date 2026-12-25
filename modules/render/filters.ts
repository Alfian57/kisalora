import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveColor } from "@/modules/timeline/color";
import { envelope, FPS, geometry, type Background, type Clip, type Track } from "@/modules/timeline/composition";
import { hasDynamicMotion, type ClipTransitions } from "@/modules/timeline/motion";
import { serverFontPath, textLayout } from "@/modules/timeline/text";
import { compileClipMotion, frameStepCount } from "./motion-expr";

export const seconds = (ms: number) => (ms / 1000).toFixed(6);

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

function audibleEnvelope(clip: Clip) {
  const { durationMs, fadeInMs, fadeOutMs, startLevel, endLevel, peakLevel } = clip;
  let factor = String(peakLevel);
  if (fadeOutMs > 0) {
    factor = `if(gt(t,${seconds(durationMs - fadeOutMs)}),${endLevel}+(${peakLevel}-${endLevel})`
      + `*max(0,${seconds(durationMs)}-t)/${seconds(fadeOutMs)},${factor})`;
  }
  if (fadeInMs > 0) {
    factor = `if(lt(t,${seconds(fadeInMs)}),${startLevel}+(${peakLevel}-${startLevel})*t/${seconds(fadeInMs)},${factor})`;
  }
  return factor;
}

export function audioFilter(clip: Clip, track: Track, index: number) {
  const gain = clip.gain * track.gain;
  const tempo = atempoChain(clip.speed);
  return `[${index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,`
    + (tempo.length ? `${tempo.join(",")},` : "")
    + `atrim=duration=${seconds(clip.durationMs)},asetpts=PTS-STARTPTS,`
    + `volume='${gain}*${audibleEnvelope(clip)}':eval=frame,adelay=${clip.startMs}:all=1[sound${index}]`;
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
  const enable = withEnable
    ? `:enable='gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})'`
    : "";
  const filters: string[] = [];
  for (const [lineIndex, text] of lines.entries()) {
    const file = `text-${index}-${lineIndex}.txt`;
    await writeFile(join(directory, file), text, { mode: 0o600 });
    const baseline = firstBaseline + lineIndex * lineHeight;
    filters.push(`drawtext=fontfile=${fontfile}:textfile=${file}:expansion=none:`
      + `fontcolor=${fontcolor}:fontsize=${fontSize}:borderw=${borderw}:bordercolor=${bordercolor}${box}:`
      + `x=${xExpr}:y=${baseline}-ascent${enable}`);
  }
  return filters;
}

export function captionFilters(directory: string, frame: Frame, clip: Clip, index: number) {
  return drawTextFilters(directory, frame, clip, index, "caption", true);
}

async function frameOpacityFilter(
  directory: string, tag: string, durationMs: number, sampleAlpha: (localMs: number) => number, dynamic: boolean,
) {
  const alpha = (ms: number) => sampleAlpha(ms).toFixed(6);
  const target = `colorchannelmixer@alpha${tag}`;
  const filter = `${target}=aa=${alpha(0)}`;
  if (!dynamic) return filter;
  const commands: string[] = [];
  let previous = alpha(0);
  const totalFrames = frameStepCount(durationMs);
  for (let frame = 1; frame < totalFrames; frame++) {
    const elapsed = frame * 1000 / FPS;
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

export async function titleFilters(directory: string, frame: Frame, clip: Clip, index: number, base: string) {
  const draws = await drawTextFilters(directory, frame, clip, index, "title", false);
  const duration = seconds(clip.durationMs);
  const out = `title${index}`;

  if (hasDynamicMotion(clip)) {
    const m = compileClipMotion(clip, frame.width, frame.height);
    const scaleFilter = m.scaleVaries
      ? `scale=w='max(2,trunc(${frame.width}*(${m.scaleExpr})/2)*2)':h='max(2,trunc(${frame.height}*(${m.scaleExpr})/2)*2)':eval=frame:flags=bicubic`
      : Math.abs(clip.scale - 1) > 0.001
        ? `scale=${Math.max(2, Math.round(frame.width * clip.scale / 2) * 2)}:${Math.max(2, Math.round(frame.height * clip.scale / 2) * 2)}:flags=bicubic`
        : null;
    const rotBox = Math.max(2, Math.ceil(Math.hypot(frame.width * m.maxScale, frame.height * m.maxScale) / 2) * 2);
    const chain = [
      `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${FPS}:d=0.04`,
      "format=rgba",
      ...draws,
      "loop=loop=-1:size=1:start=0",
      `setpts=N/(${FPS}*TB)`,
      `trim=duration=${duration}`,
      ...(scaleFilter ? [scaleFilter] : []),
      ...(m.rotationActive ? [`rotate=a='${m.rotationExpr}':ow=${rotBox}:oh=${rotBox}:c=none`] : []),
      await frameOpacityFilter(directory, `t${index}`, m.visDurationMs, m.alphaAtFrame, true),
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
    `color=c=black@0.0:s=${frame.width}x${frame.height}:r=${FPS}:d=0.04`,
    "format=rgba",
    ...draws,
    ...(Math.abs(clip.scale - 1) > 0.001 ? [`scale=${scaledW}:${scaledH}:flags=bicubic`] : []),
    ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
    "loop=loop=-1:size=1:start=0",
    `setpts=N/(${FPS}*TB)`,
    `trim=duration=${duration}`,
    await frameOpacityFilter(directory, `t${index}`, clip.durationMs, (ms) => clip.opacity * envelope(clip, ms), !!(clip.fadeInMs || clip.fadeOutMs)),
    `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
  ];
  const overlay = `[${base}][tsrc${index}]overlay=x=${centerX}-overlay_w/2:y=${centerY}-overlay_h/2`
    + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(clip.startMs)})*lt(t,${tail})'[${out}]`;
  return { source: `${chain.join(",")}[tsrc${index}]`, overlay, out };
}

function colorGradingFilters(clip: Clip): string[] {
  const resolved = resolveColor(clip.color);
  if (resolved.neutral) return [];
  const [rr, rg, rb, gr, gg, gb, br, bg, bb] = resolved.rgb.map((n) => n.toFixed(5));
  const chain = [
    `colorchannelmixer=rr=${rr}:rg=${rg}:rb=${rb}:gr=${gr}:gg=${gg}:gb=${gb}:br=${br}:bg=${bg}:bb=${bb}:aa=1`,
  ];
  if (Math.abs(resolved.contrast - 1) > 0.0005 || Math.abs(resolved.offset) > 0.0005) {
    const c = resolved.contrast.toFixed(5);
    const off = (resolved.offset * 255).toFixed(3);
    const expr = `'clip(val*${c}+(${off}),0,255)'`;
    chain.push(`lutrgb=r=${expr}:g=${expr}:b=${expr}:a=val`);
  }
  return chain;
}

export async function visualFilters(
  directory: string, frame: Frame, source: Frame, clip: Clip, index: number, still: boolean, base: string,
  blurBackground?: Background, transitions?: ClipTransitions,
) {
  const g = geometry(clip, source.width, source.height, frame.width, frame.height);
  const duration = seconds(clip.durationMs);
  const speedPts = !still && Math.abs(clip.speed - 1) > 0.0001
    ? `setpts=(PTS-STARTPTS)/${clip.speed.toFixed(6)}`
    : "setpts=PTS-STARTPTS";
  const out = `layer${index}`;
  const dynamic = hasDynamicMotion(clip, transitions);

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
      ...colorGradingFilters(clip),
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${FPS}*TB)`] : [`fps=${FPS}:eof_action=pass`]),
      `trim=duration=${duration}`,
      ...(tpadParts.length ? [`tpad=${tpadParts.join(":")}`, "setpts=PTS-STARTPTS", `trim=duration=${seconds(m.visDurationMs)}`] : []),
      scaleFilter,
      ...(m.rotationActive ? [`rotate=a='${m.rotationExpr}':ow=${rotBox}:oh=${rotBox}:c=none`] : []),
      await frameOpacityFilter(directory, String(index), m.visDurationMs, m.alphaAtFrame, true),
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
      ...colorGradingFilters(clip),
      ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${FPS}*TB)`] : [`fps=${FPS}:eof_action=pass`]),
      `trim=duration=${duration}`,
      await frameOpacityFilter(directory, String(index), clip.durationMs, (ms) => clip.opacity * envelope(clip, ms), !!(clip.fadeInMs || clip.fadeOutMs)),
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
    ];
    visStartSec = seconds(clip.startMs);
    visEndSec = seconds(clip.startMs + clip.durationMs);
    overlayX = `${g.centerX}-overlay_w/2`;
    overlayY = `${g.centerY}-overlay_h/2`;
  }

  const enable = `gte(t,${visStartSec})*lt(t,${visEndSec})`;
  const bgEnable = `gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})`;

  if (blurBackground?.mode === "blur") {
    const bw = Math.max(16, Math.round(frame.width / 8) * 2);
    const bh = Math.max(16, Math.round(frame.height / 8) * 2);
    const sigma = Math.max(1, blurBackground.blur * (frame.height / 540) / 4).toFixed(2);
    const bgChain = [
      `scale=${bw}:${bh}:force_original_aspect_ratio=increase`, `crop=${bw}:${bh}`, "setsar=1",
      `gblur=sigma=${sigma}`, "eq=brightness=-0.12",
      `scale=${frame.width}:${frame.height}:flags=bilinear`, "format=rgba",
      ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${FPS}*TB)`] : [`fps=${FPS}:eof_action=pass`]),
      `trim=duration=${duration}`,
      `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
    ];
    const withBg = `withbg${index}`;
    return {
      source: [
        `[${index}:v:0]${speedPts},split=2[bgraw${index}][fgraw${index}]`,
        `[bgraw${index}]${bgChain.join(",")}[bg${index}]`,
        `[fgraw${index}]${fgChain.join(",")}[source${index}]`,
      ].join(";\n"),
      overlay: [
        `[${base}][bg${index}]overlay=0:0:format=auto:eof_action=repeat:repeatlast=1:enable='${bgEnable}'[${withBg}]`,
        `[${withBg}][source${index}]overlay=x=${overlayX}:y=${overlayY}`
          + `:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[${out}]`,
      ].join(";\n"),
      out,
    };
  }

  const overlay = `[${base}][source${index}]overlay=x=${overlayX}:y=${overlayY}`
    + `:format=auto:eof_action=repeat:repeatlast=1:enable='${enable}'[${out}]`;
  return { source: `[${index}:v:0]${speedPts},${fgChain.join(",")}[source${index}]`, overlay, out };
}
