import { setTimeout as sleep } from "node:timers/promises";

export const MAX_BOSS_RESTARTS = 5;
export const HEARTBEAT_INTERVAL_MS = 5_000;

export function extractErrorInfo(error: unknown): { code?: string; message: string } {
  if (error instanceof Error) {
    const record = error as Error & { code?: unknown; cause?: unknown };
    const code =
      typeof record.code === "string"
        ? record.code
        : record.cause &&
            typeof record.cause === "object" &&
            "code" in record.cause &&
            typeof (record.cause as { code?: unknown }).code === "string"
          ? (record.cause as { code: string }).code
          : undefined;
    return { code, message: error.message.slice(0, 300) };
  }
  return { message: String(error).slice(0, 300) };
}

export function isMissingPgBossRelation(error: unknown): boolean {
  const { code, message } = extractErrorInfo(error);
  if (code === "42P01" || code === "3F000") return true;
  return /pgboss/i.test(message) && /does not exist/i.test(message);
}

export type WorkerBossHandle = {
  stop(options: { graceful: boolean; timeout?: number }): Promise<void>;
};

export type WorkerRuntimeDeps<TBoss extends WorkerBossHandle> = {
  startBoss: (onFatalError: (error: unknown) => void) => Promise<TBoss | null>;
  writeHeartbeat: () => Promise<void>;
  isMaintenance: () => Promise<boolean>;
  recover: () => Promise<void>;
  dispatch: (boss: TBoss) => Promise<unknown>;
  processRender: () => Promise<boolean>;
  processExport?: () => Promise<boolean>;
  pruneRateLimits?: () => Promise<number>;
  runCreditResetSchedules?: () => Promise<number>;
  runPeriodicBillingAndSync?: () => Promise<void>;
  flushCaches?: () => Promise<unknown>;
  closeCache?: () => Promise<void>;
  closePool: () => Promise<void>;
  stopSignal: AbortSignal;
  heartbeatIntervalMs?: number;
  pollIntervalMs?: number;
  renderErrorDelayMs?: number;
  restartBaseBackoffMs?: number;
  gracefulStopTimeoutMs?: number;
  maxBossRestarts?: number;
  logger?: Pick<Console, "log" | "warn" | "error">;
};

