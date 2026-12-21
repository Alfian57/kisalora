import { setTimeout as sleep } from "node:timers/promises";
import { connectDatabase } from "@/db/connect";
import { systemHeartbeats } from "@/db/schema";
import { generationAvailable, getDatabaseUrl } from "@/lib/config";
import { dispatchGeneration, recoverGeneration, startGenerationWorker } from "@/modules/generation/worker";
import { processNextRender } from "@/modules/render/worker";
import { isMaintenanceEnabled } from "@/lib/maintenance";

if (!generationAvailable()) throw new Error("Set AI_PROVIDER_MODE to mock or fal before starting the generation worker.");

const { db, pool } = connectDatabase(4);
const stop = new AbortController();
process.on("SIGINT", () => stop.abort());
process.on("SIGTERM", () => stop.abort());

try {
  const boss = await startGenerationWorker(db, getDatabaseUrl());
  try {
    console.log("[generation] Media generation worker ready.");
    let lastHeartbeatAt = 0;
    while (!stop.signal.aborted) {
      try {
        if (Date.now() - lastHeartbeatAt >= 5_000) {
          const lastSeenAt = new Date();
          await db.insert(systemHeartbeats).values({ process: "worker", lastSeenAt })
            .onConflictDoUpdate({ target: systemHeartbeats.process, set: { lastSeenAt } });
          lastHeartbeatAt = Date.now();
        }
        if (await isMaintenanceEnabled()) {
          await sleep(1000, undefined, { signal: stop.signal }).catch(() => undefined);
          continue;
        }
        await recoverGeneration(db);
        await dispatchGeneration(db, boss);
        await processNextRender(db);
      } catch {
        console.error("[generation] Queue dispatch will retry.");
      }
      await sleep(1000, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  } finally {
    await boss.stop({ graceful: true, timeout: 45 * 60_000 });
  }
} finally {
  await pool.end();
}
