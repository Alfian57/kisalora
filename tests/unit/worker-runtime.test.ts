import { describe, expect, it, vi } from "vitest";
import {
  extractErrorInfo,
  isMissingPgBossRelation,
  runWorkerRuntime,
  type WorkerBossHandle,
} from "@/workers/runtime";

function silentLogger(): Pick<Console, "log" | "warn" | "error"> {
  return { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("worker runtime lifecycle and resilience", () => {
  it("extracts direct and nested PostgreSQL error codes and truncates long messages", () => {
    const longMsg = "x".repeat(500);
    const direct = Object.assign(new Error(longMsg), { code: "42P01" });
    expect(extractErrorInfo(direct)).toEqual({ code: "42P01", message: "x".repeat(300) });

    const nested = new Error("wrapper", { cause: { code: "3F000" } });
    expect(extractErrorInfo(nested)).toEqual({ code: "3F000", message: "wrapper" });

    expect(extractErrorInfo("plain string failure")).toEqual({ message: "plain string failure" });
  });

  it("detects missing pg-boss schema/relation errors accurately", () => {
    expect(isMissingPgBossRelation(Object.assign(new Error("boom"), { code: "42P01" }))).toBe(true);
    expect(isMissingPgBossRelation(Object.assign(new Error("boom"), { code: "3F000" }))).toBe(true);
    expect(isMissingPgBossRelation(new Error('relation "pgboss.job" does not exist'))).toBe(true);
    expect(isMissingPgBossRelation(new Error("transient network timeout"))).toBe(false);
  });

  it("stops loops gracefully on abort signal while waiting for an in-flight render and calls graceful boss.stop", async () => {
    const stop = new AbortController();
    const events: string[] = [];
    let releaseRender!: () => void;
    const renderGate = new Promise<void>((resolve) => {
      releaseRender = resolve;
    });

    const boss: WorkerBossHandle = {
      stop: vi.fn(async (opts) => {
        events.push(`boss.stop:graceful=${opts.graceful}`);
      }),
    };

    const runtimePromise = runWorkerRuntime({
      startBoss: async () => boss,
      writeHeartbeat: async () => {
        events.push("heartbeat");
      },
      isMaintenance: async () => false,
      recover: async () => {
        events.push("recover");
      },
      dispatch: async () => {
        events.push("dispatch");
      },
      processRender: async () => {
        events.push("render:start");
        stop.abort();
        await renderGate;
        events.push("render:finish");
        return true;
      },
      closePool: async () => {
        events.push("pool.end");
      },
      stopSignal: stop.signal,
      heartbeatIntervalMs: 10,
      pollIntervalMs: 10,
      logger: silentLogger(),
    });

    await vi.waitFor(() => expect(events).toContain("render:start"));
    // boss.stop must NOT happen while render is still in flight
    expect(events).not.toContain("boss.stop:graceful=true");

    releaseRender();
    const result = await runtimePromise;
    expect(result).toEqual({ exitCode: 0, bossRestarts: 0 });
    expect(events.indexOf("render:finish")).toBeLessThan(events.indexOf("boss.stop:graceful=true"));
    expect(events.indexOf("boss.stop:graceful=true")).toBeLessThan(events.indexOf("pool.end"));
  });

  it("pauses generation and render loops while maintenance mode is enabled", async () => {
    const stop = new AbortController();
    const recover = vi.fn(async () => undefined);
    const dispatch = vi.fn(async () => undefined);
    const processRender = vi.fn(async () => false);
    let checks = 0;

    const result = await runWorkerRuntime({
      startBoss: async () => ({ stop: vi.fn(async () => undefined) }),
      writeHeartbeat: async () => undefined,
      isMaintenance: async () => {
        checks += 1;
        if (checks >= 3) stop.abort();
        return true;
      },
      recover,
      dispatch,
      processRender,
      closePool: async () => undefined,
      stopSignal: stop.signal,
      heartbeatIntervalMs: 5,
      pollIntervalMs: 5,
      logger: silentLogger(),
    });

    expect(result.exitCode).toBe(0);
    expect(recover).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(processRender).not.toHaveBeenCalled();
  });

  it("re-bootstraps pg-boss after a missing-relation error and suppresses heartbeats while unhealthy", async () => {
    const stop = new AbortController();
    let starts = 0;
    let dispatches = 0;
    const bossStops: boolean[] = [];
    const writeHeartbeat = vi.fn(async () => undefined);
    let heartbeatsDuringUnhealthyWindow = -1;
    let sawFirstFailure = false;

    const makeBoss = (): WorkerBossHandle => ({
      stop: vi.fn(async (opts) => {
        bossStops.push(opts.graceful);
      }),
    });

    const result = await runWorkerRuntime({
      startBoss: async () => {
        starts += 1;
        if (starts === 2) {
          await new Promise<void>((resolve) => {
            setTimeout(() => {
              // Capture call count strictly before startBoss #2 resolves and flips bossHealthy back to true
              heartbeatsDuringUnhealthyWindow = writeHeartbeat.mock.calls.length;
              resolve();
            }, 25);
          });
        }
        return makeBoss();
      },
      writeHeartbeat,
      isMaintenance: async () => false,
      recover: async () => undefined,
      dispatch: async () => {
        dispatches += 1;
        if (dispatches === 1) {
          sawFirstFailure = true;
          writeHeartbeat.mockClear();
          throw Object.assign(new Error('relation "pgboss.job" does not exist'), { code: "42P01" });
        }
        stop.abort();
      },
      processRender: async () => false,
      closePool: async () => undefined,
      stopSignal: stop.signal,
      heartbeatIntervalMs: 5,
      pollIntervalMs: 5,
      restartBaseBackoffMs: 1,
      logger: silentLogger(),
    });

    expect(sawFirstFailure).toBe(true);
    expect(heartbeatsDuringUnhealthyWindow).toBe(0);
    expect(result).toEqual({ exitCode: 0, bossRestarts: 1 });
    expect(starts).toBe(2);
    expect(bossStops).toEqual([false, true]);
  });

  it("exits with code 1 after exceeding maximum pg-boss restart attempts", async () => {
    const stop = new AbortController();
    const logger = silentLogger();
    const result = await runWorkerRuntime({
      startBoss: async () => ({ stop: vi.fn(async () => undefined) }),
      writeHeartbeat: async () => undefined,
      isMaintenance: async () => false,
      recover: async () => undefined,
      dispatch: async () => {
        throw Object.assign(new Error("missing schema"), { code: "3F000" });
      },
      processRender: async () => false,
      closePool: async () => {
        stop.abort();
      },
      stopSignal: stop.signal,
      heartbeatIntervalMs: 10,
      pollIntervalMs: 1,
      restartBaseBackoffMs: 1,
      maxBossRestarts: 2,
      logger,
    });

    expect(result.exitCode).toBe(1);
    expect(logger.error).toHaveBeenCalledWith(
      "[generation] Exceeded maximum pg-boss restart attempts; exiting for supervisor restart.",
    );
  });
});
