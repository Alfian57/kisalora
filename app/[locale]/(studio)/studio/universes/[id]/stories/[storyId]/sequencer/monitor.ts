import { resolveColor } from "@/modules/timeline/color";
import {
  defaultBackground, envelope, geometry, isTitleTrack,
  type Background, type Clip, type Composition, type Track,
} from "@/modules/timeline/composition";
import { clamp, endMs } from "@/modules/timeline/editing";
import {
  computeTransitionMap, evaluateClipMotion,
  type ClipTransitions, type MotionPose,
} from "@/modules/timeline/motion";
import { cssFontFamily, textLayout } from "@/modules/timeline/text";
import type { Media } from "@/modules/timeline/assembly";
import { contentUrl } from "./editor-types";

type AssetNode = {
  element: HTMLImageElement | HTMLMediaElement; gain?: GainNode;
  failed: boolean; starting: boolean; lastTime?: number;
};

type ReadyVisual = {
  clip: Clip;
  item: HTMLImageElement | HTMLVideoElement;
  pose: MotionPose;
  width: number;
  height: number;
};

type ReadyText = { clip: Clip; elapsed: number; mode: "caption" | "title" };

export class Monitor {
  private nodes = new Map<string, AssetNode>();
  private audio?: AudioContext;
  private master?: GainNode;
  private meter?: AnalyserNode;
  private samples = new Float32Array(512);
  private blurCanvas?: HTMLCanvasElement;
  private filterSvg?: SVGSVGElement;
  private filterMatrices = new Map<number, SVGFEColorMatrixElement>();
  private filterId = `kisalora-cm-${Math.random().toString(36).slice(2, 10)}`;
  private request = 0;
  private volume = 1;
  private media = new Map<string, Media>();
  private background: Background = defaultBackground();
  private transitions = new Map<string, ClipTransitions>();
  private byTrack: { track: Track; clips: Clip[] }[] = [];

  constructor(private canvas: HTMLCanvasElement, private update: () => void) {}

  configure(data: Composition, media: Map<string, Media>) {
    this.media = media;
    this.background = data.background;
    this.transitions = computeTransitionMap(data.clips);
    this.byTrack = [...data.tracks].sort((a, b) => {
      const rank = (track: Track) => track.id === "C1" ? 10 : track.id.startsWith("T") ? 10 + Number(track.id[1]) : Number(track.id[1]);
      return rank(a) - rank(b);
    }).map((track) => ({
      track, clips: data.clips.filter((clip) => clip.trackId === track.id).sort((a, b) => a.startMs - b.startMs),
    }));
  }

  enableAudio() {
    if (!this.audio) {
      this.audio = new AudioContext();
      this.master = this.audio.createGain();
      this.master.gain.value = this.volume;
      this.meter = this.audio.createAnalyser();
      this.meter.fftSize = this.samples.length;
      this.master.connect(this.meter).connect(this.audio.destination);
    }
    void this.audio.resume();
  }

  setVolume(value: number) {
    this.volume = value;
    if (this.master) this.master.gain.value = value;
  }

  peak() {
    if (!this.meter) return 0;
    this.meter.getFloatTimeDomainData(this.samples);
    return this.samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
  }

  private invalidate = () => {
    cancelAnimationFrame(this.request);
    this.request = requestAnimationFrame(this.update);
  };

  private load(clip: Clip, media: Media) {
    let node = this.nodes.get(clip.id);
    if (node) return node;
    const element = media.type === "image" ? new Image() : document.createElement(media.type);
    const entry: AssetNode = { element, failed: false, starting: false };
    node = entry;
    if (element instanceof HTMLMediaElement) {
      element.preload = "auto";
      element.onloadeddata = element.onseeked = element.oncanplay = this.invalidate;
      if (element instanceof HTMLVideoElement) element.playsInline = true;
    } else element.onload = this.invalidate;
    element.onerror = () => { entry.failed = true; this.invalidate(); };
    this.nodes.set(clip.id, node);
    element.src = contentUrl(media.id);
    return node;
  }

