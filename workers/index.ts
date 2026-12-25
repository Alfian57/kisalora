import { setTimeout as sleep } from "node:timers/promises";
import { connectDatabase } from "@/db/connect";
import { systemHeartbeats } from "@/db/schema";
import { generationAvailable, getDatabaseUrl } from "@/lib/config";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import {
  dispatchGeneration,
  recoverGeneration,
  startGenerationWorker,
} from "@/modules/generation/worker";
import { processNextRender } from "@/modules/render/worker";

if (!generationAvailable()) {
  throw new Error(
    "Set AI_PROVIDER_MODE to mock or fal before starting the generation worker.",
  );
}

const maxBossRestarts = 5;
const heartbeatIntervalMs = 5_000;

function extractErrorInfo(error: unknown): { code?: string; message: string } {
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

function isMissingPgBossRelation(error: unknown): boolean {
  const { code, message } = extractErrorInfo(error);
  if (code === "42P01" || code === "3F000") return true;
  return /pgboss/i.test(message) && /does not exist/i.test(message);
}

const { db, pool } = connectDatabase(6);
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());

let bossHealthy = false;
let bossNeedsRestart = false;
let bossRestarts = 0;

function markFatalBossError(error: unknown) {
  const info = extractErrorInfo(error);
  console.error("[generation] Fatal pg-boss schema error detected.", info);
  bossHealthy = false;
  bossNeedsRestart = true;
}

async function runHeartbeatLoop() {
  while (!stop.signal.aborted) {
    try {
      if (bossHealthy && !bossNeedsRestart) {
        const lastSeenAt = new Date();
        await db
          .insert(systemHeartbeats)
          .values({ process: "worker", lastSeenAt })
          .onConflictDoUpdate({
            target: systemHeartbeats.process,
            set: { lastSeenAt },
          });
      }
    } catch (error) {
      console.error("[worker] Heartbeat write failed.", extractErrorInfo(error));
    }
    await sleep(heartbeatIntervalMs, undefined, { signal: stop.signal }).catch(
      () => undefined,
    );
  }
}

async function runRenderLoop() {
  while (!stop.signal.aborted) {
    try {
      if (await isMaintenanceEnabled()) {
        await sleep(1_000, undefined, { signal: stop.signal }).catch(
          () => undefined,
        );
        continue;
      }
      const processed = await processNextRender(db);
      if (!processed) {
        await sleep(1_000, undefined, { signal: stop.signal }).catch(
          () => undefined,
        );
      }
    } catch (error) {
      console.error("[render] Render loop will retry.", extractErrorInfo(error));
      await sleep(2_000, undefined, { signal: stop.signal }).catch(
        () => undefined,
      );
    }
  }
}

let boss = await startGenerationWorker(
  db,
  getDatabaseUrl(),
  markFatalBossError,
);
bossHealthy = true;
console.log("[generation] Media generation worker ready.");

const heartbeatTask = runHeartbeatLoop();
const renderTask = runRenderLoop();

try {
  while (!stop.signal.aborted) {
    if (bossNeedsRestart) {
      bossHealthy = false;
      bossRestarts += 1;
      if (bossRestarts > maxBossRestarts) {
        console.error(
          "[generation] Exceeded maximum pg-boss restart attempts; exiting for supervisor restart.",
        );
        process.exitCode = 1;
        stop.abort();
        break;
      }
      const backoffMs = Math.min(30_000, 1_000 * 2 ** (bossRestarts - 1));
      console.warn("[generation] Re-bootstrapping pg-boss worker.", {
        attempt: bossRestarts,
        backoffMs,
      });
      await boss.stop({ graceful: false }).catch(() => undefined);
      await sleep(backoffMs, undefined, { signal: stop.signal }).catch(
        () => undefined,
      );
      if (stop.signal.aborted) break;
      try {
        boss = await startGenerationWorker(
          db,
          getDatabaseUrl(),
          markFatalBossError,
        );
        bossNeedsRestart = false;
        bossHealthy = true;
        bossRestarts = 0;
        console.log("[generation] pg-boss worker re-initialized.");
      } catch (error) {
        console.error(
          "[generation] pg-boss re-initialization failed.",
          extractErrorInfo(error),
        );
        continue;
      }
    }

    try {
      if (await isMaintenanceEnabled()) {
        await sleep(1_000, undefined, { signal: stop.signal }).catch(
          () => undefined,
        );
        continue;
      }
      await recoverGeneration(db);
      await dispatchGeneration(db, boss);
    } catch (error) {
      if (isMissingPgBossRelation(error)) {
        markFatalBossError(error);
      } else {
        console.error(
          "[generation] Queue dispatch will retry.",
          extractErrorInfo(error),
        );
      }
    }
    await sleep(1_000, undefined, { signal: stop.signal }).catch(
      () => undefined,
    );
  }
} finally {
  bossHealthy = false;
  await Promise.allSettled([heartbeatTask, renderTask]);
  await boss.stop({ graceful: true, timeout: 45 * 60_000 }).catch(() => undefined);
  await pool.end();
}
