import { sql } from "drizzle-orm";
import { connectDatabase } from "@/db/connect";
import { systemHeartbeats } from "@/db/schema";
import {
  generationAvailable,
  getDatabaseUrl,
  getGenerationProviderMode,
  getPaymentProviderMode,
  paymentAvailable,
} from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { flushBufferedPortfolioViews } from "@/lib/cache/portfolio-views";
import { closeRedis } from "@/lib/cache/redis";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import { runStorageHousekeeping } from "@/modules/asset/housekeeping";
import { reconcileDodoBilling } from "@/modules/billing/reconciliation";
import { processAnnualCreditDrips } from "@/modules/billing/service";
import { processDueCreditResetSchedules } from "@/modules/credit/reset-scheduler";
import { processNextExportJob } from "@/modules/export/jobs";
import { syncProviderModelCatalog } from "@/modules/generation/catalog-sync";
import { pruneOldAiProviderLogs } from "@/modules/generation/providers/usage-logger";
import {
  dispatchGeneration,
  recoverGeneration,
  startGenerationWorker,
} from "@/modules/generation/worker";
import { processMaturedReferrals } from "@/modules/referral/service";
import { processNextRender } from "@/modules/render/worker";
import { runWorkerRuntime } from "./runtime";

const log = createLogger("worker");

const { db, pool } = connectDatabase(6);
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());

const workerConsoleLogger = {
  log: (message: unknown, meta?: unknown) =>
    log.info(String(message), typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>) : undefined),
  warn: (message: unknown, meta?: unknown) =>
    log.warn(String(message), typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>) : undefined),
  error: (message: unknown, meta?: unknown) =>
    log.error(String(message), typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>) : undefined),
};

const result = await runWorkerRuntime({
  startBoss: async (onFatalError) => {
    if (!generationAvailable()) return null;
    return startGenerationWorker(db, getDatabaseUrl(), onFatalError);
  },
  writeHeartbeat: async () => {
    const lastSeenAt = new Date();
    await db
      .insert(systemHeartbeats)
      .values({ process: "worker", lastSeenAt })
      .onConflictDoUpdate({
        target: systemHeartbeats.process,
        set: { lastSeenAt },
      });
  },
  isMaintenance: isMaintenanceEnabled,
  recover: () => recoverGeneration(db),
  dispatch: (boss) => dispatchGeneration(db, boss),
  processRender: () => processNextRender(db),
  processExport: () => processNextExportJob(db),
  pruneRateLimits: async () => {
    const cutoff = Date.now() - 24 * 3_600_000;
    const pruned = await db.execute(sql`DELETE FROM rate_limits WHERE last_request < ${cutoff}`);
    return pruned.rowCount ?? 0;
  },
  runCreditResetSchedules: () => processDueCreditResetSchedules(db),
  flushCaches: () => flushBufferedPortfolioViews(db),
  runPeriodicBillingAndSync: async () => {
    try {
      await processAnnualCreditDrips(db);
    } catch (err) {
      log.error("Periodic annual credit drip failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      await processMaturedReferrals(db);
    } catch (err) {
      log.error("Periodic referral maturation failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const paymentMode = getPaymentProviderMode();
    if (paymentAvailable() && (paymentMode === "test" || paymentMode === "live")) {
      try {
        await reconcileDodoBilling(db);
      } catch (err) {
        log.error("Periodic Dodo billing reconciliation failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (getGenerationProviderMode() === "live") {
      try {
        await syncProviderModelCatalog(db);
      } catch (err) {
        log.error("Periodic provider model catalog sync failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    try {
      await runStorageHousekeeping(db);
    } catch (err) {
      log.error("Periodic storage housekeeping failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      const prunedLogs = await pruneOldAiProviderLogs(db);
      if (prunedLogs > 0) {
        log.info("Pruned expired AI provider logs", { deletedCount: prunedLogs });
      }
    } catch (err) {
      log.error("Periodic AI provider log pruning failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },
  closeCache: () => closeRedis(),
  closePool: () => pool.end(),
  stopSignal: stop.signal,
  logger: workerConsoleLogger,
});

if (result.exitCode !== 0) {
  process.exitCode = result.exitCode;
}