  private sync(node: AssetNode, seconds: number, volume: number, playing: boolean, speed: number) {
    const element = node.element;
    if (element instanceof HTMLImageElement) return element.complete && !!element.naturalWidth;
    if (this.audio && this.master && !node.gain) {
      node.gain = this.audio.createGain();
      this.audio.createMediaElementSource(element).connect(node.gain).connect(this.master);
    }
    if (node.gain) node.gain.gain.value = volume;
    if ("preservesPitch" in element) element.preservesPitch = true;
    if (Math.abs(element.playbackRate - speed) > 0.001) element.playbackRate = speed;
    if (!playing && !element.paused) element.pause();
    if (element.readyState < 1) return false;
    const target = Math.min(seconds, Math.max(0, element.duration - 0.001));
    const drift = playing ? 0.09 * Math.max(1, speed) : 0.002;
    if (!element.seeking && Math.abs(element.currentTime - target) > drift && node.lastTime !== target) {
      node.lastTime = target;
      element.currentTime = target;
    }
    if (element.seeking || element.readyState < 2) return false;
    if (playing && element.paused && !node.starting && !element.ended) {
      node.starting = true;
      node.lastTime = undefined;
      void element.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) node.failed = true;
      }).finally(() => { node.starting = false; });
    }
    return true;
  }

  private ensureColorFilter(slot: number, matrixValues: string): string {
    const ns = "http://www.w3.org/2000/svg";
    if (!this.filterSvg) {
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.style.cssText = "position:fixed;width:0;height:0;pointer-events:none;opacity:0";
      document.body.appendChild(svg);
      this.filterSvg = svg;
    }
    const id = `${this.filterId}-${slot}`;
    let fe = this.filterMatrices.get(slot);
    if (!fe) {
      const filter = document.createElementNS(ns, "filter");
      filter.setAttribute("id", id);
      filter.setAttribute("color-interpolation-filters", "sRGB");
      fe = document.createElementNS(ns, "feColorMatrix");
      fe.setAttribute("type", "matrix");
      filter.appendChild(fe);
      this.filterSvg.appendChild(filter);
      this.filterMatrices.set(slot, fe);
    }
    fe.setAttribute("values", matrixValues);
    return `url(#${id})`;
  }

  private paintBlurBackdrop(context: CanvasRenderingContext2D, backdrop: ReadyVisual, width: number, height: number) {
    const bw = Math.max(32, Math.round(width / 4));
    const bh = Math.max(32, Math.round(height / 4));
    if (!this.blurCanvas) this.blurCanvas = document.createElement("canvas");
    if (this.blurCanvas.width !== bw || this.blurCanvas.height !== bh) {
      this.blurCanvas.width = bw;
      this.blurCanvas.height = bh;
    }
    const bctx = this.blurCanvas.getContext("2d");
    if (!bctx) return;
    const scale = Math.max(bw / Math.max(1, backdrop.width), bh / Math.max(1, backdrop.height));
    const dw = backdrop.width * scale;
    const dh = backdrop.height * scale;
    const radius = Math.max(1, this.background.blur * (height / 540) / 4);
    bctx.save();
    bctx.clearRect(0, 0, bw, bh);
    bctx.filter = `blur(${radius.toFixed(2)}px) brightness(0.75)`;
    bctx.drawImage(backdrop.item, (bw - dw) / 2, (bh - dh) / 2, dw, dh);
    bctx.restore();
    context.save();
    context.globalAlpha = backdrop.pose.opacity;
    context.drawImage(this.blurCanvas, 0, 0, width, height);
    context.restore();
  }

  draw(time: number, playing: boolean) {
    const context = this.canvas.getContext("2d");
    if (!context) return { failed: true, loading: false };
    const { width, height } = this.canvas;
    context.fillStyle = this.background.mode === "color" ? this.background.color : "#000";
    context.fillRect(0, 0, width, height);
    const keep = new Set<string>();
    const visuals: ReadyVisual[] = [];
    const texts: ReadyText[] = [];
    let failed = false;
    let loading = false;

    for (const { track, clips } of this.byTrack) {
      for (const clip of clips) {
        const trans = track.id.startsWith("V") ? this.transitions.get(clip.id) : undefined;
        const padBefore = trans?.in ? trans.in.halfMs : 0;
        const padAfter = trans?.out ? trans.out.halfMs : 0;
        const visStart = clip.startMs - padBefore;
        const visEnd = endMs(clip) + padAfter;

        if (visStart > time) {
          if (clip.assetId && visStart - time < 1800) {
            const source = this.media.get(clip.assetId);
            if (source) {
              const cached = this.load(clip, source);
              keep.add(clip.id);
              this.sync(cached, clip.sourceMs / 1000, 0, false, clip.speed);
            }
          }
          break;
        }
        if (visEnd <= time) continue;

        if (track.id === "C1" || isTitleTrack(track.id)) {
          if (!track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0)) {
            texts.push({ clip, elapsed: time - clip.startMs, mode: track.id === "C1" ? "caption" : "title" });
          }
          continue;
        }

        const source = this.media.get(clip.assetId ?? "");
        if (!source) { failed = true; continue; }
        const node = this.load(clip, source);
        keep.add(clip.id);
        if (node.failed) { failed = true; continue; }

        const elapsed = time - clip.startMs;
        const inCore = elapsed >= 0 && elapsed < clip.durationMs;
        const clampedElapsed = clamp(elapsed, 0, Math.max(0, clip.durationMs - 1));
        const level = inCore ? envelope(clip, clampedElapsed) : 0;
        const volume = !inCore || track.muted || clip.muted ? 0 : track.gain * clip.gain * level;
        if (!this.sync(node, (clip.sourceMs + clampedElapsed * clip.speed) / 1000, volume, playing && inCore, clip.speed)) {
          loading = true;
          continue;
        }
        const item = node.element;
        if (track.hidden || !track.id.startsWith("V") || !(item instanceof HTMLImageElement || item instanceof HTMLVideoElement)) continue;
        const w = item instanceof HTMLImageElement ? item.naturalWidth : item.videoWidth;
        const h = item instanceof HTMLImageElement ? item.naturalHeight : item.videoHeight;
        const pose = evaluateClipMotion(clip, elapsed, trans);
        if (pose.opacity <= 0.001) continue;
        visuals.push({ clip, item, pose, width: w, height: h });
      }
    }

    if (this.background.mode === "blur" && visuals.length) {
      this.paintBlurBackdrop(context, visuals[0], width, height);
    }
    for (const [slot, { clip, item, pose, width: w, height: h }] of visuals.entries()) {
      const box = geometry({ ...clip, ...pose }, w, h, width, height);
      const graded = resolveColor(clip.color);
      context.save();
      context.globalAlpha = pose.opacity;
      if (!graded.neutral) context.filter = this.ensureColorFilter(slot, graded.svgMatrix);
      context.translate(box.centerX, box.centerY);
      context.rotate(pose.rotation * Math.PI / 180);
      context.drawImage(item, box.cropX, box.cropY, box.cropWidth, box.cropHeight,
        -box.scaledWidth / 2, -box.scaledHeight / 2, box.scaledWidth, box.scaledHeight);
      context.restore();
    }
    for (const entry of texts) paintStyledText(context, entry.clip, entry.elapsed, entry.mode, width, height);
    for (const [id, node] of this.nodes) {
      if (!keep.has(id)) this.release(id, node);
    }
    return { failed, loading };
  }

  private release(id: string, node: AssetNode) {
    node.gain?.disconnect();
    const element = node.element;
    element.onerror = element.onload = null;
    if (element instanceof HTMLMediaElement) {
      element.onloadeddata = element.onseeked = element.oncanplay = null;
      element.pause();
      element.removeAttribute("src");
      element.load();
    }
    this.nodes.delete(id);
  }

  pause() {
    for (const { element } of this.nodes.values()) {
      if (element instanceof HTMLMediaElement) element.pause();
    }
  }

  dispose() {
    for (const [id, node] of this.nodes) this.release(id, node);
    cancelAnimationFrame(this.request);
    this.filterSvg?.remove();
    this.filterSvg = undefined;
    this.filterMatrices.clear();
    void this.audio?.close();
  }
}

