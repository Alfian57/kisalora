import { resolveColor } from "@/modules/timeline/color";
import {
  defaultBackground, envelope, geometry, isTitleTrack,
  type Background, type BlendMode, type Clip, type Composition, type Track,
} from "@/modules/timeline/composition";
import { clamp, endMs } from "@/modules/timeline/editing";
import { evaluateShakeOffset, hasActiveEffects, type VideoEffect } from "@/modules/timeline/effects";
import {
  computeTransitionMap, evaluateClipGain, evaluateClipMotion,
  type ClipTransitions, type MotionPose,
} from "@/modules/timeline/motion";
import {
  hasActiveMask, renderVectorShapeSvg, type ChromaKey, type ClipMask, type ShapeStyle,
} from "@/modules/timeline/shapes";
import { hasActiveSpeedCurve, sourceOffsetFromSpeedCurve, speedAtNormalized } from "@/modules/timeline/speed";
import { cssFontFamily, textLayout } from "@/modules/timeline/text";
import type { Media } from "@/modules/timeline/assembly";
import { contentUrl } from "./editor-types";

type AudioChain = {
  source: MediaElementAudioSourceNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  voiceFilter: BiquadFilterNode;
  delay: DelayNode;
  delayGain: GainNode;
  panner: StereoPannerNode;
  gain: GainNode;
};

type AssetNode = {
  element: HTMLImageElement | HTMLMediaElement;
  audio?: AudioChain;
  failed: boolean;
  starting: boolean;
  lastTime?: number;
};

type ReadyVisual = {
  clip: Clip;
  item: HTMLImageElement | HTMLVideoElement;
  pose: MotionPose;
  elapsed: number;
  width: number;
  height: number;
};

type ReadyOverlay =
  | { kind: "text"; clip: Clip; elapsed: number; mode: "caption" | "title" }
  | { kind: "shape"; clip: Clip; elapsed: number; shape: ShapeStyle };

