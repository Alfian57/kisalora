import { useSyncExternalStore } from "react";
import { durationMs, type Composition } from "@/modules/timeline/composition";
import type { Media } from "@/modules/timeline/assembly";
import { clamp, frameAt, frameTime } from "@/modules/timeline/editing";
import { Monitor } from "./monitor";

export class Player {
  private listeners = new Set<() => void>();
  private monitor?: Monitor;
  private frame = 0;
  private previousTick = 0;
  private internalTime = 0;
  private state: { time: number; playing: boolean; loading: boolean; failed: boolean; peak: number };
  duration: number;

  constructor(composition: Composition, initial: number) {
    this.duration = durationMs(composition);
    this.internalTime = clamp(initial, 0, this.duration);
    this.state = { time: this.internalTime, playing: false, loading: false, failed: false, peak: 0 };
  }

  attach(canvas: HTMLCanvasElement) {
    this.monitor = new Monitor(canvas, this.draw);
    return () => {
      cancelAnimationFrame(this.frame);
      this.monitor?.dispose();
      this.monitor = undefined;
    };
  }

  configure(data: Composition, media: Map<string, Media>, length = durationMs(data)) {
    this.duration = length;
    this.monitor?.configure(data, media);
    this.internalTime = Math.min(this.duration, this.internalTime);
    this.draw();
  }

  setVolume(volume: number) {
    this.monitor?.setVolume(volume);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;

  private draw = () => {
    const time = Math.round(this.internalTime);
    const playing = this.state.playing;
    const status = this.monitor?.draw(Math.min(time, Math.max(0, this.duration - 1)), playing);
    if (status?.loading) this.monitor?.pause();
    this.state = { ...this.state, ...status, time, peak: playing ? this.monitor?.peak() ?? 0 : 0 };
    this.listeners.forEach((listener) => listener());
  };

  private tick = (now: number) => {
    if (!this.state.playing) return;
    if (!this.state.loading) this.internalTime += Math.max(0, now - this.previousTick);
    this.previousTick = now;
    if (this.internalTime >= this.duration) {
      this.internalTime = this.duration;
      this.pause();
    } else {
      this.draw();
      this.frame = requestAnimationFrame(this.tick);
    }
  };

  pause = () => {
    cancelAnimationFrame(this.frame);
    this.state = { ...this.state, playing: false };
    this.draw();
  };

  toggle = () => {
    if (!this.duration) return;
    if (this.state.playing) return this.pause();
    if (this.internalTime >= this.duration) this.internalTime = 0;
    this.monitor?.enableAudio();
    this.state = { ...this.state, playing: true };
    this.previousTick = performance.now();
    this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };

  seek = (time: number) => {
    this.internalTime = Math.round(clamp(time, 0, this.duration));
    this.pause();
  };

  step = (offset: number) => this.seek(frameTime(frameAt(this.state.time) + offset));
}

export function useCursor(player: Player) {
  return useSyncExternalStore(player.subscribe, player.snapshot, player.snapshot);
}