export async function runWorkerRuntime<TBoss extends WorkerBossHandle>(
  deps: WorkerRuntimeDeps<TBoss>,
): Promise<{ exitCode: number; bossRestarts: number }> {
  const logger = deps.logger ?? console;
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  const pollIntervalMs = deps.pollIntervalMs ?? 1_000;
  const renderErrorDelayMs = deps.renderErrorDelayMs ?? 2_000;
  const restartBaseBackoffMs = deps.restartBaseBackoffMs ?? 1_000;
  const gracefulStopTimeoutMs = deps.gracefulStopTimeoutMs ?? 45 * 60_000;
  const maxBossRestarts = deps.maxBossRestarts ?? MAX_BOSS_RESTARTS;

  const lifecycleStop = new AbortController();
  const onExternalAbort = () => lifecycleStop.abort();
  if (deps.stopSignal.aborted) {
    lifecycleStop.abort();
  } else {
    deps.stopSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  let bossHealthy = false;
  let bossNeedsRestart = false;
  let bossRestarts = 0;
  let totalRestarts = 0;
  let exitCode = 0;
  let lastPruneAt = 0;
  let lastCreditResetCheckAt = 0;
  let lastPeriodicSyncAt = 0;
  let lastCacheFlushAt = 0;

  function markFatalBossError(error: unknown) {
    logger.error("[generation] Fatal pg-boss schema error detected.", extractErrorInfo(error));
    bossHealthy = false;
    bossNeedsRestart = true;
  }

  async function runHeartbeatLoop() {
    while (!lifecycleStop.signal.aborted) {
      try {
        if (bossHealthy && !bossNeedsRestart) {
          await deps.writeHeartbeat();
        }
      } catch (error) {
        logger.error("[worker] Heartbeat write failed.", extractErrorInfo(error));
      }
      await sleep(heartbeatIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
    }
  }

  async function runRenderLoop() {
    while (!lifecycleStop.signal.aborted) {
      try {
        if (await deps.isMaintenance()) {
          await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
          continue;
        }
        const processed = await deps.processRender();
        if (!processed) {
          await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
        }
      } catch (error) {
        logger.error("[render] Render loop will retry.", extractErrorInfo(error));
        await sleep(renderErrorDelayMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
      }
    }
  }

  async function runExportLoop() {
    if (!deps.processExport) return;
    while (!lifecycleStop.signal.aborted) {
      try {
        if (await deps.isMaintenance()) {
          await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
          continue;
        }
        const processed = await deps.processExport();
        if (!processed) {
          await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
        }
      } catch (error) {
        logger.error("[export] Export loop will retry.", extractErrorInfo(error));
        await sleep(renderErrorDelayMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
      }
    }
  }

  let boss: TBoss | null = null;
  let heartbeatTask: Promise<void> | null = null;
  let renderTask: Promise<void> | null = null;
  let exportTask: Promise<void> | null = null;

  try {
    boss = await deps.startBoss(markFatalBossError);
    bossHealthy = true;
    logger.log(
      boss
        ? "[generation] Media generation worker ready."
        : "[worker] Background worker ready (AI generation disabled; billing, render, export, and housekeeping active).",
    );

    heartbeatTask = runHeartbeatLoop();
    renderTask = runRenderLoop();
    exportTask = runExportLoop();

    while (!lifecycleStop.signal.aborted) {
      if (boss && bossNeedsRestart) {
        bossHealthy = false;
        bossRestarts += 1;
        if (bossRestarts > maxBossRestarts) {
          logger.error(
            "[generation] Exceeded maximum pg-boss restart attempts; exiting for supervisor restart.",
          );
          exitCode = 1;
          lifecycleStop.abort();
          break;
        }
        const backoffMs = Math.min(30_000, restartBaseBackoffMs * 2 ** (bossRestarts - 1));
        logger.warn("[generation] Re-bootstrapping pg-boss worker.", {
          attempt: bossRestarts,
          backoffMs,
        });
        await boss.stop({ graceful: false }).catch(() => undefined);
        await sleep(backoffMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
        if (lifecycleStop.signal.aborted) break;
        try {
          boss = await deps.startBoss(markFatalBossError);
          bossNeedsRestart = false;
          bossHealthy = true;
          totalRestarts += 1;
          logger.log("[generation] pg-boss worker re-initialized.");
        } catch (error) {
          logger.error("[generation] pg-boss re-initialization failed.", extractErrorInfo(error));
          continue;
        }
      }

      try {
        if (await deps.isMaintenance()) {
          await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
          continue;
        }
        if (boss) {
          await deps.recover();
          await deps.dispatch(boss);
        }
        if (deps.pruneRateLimits && Date.now() - lastPruneAt >= 15 * 60_000) {
          lastPruneAt = Date.now();
          await deps.pruneRateLimits().catch((err) => {
            logger.warn("[worker] Rate limit pruning failed.", extractErrorInfo(err));
          });
        }
        if (deps.runCreditResetSchedules && Date.now() - lastCreditResetCheckAt >= 60_000) {
          lastCreditResetCheckAt = Date.now();
          await deps.runCreditResetSchedules().catch((err) => {
            logger.warn("[worker] Scheduled credit reset check failed.", extractErrorInfo(err));
          });
        }
        if (deps.flushCaches && Date.now() - lastCacheFlushAt >= 60_000) {
          lastCacheFlushAt = Date.now();
          await deps.flushCaches().catch((err) => {
            logger.warn("[worker] Periodic cache flush failed.", extractErrorInfo(err));
          });
        }
        if (deps.runPeriodicBillingAndSync && Date.now() - lastPeriodicSyncAt >= 60 * 60_000) {
          lastPeriodicSyncAt = Date.now();
          await deps.runPeriodicBillingAndSync().catch((err) => {
            logger.warn("[worker] Periodic billing/referral/elevenlabs/housekeeping sync failed.", extractErrorInfo(err));
          });
        }
        bossRestarts = 0;
      } catch (error) {
        if (boss && isMissingPgBossRelation(error)) {
          markFatalBossError(error);
        } else {
          logger.error("[generation] Queue dispatch will retry.", extractErrorInfo(error));
        }
      }
      await sleep(pollIntervalMs, undefined, { signal: lifecycleStop.signal }).catch(() => undefined);
    }
  } finally {
    bossHealthy = false;
    lifecycleStop.abort();
    deps.stopSignal.removeEventListener("abort", onExternalAbort);
    await Promise.allSettled([heartbeatTask, renderTask, exportTask].filter(Boolean));
    if (boss) {
      await boss.stop({ graceful: true, timeout: gracefulStopTimeoutMs }).catch(() => undefined);
    }
    if (deps.flushCaches) {
      await deps.flushCaches().catch((err) => {
        logger.warn("[worker] Final cache flush failed during shutdown.", extractErrorInfo(err));
      });
    }
    if (deps.closeCache) {
      await deps.closeCache().catch((err) => {
        logger.warn("[worker] Redis client shutdown failed.", extractErrorInfo(err));
      });
    }
    await deps.closePool();
  }

  return { exitCode, bossRestarts: totalRestarts };
}