const BLEND_OP: Record<BlendMode, GlobalCompositeOperation> = {
  normal: "source-over",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
  add: "lighter",
  difference: "difference",
  hardLight: "hard-light",
};

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export class Monitor {
  private nodes = new Map<string, AssetNode>();
  private shapeCache = new Map<string, HTMLImageElement>();
  private audio?: AudioContext;
  private master?: GainNode;
  private meter?: AnalyserNode;
  private samples = new Float32Array(512);
  private blurCanvas?: HTMLCanvasElement;
  private layerCanvas?: HTMLCanvasElement;
  private maskCanvas?: HTMLCanvasElement;
  private chromaCanvas?: HTMLCanvasElement;
  private pixelCanvas?: HTMLCanvasElement;
  private filterSvg?: SVGSVGElement;
  private filterMatrices = new Map<number, SVGFEColorMatrixElement>();
  private filterId = `kisalora-cm-${Math.random().toString(36).slice(2, 10)}`;
  private request = 0;
  private volume = 1;
  private watermark = false;
  private media = new Map<string, Media>();
  private background: Background = defaultBackground();
  private transitions = new Map<string, ClipTransitions>();
  private byTrack: { track: Track; clips: Clip[] }[] = [];

  constructor(private canvas: HTMLCanvasElement, private update: () => void) {}

  setWatermark(enabled: boolean) {
    this.watermark = enabled;
    this.invalidate();
  }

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

  private ensureAudioChain(node: AssetNode, element: HTMLMediaElement) {
    if (!this.audio || !this.master || node.audio) return;
    const ctx = this.audio;
    const source = ctx.createMediaElementSource(element);
    const low = ctx.createBiquadFilter();
    low.type = "lowshelf";
    low.frequency.value = 180;
    const mid = ctx.createBiquadFilter();
    mid.type = "peaking";
    mid.frequency.value = 1100;
    mid.Q.value = 1;
    const high = ctx.createBiquadFilter();
    high.type = "highshelf";
    high.frequency.value = 4500;
    const voiceFilter = ctx.createBiquadFilter();
    voiceFilter.type = "allpass";
    const delay = ctx.createDelay(0.6);
    delay.delayTime.value = 0.2;
    const delayGain = ctx.createGain();
    delayGain.gain.value = 0;
    const panner = ctx.createStereoPanner();
    const gain = ctx.createGain();

    source.connect(low).connect(mid).connect(high).connect(voiceFilter);
    voiceFilter.connect(panner);
    voiceFilter.connect(delay).connect(delayGain).connect(panner);
    panner.connect(gain).connect(this.master);

    node.audio = { source, low, mid, high, voiceFilter, delay, delayGain, panner, gain };
  }

  private applyAudioFx(chain: AudioChain, clip: Clip, volume: number) {
    const fx = clip.audioFx;
    chain.gain.gain.value = volume;
    chain.low.gain.value = fx.eqLow;
    chain.mid.gain.value = fx.eqMid;
    chain.high.gain.value = fx.eqHigh;
    chain.panner.pan.value = fx.pan;

    if (fx.voiceEffect === "telephone") {
      chain.voiceFilter.type = "bandpass";
      chain.voiceFilter.frequency.value = 1300;
      chain.voiceFilter.Q.value = 1.6;
      chain.delayGain.gain.value = 0;
    } else if (fx.voiceEffect === "megaphone" || fx.voiceEffect === "radio") {
      chain.voiceFilter.type = "bandpass";
      chain.voiceFilter.frequency.value = 1900;
      chain.voiceFilter.Q.value = 1.1;
      chain.delayGain.gain.value = 0;
    } else if (fx.voiceEffect === "echo") {
      chain.voiceFilter.type = "allpass";
      chain.delay.delayTime.value = 0.22;
      chain.delayGain.gain.value = 0.4;
    } else if (fx.voiceEffect === "cave") {
      chain.voiceFilter.type = "lowpass";
      chain.voiceFilter.frequency.value = 2800;
      chain.delay.delayTime.value = 0.32;
      chain.delayGain.gain.value = 0.55;
    } else if (fx.denoise) {
      chain.voiceFilter.type = "highpass";
      chain.voiceFilter.frequency.value = 110;
      chain.delayGain.gain.value = 0;
    } else {
      chain.voiceFilter.type = "allpass";
      chain.delayGain.gain.value = 0;
    }
  }

  private sync(
    node: AssetNode,
    clip: Clip,
    seconds: number,
    volume: number,
    playing: boolean,
    playbackRate: number,
    frozenOrReversed: boolean,
  ) {
    const element = node.element;
    if (element instanceof HTMLImageElement) return element.complete && !!element.naturalWidth;
    this.ensureAudioChain(node, element);
    if (node.audio) this.applyAudioFx(node.audio, clip, frozenOrReversed ? 0 : volume);

    const pitchShift = clip.audioFx.pitchSemitones
      + (clip.audioFx.voiceEffect === "deep" ? -4 : clip.audioFx.voiceEffect === "chipmunk" ? 6 : 0);
    const wantsPitchShift = Math.abs(pitchShift) > 0.1;
    if ("preservesPitch" in element) element.preservesPitch = !wantsPitchShift;
    const rate = clamp(playbackRate * (wantsPitchShift ? Math.pow(2, pitchShift / 12) : 1), 0.2, 6);
    if (Math.abs(element.playbackRate - rate) > 0.01) element.playbackRate = rate;

    const shouldPlay = playing && !frozenOrReversed;
    if (!shouldPlay && !element.paused) element.pause();
    if (element.readyState < 1) return false;
    const target = Math.min(Math.max(0, seconds), Math.max(0, (element.duration || seconds) - 0.001));
    const drift = shouldPlay ? 0.1 * Math.max(1, rate) : 0.015;
    if (!element.seeking && Math.abs(element.currentTime - target) > drift && node.lastTime !== target) {
      node.lastTime = target;
      element.currentTime = target;
    }
    if (element.seeking || element.readyState < 2) return false;
    if (shouldPlay && element.paused && !node.starting && !element.ended) {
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

  private ensureCanvas(prop: "layerCanvas" | "maskCanvas" | "chromaCanvas" | "pixelCanvas", w: number, h: number) {
    let c = this[prop];
    if (!c) {
      c = document.createElement("canvas");
      this[prop] = c;
    }
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c;
  }

  private getShapeImage(shape: ShapeStyle): HTMLImageElement | null {
    const key = JSON.stringify(shape);
    const cached = this.shapeCache.get(key);
    if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
    if (this.shapeCache.size > 48) {
      const oldest = this.shapeCache.keys().next().value;
      if (oldest) this.shapeCache.delete(oldest);
    }
    const img = new Image();
    img.onload = this.invalidate;
    const svg = renderVectorShapeSvg(shape, 420, 420);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    this.shapeCache.set(key, img);
    return null;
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

  private applyChromaKey(
    source: HTMLImageElement | HTMLVideoElement,
    cropX: number, cropY: number, cropW: number, cropH: number,
    outW: number, outH: number, chroma: ChromaKey,
  ): HTMLCanvasElement {
    const w = Math.max(16, Math.min(640, Math.round(outW)));
    const h = Math.max(16, Math.min(640, Math.round(outH)));
    const canvas = this.ensureCanvas("chromaCanvas", w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return canvas;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    const [kr, kg, kb] = parseHexRgb(chroma.color);
    const sim = chroma.similarity * 442;
    const blend = Math.max(1, chroma.blend * 442);
    for (let i = 0; i < data.length; i += 4) {
      const dr = data[i] - kr;
      const dg = data[i + 1] - kg;
      const db = data[i + 2] - kb;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist < sim) {
        data[i + 3] = 0;
      } else if (dist < sim + blend) {
        data[i + 3] = Math.round(data[i + 3] * ((dist - sim) / blend));
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  private applyMaskToLayer(layerCtx: CanvasRenderingContext2D, mask: ClipMask, width: number, height: number) {
    const maskCanvas = this.ensureCanvas("maskCanvas", width, height);
    const mctx = maskCanvas.getContext("2d");
    if (!mctx) return;
    mctx.clearRect(0, 0, width, height);
    mctx.save();
    const cx = width * (0.5 + mask.x * 0.5);
    const cy = height * (0.5 + mask.y * 0.5);
    const mw = Math.max(8, width * mask.width);
    const mh = Math.max(8, height * mask.height);
    if (mask.feather > 0) {
      mctx.filter = `blur(${(mask.feather * Math.min(width, height) * 0.08).toFixed(1)}px)`;
    }
    mctx.translate(cx, cy);
    mctx.rotate((mask.rotation * Math.PI) / 180);
    mctx.fillStyle = "#ffffff";
    mctx.beginPath();
    switch (mask.shape) {
      case "rect":
        mctx.roundRect(-mw / 2, -mh / 2, mw, mh, mask.roundness * Math.min(mw, mh) * 0.5);
        break;
      case "circle":
        mctx.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2);
        break;
      case "linear":
        mctx.rect(-width * 1.5, -height * 1.5, width * 3, height * 1.5);
        break;
      case "strip":
        mctx.rect(-width * 1.5, -mh / 2, width * 3, mh);
        break;
      case "star":
        for (let i = 0; i < 10; i += 1) {
          const angle = (-Math.PI / 2) + (i * Math.PI) / 5;
          const r = i % 2 === 0 ? 1 : 0.42;
          const px = Math.cos(angle) * (mw / 2) * r;
          const py = Math.sin(angle) * (mh / 2) * r;
          if (i === 0) mctx.moveTo(px, py); else mctx.lineTo(px, py);
        }
        mctx.closePath();
        break;
      case "heart":
        mctx.moveTo(0, mh * 0.48);
        mctx.bezierCurveTo(-mw * 0.56, mh * 0.14, -mw * 0.54, -mh * 0.48, 0, -mh * 0.22);
        mctx.bezierCurveTo(mw * 0.54, -mh * 0.48, mw * 0.56, mh * 0.14, 0, mh * 0.48);
        mctx.closePath();
        break;
    }
    mctx.fill();
    mctx.restore();

    layerCtx.save();
    layerCtx.globalCompositeOperation = mask.invert ? "destination-out" : "destination-in";
    layerCtx.drawImage(maskCanvas, 0, 0);
    layerCtx.restore();
  }

  private applyPostEffects(
    ctx: CanvasRenderingContext2D,
    effects: readonly VideoEffect[],
    colorVignette: number,
    width: number,
    height: number,
    elapsedMs: number,
  ) {
    const active = effects.filter((fx) => fx.enabled && fx.intensity > 0);
    for (const fx of active) {
      if (fx.kind === "pixelate") {
        const block = Math.max(2, Math.round(2 + fx.intensity * 26));
        const pw = Math.max(8, Math.round(width / block));
        const ph = Math.max(8, Math.round(height / block));
        const tmp = this.ensureCanvas("pixelCanvas", pw, ph);
        const tctx = tmp.getContext("2d");
        if (tctx) {
          tctx.clearRect(0, 0, pw, ph);
          tctx.drawImage(ctx.canvas, 0, 0, pw, ph);
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(tmp, 0, 0, width, height);
          ctx.restore();
        }
      } else if (fx.kind === "chromaticGlitch") {
        const shift = Math.max(2, Math.round(fx.intensity * width * 0.012));
        const tmp = this.ensureCanvas("pixelCanvas", width, height);
        const tctx = tmp.getContext("2d");
        if (tctx) {
          tctx.clearRect(0, 0, width, height);
          tctx.drawImage(ctx.canvas, 0, 0);
          ctx.save();
          ctx.globalCompositeOperation = "screen";
          ctx.globalAlpha = 0.28 * fx.intensity;
          ctx.drawImage(tmp, shift, 0);
          ctx.drawImage(tmp, -shift, 0);
          ctx.restore();
        }
      } else if (fx.kind === "vignette") {
        paintVignette(ctx, width, height, fx.intensity * 0.82);
      } else if (fx.kind === "letterbox") {
        const barH = Math.round(height * (0.04 + fx.intensity * 0.14));
        ctx.save();
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, width, barH);
        ctx.fillRect(0, height - barH, width, barH);
        ctx.restore();
      } else if (fx.kind === "tint") {
        ctx.save();
        ctx.globalCompositeOperation = "source-atop";
        ctx.globalAlpha = fx.intensity * 0.45;
        ctx.fillStyle = fx.color ?? "#d6b56e";
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      } else if (fx.kind === "filmGrain") {
        ctx.save();
        ctx.globalAlpha = fx.intensity * 0.16;
        const seed = Math.floor(elapsedMs / 40);
        for (let i = 0; i < 120; i += 1) {
          const rx = ((seed * 1103515245 + i * 2654435761) >>> 0) % width;
          const ry = ((seed * 1664525 + i * 2246822519) >>> 0) % height;
          ctx.fillStyle = i % 2 === 0 ? "#ffffff" : "#000000";
          ctx.fillRect(rx, ry, 2, 2);
        }
        ctx.restore();
      }
    }
    if (colorVignette > 0.01) {
      paintVignette(ctx, width, height, colorVignette * 0.72);
    }
  }

  draw(time: number, playing: boolean, shuttleRate = 1) {
    const context = this.canvas.getContext("2d");
    if (!context) return { failed: true, loading: false };
    const { width, height } = this.canvas;
    context.fillStyle = this.background.mode === "color" ? this.background.color : "#000";
    context.fillRect(0, 0, width, height);
    const keep = new Set<string>();
    const visuals: Array<ReadyVisual | { kind: "adjustment"; clip: Clip; elapsed: number }> = [];
    const overlays: ReadyOverlay[] = [];
    const anySolo = this.byTrack.some(({ track }) => track.solo && !track.id.startsWith("T") && track.id !== "C1");
    let failed = false;
    let loading = false;

    for (const { track, clips } of this.byTrack) {
      for (const clip of clips) {
        if (clip.disabled) continue;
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
              this.sync(cached, clip, clip.sourceMs / 1000, 0, false, clip.speed, false);
            }
          }
          break;
        }
        if (visEnd <= time) continue;

        if (clip.isAdjustmentLayer && track.id.startsWith("V")) {
          if (!track.hidden && time >= clip.startMs && time < endMs(clip)) {
            visuals.push({ kind: "adjustment", clip, elapsed: time - clip.startMs });
          }
          continue;
        }

        if (clip.shape && isTitleTrack(track.id)) {
          if (!track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0)) {
            overlays.push({ kind: "shape", clip, elapsed: time - clip.startMs, shape: clip.shape });
          }
          continue;
        }

        if (track.id === "C1" || isTitleTrack(track.id)) {
          if (!track.hidden && (clip.opacity > 0 || clip.keyframes.length > 0)) {
            overlays.push({ kind: "text", clip, elapsed: time - clip.startMs, mode: track.id === "C1" ? "caption" : "title" });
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
        const dynamicGain = evaluateClipGain(clip, clampedElapsed);
        const soloBlocked = anySolo && !track.solo;
        const volume = !inCore || track.muted || clip.muted || soloBlocked ? 0 : track.gain * dynamicGain * level;

        const isFrozen = clip.freezeAtSourceMs !== null && clip.freezeAtSourceMs !== undefined;
        let mediaMs: number;
        let currentSpeed = clip.speed;
        if (isFrozen) {
          mediaMs = clip.freezeAtSourceMs!;
        } else if (hasActiveSpeedCurve(clip.speedCurve)) {
          const offset = sourceOffsetFromSpeedCurve(clampedElapsed, clip.durationMs, clip.speedCurve, clip.speed);
          mediaMs = clip.sourceMs + offset;
          currentSpeed = speedAtNormalized(clip.speedCurve, clampedElapsed / Math.max(1, clip.durationMs));
        } else if (clip.reversed) {
          mediaMs = clip.sourceMs + Math.max(0, (clip.durationMs - clampedElapsed) * clip.speed);
        } else {
          mediaMs = clip.sourceMs + clampedElapsed * clip.speed;
        }

        const effectiveRate = currentSpeed * Math.max(0.25, Math.abs(shuttleRate));
        if (!this.sync(node, clip, mediaMs / 1000, volume, playing && inCore, effectiveRate, isFrozen || clip.reversed)) {
          loading = true;
          continue;
        }
        const item = node.element;
        if (track.hidden || !track.id.startsWith("V") || !(item instanceof HTMLImageElement || item instanceof HTMLVideoElement)) continue;
        const w = item instanceof HTMLImageElement ? item.naturalWidth : item.videoWidth;
        const h = item instanceof HTMLImageElement ? item.naturalHeight : item.videoHeight;
        const pose = evaluateClipMotion(clip, elapsed, trans);
        if (pose.opacity <= 0.001) continue;
        visuals.push({ clip, item, pose, elapsed, width: w, height: h });
      }
    }

    const firstMediaVisual = visuals.find((v): v is ReadyVisual => !("kind" in v));
    if (this.background.mode === "blur" && firstMediaVisual) {
      this.paintBlurBackdrop(context, firstMediaVisual, width, height);
    }

    let filterSlot = 0;
    for (const entry of visuals) {
      if ("kind" in entry) {
        const graded = resolveColor(entry.clip.color);
        const blurFx = entry.clip.effects.find((f) => f.enabled && f.kind === "gaussianBlur" && f.intensity > 0);
        if (!graded.neutral || blurFx) {
          const tmp = this.ensureCanvas("layerCanvas", width, height);
          const lctx = tmp.getContext("2d");
          if (lctx) {
            lctx.clearRect(0, 0, width, height);
            lctx.save();
            const parts: string[] = [];
            if (!graded.neutral) parts.push(this.ensureColorFilter(filterSlot++, graded.svgMatrix));
            if (blurFx) parts.push(`blur(${(blurFx.intensity * 18).toFixed(1)}px)`);
            lctx.filter = parts.join(" ");
            lctx.drawImage(this.canvas, 0, 0);
            lctx.restore();
            context.save();
            context.globalAlpha = entry.clip.opacity;
            context.drawImage(tmp, 0, 0);
            context.restore();
          }
        }
        this.applyPostEffects(context, entry.clip.effects, entry.clip.color.vignette, width, height, entry.elapsed);
        continue;
      }

      const { clip, item, pose, elapsed, width: w, height: h } = entry;
      const shake = evaluateShakeOffset(clip.effects, elapsed);
      const box = geometry({ ...clip, ...pose, x: pose.x + shake.dx, y: pose.y + shake.dy }, w, h, width, height);
      const graded = resolveColor(clip.color);
      const blurFx = clip.effects.find((f) => f.enabled && f.kind === "gaussianBlur" && f.intensity > 0);
      const needsOffscreen = hasActiveMask(clip.mask) || hasActiveEffects(clip.effects) || clip.color.vignette > 0.01;
      const drawSource: CanvasImageSource = clip.chromaKey.enabled
        ? this.applyChromaKey(item, box.cropX, box.cropY, box.cropWidth, box.cropHeight, box.scaledWidth, box.scaledHeight, clip.chromaKey)
        : item;
      const srcX = clip.chromaKey.enabled ? 0 : box.cropX;
      const srcY = clip.chromaKey.enabled ? 0 : box.cropY;
      const srcW = clip.chromaKey.enabled ? (drawSource as HTMLCanvasElement).width : box.cropWidth;
      const srcH = clip.chromaKey.enabled ? (drawSource as HTMLCanvasElement).height : box.cropHeight;

      const filterParts: string[] = [];
      if (!graded.neutral) filterParts.push(this.ensureColorFilter(filterSlot++, graded.svgMatrix));
      if (blurFx) filterParts.push(`blur(${(blurFx.intensity * 18).toFixed(1)}px)`);
      const filterStr = filterParts.length ? filterParts.join(" ") : "none";

      if (needsOffscreen) {
        const layerCanvas = this.ensureCanvas("layerCanvas", width, height);
        const lctx = layerCanvas.getContext("2d");
        if (lctx) {
          lctx.clearRect(0, 0, width, height);
          lctx.save();
          if (filterStr !== "none") lctx.filter = filterStr;
          lctx.translate(box.centerX, box.centerY);
          lctx.rotate(((pose.rotation + shake.rotation) * Math.PI) / 180);
          lctx.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);
          lctx.drawImage(drawSource, srcX, srcY, srcW, srcH, -box.scaledWidth / 2, -box.scaledHeight / 2, box.scaledWidth, box.scaledHeight);
          lctx.restore();
          this.applyPostEffects(lctx, clip.effects, clip.color.vignette, width, height, elapsed);
          if (hasActiveMask(clip.mask)) this.applyMaskToLayer(lctx, clip.mask, width, height);
          context.save();
          context.globalAlpha = pose.opacity;
          context.globalCompositeOperation = BLEND_OP[clip.blendMode] ?? "source-over";
          context.drawImage(layerCanvas, 0, 0);
          context.restore();
        }
      } else {
        context.save();
        context.globalAlpha = pose.opacity;
        context.globalCompositeOperation = BLEND_OP[clip.blendMode] ?? "source-over";
        if (filterStr !== "none") context.filter = filterStr;
        context.translate(box.centerX, box.centerY);
        context.rotate(((pose.rotation + shake.rotation) * Math.PI) / 180);
        context.scale(clip.flipH ? -1 : 1, clip.flipV ? -1 : 1);
        context.drawImage(drawSource, srcX, srcY, srcW, srcH, -box.scaledWidth / 2, -box.scaledHeight / 2, box.scaledWidth, box.scaledHeight);
        context.restore();
      }
    }

    for (const overlay of overlays) {
      if (overlay.kind === "shape") {
        const img = this.getShapeImage(overlay.shape);
        if (!img) continue;
        const pose = evaluateClipMotion(overlay.clip, overlay.elapsed);
        if (pose.opacity <= 0.001) continue;
        const size = Math.round(Math.min(width, height) * 0.38 * pose.scale);
        context.save();
        context.globalAlpha = pose.opacity;
        context.translate(Math.round(width * (0.5 + pose.x)), Math.round(height * (0.5 + pose.y)));
        context.rotate((pose.rotation * Math.PI) / 180);
        context.scale(overlay.clip.flipH ? -1 : 1, overlay.clip.flipV ? -1 : 1);
        context.drawImage(img, -size / 2, -size / 2, size, size);
        context.restore();
      } else {
        paintStyledText(context, overlay.clip, overlay.elapsed, overlay.mode, width, height);
      }
    }

    if (this.watermark) {
      paintWatermarkOverlay(context, width, height);
    }

    for (const [id, node] of this.nodes) {
      if (!keep.has(id)) this.release(id, node);
    }
    return { failed, loading };
  }

  private release(id: string, node: AssetNode) {
    node.audio?.gain.disconnect();
    node.audio?.source.disconnect();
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
    this.shapeCache.clear();
    void this.audio?.close();
  }
}

function paintVignette(ctx: CanvasRenderingContext2D, width: number, height: number, strength: number) {
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.hypot(cx, cy);
  const grad = ctx.createRadialGradient(cx, cy, radius * 0.35, cx, cy, radius);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, `rgba(0,0,0,${clamp(strength, 0, 0.95).toFixed(2)})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function paintWatermarkOverlay(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const margin = Math.max(12, Math.round(height * 0.03));
  const fontSize = Math.max(12, Math.round(height * 0.032));
  const emblem = Math.round(fontSize * 1.15);
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.35);
  ctx.save();
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  const textW = ctx.measureText("Kisalora").width;
  const boxW = padX * 2 + emblem + 8 + textW;
  const boxH = Math.max(emblem, fontSize) + padY * 2;
  const bx = width - margin - boxW;
  const by = margin;

  ctx.globalAlpha = 0.72;
  ctx.fillStyle = "#101214";
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 6);
  ctx.fill();
  ctx.strokeStyle = "#2E5646";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Emblem diamond
  const ex = bx + padX + emblem / 2;
  const ey = by + boxH / 2;
  ctx.fillStyle = "#D6B56E";
  ctx.beginPath();
  ctx.moveTo(ex, ey - emblem * 0.42);
  ctx.lineTo(ex + emblem * 0.42, ey);
  ctx.lineTo(ex, ey + emblem * 0.42);
  ctx.lineTo(ex - emblem * 0.42, ey);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#F1EDE0";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Kisalora", bx + padX + emblem + 8, ey);
  ctx.restore();
}

function paintStyledText(
  context: CanvasRenderingContext2D, clip: Clip, elapsed: number,
  mode: "caption" | "title", width: number, height: number,
) {
  const style = clip.textStyle;
  const fullText = clip.text;
  let visibleText = fullText;
  if (style.textAnim === "typewriter") {
    const progress = clamp(elapsed / Math.max(1, clip.durationMs * 0.85), 0, 1);
    const chars = Math.max(1, Math.ceil(fullText.length * progress));
    visibleText = fullText.slice(0, chars);
  }
  const { lines, fontSize, lineHeight, firstBaseline, padX, padY } = textLayout(visibleText, style, width, height, mode);
  if (!lines.length) return;
  const pose = mode === "title" ? evaluateClipMotion(clip, elapsed) : null;
  let alpha = pose ? pose.opacity : 1;
  if (style.textAnim === "fadeWords") {
    alpha *= clamp(elapsed / Math.min(450, clip.durationMs * 0.4), 0.15, 1);
  }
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

  const boxPadX = style.bgPadding > 0 ? Math.max(padX, Math.round(style.bgPadding * (height / 720))) : padX;
  const boxPadY = style.bgPadding > 0 ? Math.max(padY, Math.round(style.bgPadding * 0.55 * (height / 720))) : padY;

  if (style.bgColor) {
    const metrics = lines.map((line) => context.measureText(line).width);
    const maxW = Math.max(...metrics, fontSize);
    const boxW = maxW + boxPadX * 2;
    const boxH = lines.length * lineHeight + boxPadY * 2;
    const boxX = style.align === "left" ? x - boxPadX
      : style.align === "right" ? x - maxW - boxPadX : x - boxW / 2;
    const boxY = firstBaseline - fontSize * 0.85 - boxPadY;
    context.save();
    context.globalAlpha = alpha * style.bgOpacity;
    context.fillStyle = style.bgColor;
    context.beginPath();
    context.roundRect(boxX, boxY, boxW, boxH, Math.max(0, Math.round(style.bgRadius * (height / 720))));
    context.fill();
    context.restore();
  }

  if (style.shadowBlur > 0 || style.shadowOffsetX !== 0 || style.shadowOffsetY !== 0) {
    context.shadowColor = style.shadowColor;
    context.shadowBlur = style.shadowBlur * (height / 720);
    context.shadowOffsetX = style.shadowOffsetX * (height / 720);
    context.shadowOffsetY = style.shadowOffsetY * (height / 720);
  }

  const strokePx = style.strokeWidth > 0 ? Math.max(1, Math.round(fontSize * style.strokeWidth * 2)) : 0;
  if (strokePx > 0) {
    context.strokeStyle = style.strokeColor;
    context.lineJoin = "round";
    context.lineWidth = strokePx;
  }

  // Karaoke or Word-Pop word-level highlighting
  if (style.textAnim === "karaoke" || style.textAnim === "wordPop") {
    const words = clip.captionWords.length
      ? clip.captionWords
      : visibleText.split(/\s+/).filter(Boolean).map((text, idx, arr) => {
          const slice = clip.durationMs / Math.max(1, arr.length);
          return { text, startMs: Math.round(idx * slice), endMs: Math.round((idx + 1) * slice) };
        });
    let activeWordIdx = -1;
    for (let i = 0; i < words.length; i += 1) {
      if (elapsed >= words[i].startMs && elapsed <= words[i].endMs) {
        activeWordIdx = i;
        break;
      }
      if (elapsed > words[i].endMs) activeWordIdx = i;
    }

    let wordCursor = 0;
    lines.forEach((line, lineIdx) => {
      const y = firstBaseline + lineIdx * lineHeight;
      const lineWords = line.split(/\s+/).filter(Boolean);
      const totalWidth = context.measureText(line).width;
      const spaceWidth = context.measureText(" ").width;
      let curX = style.align === "left" ? x : style.align === "right" ? x - totalWidth : x - totalWidth / 2;
      context.textAlign = "left";
      for (const word of lineWords) {
        const isCurrent = wordCursor === activeWordIdx;
        const isSpoken = style.textAnim === "karaoke" && wordCursor <= activeWordIdx;
        const wWidth = context.measureText(word).width;
        context.save();
        if (isCurrent && style.textAnim === "wordPop") {
          context.translate(curX + wWidth / 2, y);
          context.scale(1.12, 1.12);
          context.translate(-(curX + wWidth / 2), -y);
        }
        context.fillStyle = isCurrent || isSpoken ? style.highlightColor : style.color;
        if (strokePx > 0) context.strokeText(word, curX, y);
        context.fillText(word, curX, y);
        context.restore();
        curX += wWidth + spaceWidth;
        wordCursor += 1;
      }
    });
  } else {
    context.fillStyle = style.color;
    const bounceY = style.textAnim === "bounce"
      ? Math.sin(clamp(elapsed / Math.min(450, clip.durationMs), 0, 1) * Math.PI) * -fontSize * 0.25
      : 0;
    lines.forEach((line, index) => {
      const y = firstBaseline + index * lineHeight + bounceY;
      if (strokePx > 0) context.strokeText(line, x, y);
      context.fillText(line, x, y);
    });
  }
  context.restore();
}
