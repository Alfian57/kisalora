import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { captionLayout, envelope, FPS, geometry, type Clip, type Track } from "@/modules/timeline/composition";

export const seconds = (ms: number) => (ms / 1000).toFixed(6);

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
  return `[${index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,`
    + `atrim=duration=${seconds(clip.durationMs)},asetpts=PTS-STARTPTS,`
    + `volume='${gain}*${audibleEnvelope(clip)}':eval=frame,adelay=${clip.startMs}:all=1[sound${index}]`;
}

export type Frame = { width: number; height: number };

export async function captionFilters(directory: string, frame: Frame, clip: Clip, index: number) {
  const { lines, fontSize, lineHeight, firstBaseline } = captionLayout(clip.text, frame.width, frame.height);
  const filters: string[] = [];
  for (const [lineIndex, text] of lines.entries()) {
    // Only trusted numeric filenames enter the filter syntax. Caption content is literal data,
    // including percent signs, quotes, newlines, backslashes and text expansion syntax.
    const file = `caption-${index}-${lineIndex}.txt`;
    await writeFile(join(directory, file), text, { mode: 0o600 });
    const baseline = firstBaseline + lineIndex * lineHeight;
    filters.push(`drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:textfile=${file}:expansion=none:`
      + `fontcolor=white:fontsize=${fontSize}:borderw=${Math.max(1, Math.round(fontSize * 0.07))}:bordercolor=black:`
      + `x=(w-text_w)/2:y=${baseline}-ascent:enable='gte(t,${seconds(clip.startMs)})*lt(t,${seconds(clip.startMs + clip.durationMs)})'`);
  }
  return filters;
}

async function opacityFilter(directory: string, clip: Clip, index: number) {
  const alpha = (ms: number) => (clip.opacity * envelope(clip, ms)).toFixed(6);
  const target = `colorchannelmixer@alpha${index}`;
  const filter = `${target}=aa=${alpha(0)}`;
  if (!clip.fadeInMs && !clip.fadeOutMs) return filter;
  // Quantize the same envelope as preview to frame starts. A cropped fade may
  // start at 40% opacity, so FFmpeg's simple fade-from-zero is insufficient.
  const commands: string[] = [];
  let previous = alpha(0);
  for (let frame = 1; frame * 1000 < clip.durationMs * FPS; frame++) {
    const elapsed = frame * 1000 / FPS;
    const value = alpha(elapsed);
    if (previous !== value) {
      commands.push(`${seconds(elapsed - 0.5)} ${target} aa ${value};`);
      previous = value;
    }
  }
  if (!commands.length) return filter;
  const file = `fade-${index}.txt`;
  await writeFile(join(directory, file), commands.join("\n"), { mode: 0o600 });
  return `sendcmd=f=${file},${filter}`;
}

export async function visualFilters(
  directory: string, frame: Frame, source: Frame, clip: Clip, index: number, still: boolean, base: string,
) {
  const g = geometry(clip, source.width, source.height, frame.width, frame.height);
  const rotation = (clip.rotation * Math.PI / 180).toFixed(9);
  const duration = seconds(clip.durationMs);
  const input = [
    "setpts=PTS-STARTPTS",
    `crop=${g.cropWidth}:${g.cropHeight}:${g.cropX}:${g.cropY}:exact=1`,
    `scale=${g.scaledWidth}:${g.scaledHeight}:flags=bicubic`, "setsar=1", "format=rgba",
    ...(clip.rotation ? [`rotate=${rotation}:ow=ceil(rotw(${rotation})):oh=ceil(roth(${rotation})):c=none`] : []),
    ...(still ? ["loop=loop=-1:size=1:start=0", `setpts=N/(${FPS}*TB)`] : [`fps=${FPS}:eof_action=pass`]),
    `trim=duration=${duration}`,
    await opacityFilter(directory, clip, index),
    `settb=AVTB,setpts=PTS-STARTPTS+${seconds(clip.startMs)}/TB`,
  ];
  const out = `layer${index}`;
  const tail = seconds(clip.startMs + clip.durationMs);
  const overlay = `[${base}][source${index}]overlay=x=${g.centerX}-overlay_w/2:y=${g.centerY}-overlay_h/2`
    + `:format=auto:eof_action=repeat:repeatlast=1:enable='gte(t,${seconds(clip.startMs)})*lt(t,${tail})'[${out}]`;
  return { source: `[${index}:v:0]${input.join(",")}[source${index}]`, overlay, out };
}
