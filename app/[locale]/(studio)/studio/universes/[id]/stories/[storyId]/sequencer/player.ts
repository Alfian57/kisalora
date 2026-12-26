import { useSyncExternalStore } from "react";
import { durationMs, FPS, type Composition, type TimeRange } from "@/modules/timeline/composition";
import type { Media } from "@/modules/timeline/assembly";
import { clamp, frameAt, frameTime } from "@/modules/timeline/editing";
import { Monitor } from "./monitor";

export type PlayerSnapshot = {
  time: number;
  playing: boolean;
  loading: boolean;
  failed: boolean;
  peak: number;
  shuttleRate: number;
  loopEnabled: boolean;
};

export class Player {
  private listeners = new Set<() => void>();
  private monitor?: Monitor;
  private frame = 0;
  private previousTick = 0;
  private internalTime = 0;
  private loopRange: TimeRange | null = null;
  private fps = FPS;
  private watermark = false;
  private state: PlayerSnapshot;
  duration: number;

  constructor(composition: Composition, initial: number) {
    this.duration = durationMs(composition);
    this.fps = composition.fps ?? FPS;
    this.loopRange = composition.loopRange ?? null;
    this.internalTime = clamp(initial, 0, this.duration);
    this.state = {
      time: this.internalTime,
      playing: false,
      loading: false,
      failed: false,
      peak: 0,
      shuttleRate: 1,
      loopEnabled: false,
    };
  }

  attach(canvas: HTMLCanvasElement) {
    this.monitor = new Monitor(canvas, this.draw);
    this.monitor.setWatermark(this.watermark);
    return () => {
      cancelAnimationFrame(this.frame);
      this.monitor?.dispose();
      this.monitor = undefined;
    };
  }

  setWatermark(enabled: boolean) {
    this.watermark = enabled;
    this.monitor?.setWatermark(enabled);
  }

  configure(data: Composition, media: Map<string, Media>, length = durationMs(data)) {
    this.duration = length;
    this.fps = data.fps ?? FPS;
    this.loopRange = data.loopRange ?? null;
    this.monitor?.configure(data, media);
    this.internalTime = Math.min(this.duration, this.internalTime);
    this.draw();
  }

  setVolume(volume: number) {
    this.monitor?.setVolume(volume);
  }

  toggleLoop() {
    this.state = { ...this.state, loopEnabled: !this.state.loopEnabled };
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;

  private draw = () => {
    const time = Math.round(this.internalTime);
    const playing = this.state.playing;
    const status = this.monitor?.draw(
      Math.min(time, Math.max(0, this.duration - 1)),
      playing && this.state.shuttleRate > 0,
      this.state.shuttleRate,
    );
    if (status?.loading) this.monitor?.pause();
    this.state = { ...this.state, ...status, time, peak: playing ? this.monitor?.peak() ?? 0 : 0 };
    this.listeners.forEach((listener) => listener());
  };

  private tick = (now: number) => {
    if (!this.state.playing) return;
    const dt = Math.max(0, now - this.previousTick);
    this.previousTick = now;
    if (!this.state.loading) {
      this.internalTime += dt * this.state.shuttleRate;
    }

    const activeLoop = this.state.loopEnabled && this.loopRange
      ? this.loopRange
      : this.state.loopEnabled && this.duration > 0
        ? { startMs: 0, endMs: this.duration }
        : null;

    if (this.state.shuttleRate >= 0) {
      const boundEnd = activeLoop ? Math.min(this.duration, activeLoop.endMs) : this.duration;
      if (this.internalTime >= boundEnd) {
        if (activeLoop) {
          this.internalTime = activeLoop.startMs;
        } else {
          this.internalTime = this.duration;
          this.pause();
          return;
        }
      }
    } else if (this.internalTime <= (activeLoop ? activeLoop.startMs : 0)) {
      this.internalTime = activeLoop ? activeLoop.startMs : 0;
      this.pause();
      return;
    }

    this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };

  pause = () => {
    cancelAnimationFrame(this.frame);
    this.state = { ...this.state, playing: false, shuttleRate: 1 };
    this.draw();
  };

  toggle = () => {
    if (!this.duration) return;
    if (this.state.playing) return this.pause();
    if (this.internalTime >= this.duration) this.internalTime = 0;
    this.monitor?.enableAudio();
    this.state = { ...this.state, playing: true, shuttleRate: 1 };
    this.previousTick = performance.now();
    this.draw();
    this.frame = requestAnimationFrame(this.tick);
  };

  shuttle = (direction: -1 | 0 | 1) => {
    if (direction === 0) {
      this.pause();
      return;
    }
    if (!this.duration) return;
    const ladder = [-4, -2, -1, 1, 2, 4];
    let nextRate: number;
    if (!this.state.playing) {
      nextRate = direction;
    } else if (Math.sign(this.state.shuttleRate) !== direction) {
      nextRate = direction;
    } else {
      const idx = ladder.indexOf(this.state.shuttleRate);
      const nextIdx = clamp(idx + direction, 0, ladder.length - 1);
      nextRate = ladder[nextIdx];
    }
    this.monitor?.enableAudio();
    this.state = { ...this.state, playing: true, shuttleRate: nextRate };
    this.previousTick = performance.now();
    this.draw();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.tick);
  };

  seek = (time: number) => {
    this.internalTime = Math.round(clamp(time, 0, this.duration));
    this.pause();
  };

  step = (offset: number) => {
    const stepMs = Math.round(1000 / Math.max(1, this.fps));
    if (this.fps === FPS) {
      this.seek(frameTime(frameAt(this.state.time) + offset));
    } else {
      this.seek(this.state.time + offset * stepMs);
    }
  };
}

export function useCursor(player: Player) {
  return useSyncExternalStore(player.subscribe, player.snapshot, player.snapshot);
}