function paintStyledText(
  context: CanvasRenderingContext2D, clip: Clip, elapsed: number,
  mode: "caption" | "title", width: number, height: number,
) {
  const style = clip.textStyle;
  const { lines, fontSize, lineHeight, firstBaseline, padX, padY } = textLayout(clip.text, style, width, height, mode);
  if (!lines.length) return;
  const pose = mode === "title" ? evaluateClipMotion(clip, elapsed) : null;
  const alpha = pose ? pose.opacity : 1;
  if (alpha <= 0.001) return;
  context.save();
  context.globalAlpha = alpha;
  if (pose) {
    context.translate(Math.round(width * (0.5 + pose.x)), Math.round(height * (0.5 + pose.y)));
    context.rotate(pose.rotation * Math.PI / 180);
    context.scale(pose.scale, pose.scale);
    context.translate(-width / 2, -height / 2);
  }
  context.font = `${style.bold ? "700" : "400"} ${fontSize}px ${cssFontFamily(style.font)}`;
  context.textAlign = style.align;
  const x = style.align === "left" ? Math.round(width * 0.08)
    : style.align === "right" ? Math.round(width * 0.92) : width / 2;

  if (style.bgColor) {
    const metrics = lines.map((line) => context.measureText(line).width);
    const maxW = Math.max(...metrics, fontSize);
    const boxW = maxW + padX * 2;
    const boxH = lines.length * lineHeight + padY * 2;
    const boxX = style.align === "left" ? x - padX
      : style.align === "right" ? x - maxW - padX : x - boxW / 2;
    const boxY = firstBaseline - fontSize * 0.85 - padY;
    context.save();
    context.globalAlpha = alpha * style.bgOpacity;
    context.fillStyle = style.bgColor;
    context.beginPath();
    context.roundRect(boxX, boxY, boxW, boxH, Math.max(4, Math.round(fontSize * 0.16)));
    context.fill();
    context.restore();
  }

  context.fillStyle = style.color;
  const strokePx = style.strokeWidth > 0 ? Math.max(1, Math.round(fontSize * style.strokeWidth * 2)) : 0;
  if (strokePx > 0) {
    context.strokeStyle = style.strokeColor;
    context.lineJoin = "round";
    context.lineWidth = strokePx;
  }
  lines.forEach((line, index) => {
    const y = firstBaseline + index * lineHeight;
    if (strokePx > 0) context.strokeText(line, x, y);
    context.fillText(line, x, y);
  });
  context.restore();
}
