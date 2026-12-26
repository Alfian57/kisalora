import { sql } from "drizzle-orm";
import { connectDatabase } from "@/db/connect";
import { systemHeartbeats } from "@/db/schema";
import { generationAvailable, getDatabaseUrl, getGenerationProviderMode } from "@/lib/config";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import { processAnnualCreditDrips } from "@/modules/billing/service";
import { syncFalModelCatalog } from "@/modules/generation/fal-sync";
import {
  dispatchGeneration,
  recoverGeneration,
  startGenerationWorker,
} from "@/modules/generation/worker";
import { processMaturedReferrals } from "@/modules/referral/service";
import { processNextRender } from "@/modules/render/worker";
import { runWorkerRuntime } from "./runtime";

if (!generationAvailable()) {
  throw new Error(
    "Set AI_PROVIDER_MODE to mock or fal before starting the generation worker.",
  );
}

const { db, pool } = connectDatabase(6);
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());

const result = await runWorkerRuntime({
  startBoss: (onFatalError) => startGenerationWorker(db, getDatabaseUrl(), onFatalError),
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
  pruneRateLimits: async () => {
    const cutoff = Date.now() - 24 * 3_600_000;
    const result = await db.execute(sql`DELETE FROM rate_limits WHERE last_request < ${cutoff}`);
    return result.rowCount ?? 0;
  },
  runPeriodicBillingAndSync: async () => {
    await processAnnualCreditDrips(db);
    await processMaturedReferrals(db);
    if (getGenerationProviderMode() === "fal") {
      await syncFalModelCatalog(db);
    }
  },
  closePool: () => pool.end(),
  stopSignal: stop.signal,
});

if (result.exitCode !== 0) {
  process.exitCode = result.exitCode;
}
