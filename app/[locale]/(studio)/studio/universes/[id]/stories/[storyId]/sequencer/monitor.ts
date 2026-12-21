import {
  captionLayout, envelope, geometry, type Composition, type Clip, type Track,
} from "@/modules/timeline/composition";
import { endMs } from "@/modules/timeline/editing";
import type { Media } from "@/modules/timeline/assembly";
import { contentUrl } from "./editor-types";

type AssetNode = {
  element: HTMLImageElement | HTMLMediaElement; gain?: GainNode;
  failed: boolean; starting: boolean; lastTime?: number;
};

export class Monitor {
  private nodes = new Map<string, AssetNode>();
  private audio?: AudioContext;
  private master?: GainNode;
  private meter?: AnalyserNode;
  private samples = new Float32Array(512);
  private request = 0;
  private volume = 1;
  private media = new Map<string, Media>();
  private byTrack: { track: Track; clips: Clip[] }[] = [];

  constructor(private canvas: HTMLCanvasElement, private update: () => void) {}

  configure(data: Composition, media: Map<string, Media>) {
    this.media = media;
    this.byTrack = [...data.tracks].sort((a, b) => {
      const rank = (track: Track) => track.id === "C1" ? 10 : Number(track.id[1]);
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

  private sync(node: AssetNode, seconds: number, volume: number, playing: boolean) {
    const element = node.element;
    if (element instanceof HTMLImageElement) return element.complete && !!element.naturalWidth;
    if (this.audio && this.master && !node.gain) {
      node.gain = this.audio.createGain();
      this.audio.createMediaElementSource(element).connect(node.gain).connect(this.master);
    }
    if (node.gain) node.gain.gain.value = volume;
    if (!playing && !element.paused) element.pause();
    if (element.readyState < 1) return false;
    const target = Math.min(seconds, Math.max(0, element.duration - 0.001));
    if (!element.seeking && Math.abs(element.currentTime - target) > (playing ? 0.09 : 0.002)
      && node.lastTime !== target) {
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

  draw(time: number, playing: boolean) {
    const context = this.canvas.getContext("2d");
    if (!context) return { failed: true, loading: false };
    const { width, height } = this.canvas;
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    const keep = new Set<string>();
    let failed = false;
    let loading = false;
    for (const { track, clips } of this.byTrack) {
      const index = clips.findIndex((clip) => endMs(clip) > time);
      if (index === -1) continue;
      const clip = clips[index];
      const next = time >= clip.startMs ? clips[index + 1] : clip;
      if (next?.assetId && next.startMs - time < 1800) {
        const source = this.media.get(next.assetId);
        if (source) {
          const cached = this.load(next, source);
          keep.add(next.id);
          this.sync(cached, next.sourceMs / 1000, 0, false);
        }
      }
      if (time < clip.startMs) continue;
      if (track.id === "C1") {
        if (!track.hidden) paintCaptions(context, clip.text, width, height);
        continue;
      }
      const source = this.media.get(clip.assetId ?? "");
      if (!source) { failed = true; continue; }
      const node = this.load(clip, source);
      keep.add(clip.id);
      if (node.failed) { failed = true; continue; }
      const elapsed = time - clip.startMs;
      const level = envelope(clip, elapsed);
      const volume = track.muted || clip.muted ? 0 : track.gain * clip.gain * level;
      if (!this.sync(node, (clip.sourceMs + elapsed) / 1000, volume, playing)) {
        loading = true;
        continue;
      }
      const item = node.element;
      if (track.hidden || !(item instanceof HTMLImageElement || item instanceof HTMLVideoElement)) continue;
      const w = item instanceof HTMLImageElement ? item.naturalWidth : item.videoWidth;
      const h = item instanceof HTMLImageElement ? item.naturalHeight : item.videoHeight;
      const box = geometry(clip, w, h, width, height);
      context.save();
      context.globalAlpha = level * clip.opacity;
      context.translate(box.centerX, box.centerY);
      context.rotate(clip.rotation * Math.PI / 180);
      context.drawImage(item, box.cropX, box.cropY, box.cropWidth, box.cropHeight,
        -box.scaledWidth / 2, -box.scaledHeight / 2, box.scaledWidth, box.scaledHeight);
      context.restore();
    }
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
    void this.audio?.close();
  }
}

function paintCaptions(context: CanvasRenderingContext2D, text: string, width: number, height: number) {
  const { lines, fontSize, lineHeight, firstBaseline } = captionLayout(text, width, height);
  context.save();
  context.textAlign = "center";
  context.font = `bold ${fontSize}px sans-serif`;
  context.fillStyle = "white";
  context.strokeStyle = "black";
  context.lineJoin = "round";
  context.lineWidth = Math.max(2, fontSize / 9);
  lines.forEach((line, index) => {
    const y = firstBaseline + index * lineHeight;
    context.strokeText(line, width / 2, y);
    context.fillText(line, width / 2, y);
  });
  context.restore();
}
