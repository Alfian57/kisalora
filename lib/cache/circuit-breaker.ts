export type CircuitState = "closed" | "open" | "half_open";

export type CircuitSnapshot = {
  state: CircuitState;
  recentFailures: number;
  tripCount: number;
  openedAtMs: number | null;
};

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;

  private state: CircuitState = "closed";
  private failureTimestamps: number[] = [];
  private openedAtMs: number | null = null;
  private halfOpenProbeInFlight = false;
  private tripCount = 0;

  constructor(options?: {
    failureThreshold?: number;
    windowMs?: number;
    cooldownMs?: number;
  }) {
    this.failureThreshold = Math.max(1, options?.failureThreshold ?? 5);
    this.windowMs = Math.max(1_000, options?.windowMs ?? 10_000);
    this.cooldownMs = Math.max(1_000, options?.cooldownMs ?? 15_000);
  }

  canAttempt(nowMs = Date.now()): boolean {
    if (this.state === "closed") return true;

    if (this.state === "open") {
      if (this.openedAtMs !== null && nowMs - this.openedAtMs >= this.cooldownMs) {
        this.state = "half_open";
        this.halfOpenProbeInFlight = true;
        return true;
      }
      return false;
    }

    // half_open: allow only a single concurrent probe
    if (!this.halfOpenProbeInFlight) {
      this.halfOpenProbeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.state = "closed";
    this.failureTimestamps = [];
    this.openedAtMs = null;
    this.halfOpenProbeInFlight = false;
  }

  recordFailure(nowMs = Date.now()): boolean {
    if (this.state === "half_open") {
      this.state = "open";
      this.openedAtMs = nowMs;
      this.halfOpenProbeInFlight = false;
      this.tripCount += 1;
      return true;
    }

    const cutoff = nowMs - this.windowMs;
    this.failureTimestamps = this.failureTimestamps.filter((ts) => ts >= cutoff);
    this.failureTimestamps.push(nowMs);

    if (this.failureTimestamps.length >= this.failureThreshold) {
      this.state = "open";
      this.openedAtMs = nowMs;
      this.failureTimestamps = [];
      this.tripCount += 1;
      return true;
    }
    return false;
  }

  getSnapshot(nowMs = Date.now()): CircuitSnapshot {
    const cutoff = nowMs - this.windowMs;
    const recentFailures = this.failureTimestamps.filter((ts) => ts >= cutoff).length;
    const effectiveState: CircuitState =
      this.state === "open" && this.openedAtMs !== null && nowMs - this.openedAtMs >= this.cooldownMs
        ? "half_open"
        : this.state;

    return {
      state: effectiveState,
      recentFailures,
      tripCount: this.tripCount,
      openedAtMs: this.openedAtMs,
    };
  }

  reset(): void {
    this.state = "closed";
    this.failureTimestamps = [];
    this.openedAtMs = null;
    this.halfOpenProbeInFlight = false;
    this.tripCount = 0;
  }
}
