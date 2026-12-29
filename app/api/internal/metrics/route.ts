import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { count, eq, isNull, sql } from "drizzle-orm";
import { connection } from "next/server";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import {
  appSettings,
  billingReviews,
  creditGrants,
  creditLedger,
  creditReservations,
  exportJobs,
  generationJobs,
  paymentWebhookFailures,
  renderJobs,
  systemHeartbeats,
} from "@/db/schema";
import { getAuthConfig, getMetricsScrapeToken } from "@/lib/config";
import { cacheGetRaw, cacheSetRaw } from "@/lib/cache/cache-service";
import { snapshotCacheMetrics } from "@/lib/cache/metrics";
import { getCacheConfigSafe, getRedisCircuitSnapshot, isRedisBackendActive, pingRedis } from "@/lib/cache/redis";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import { STORAGE_HEALTH_SETTING_KEY } from "@/modules/asset/housekeeping";
import { getAssetStorage } from "@/modules/asset/storage-adapter";

const backupStatusSchema = z.object({
  status: z.enum(["running", "succeeded", "failed"]),
  startedAtUtc: z.iso.datetime().optional(),
  completedAtUtc: z.iso.datetime().optional(),
});

const CACHE_TTL_MS = 10_000;
let cachedPayload: { body: string; expiresAt: number } | null = null;

export function resetMetricsCacheForTests() {
  cachedPayload = null;
}

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function constantTimeBearerMatch(header: string | null, expectedToken: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const supplied = header.slice("Bearer ".length).trim();
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readBackupMetrics(): Promise<{
  statusNum: number;
  lastSuccessEpoch: number;
}> {
  const dir = process.env.KISALORA_OPERATIONS_DIR?.trim()
    ? process.env.KISALORA_OPERATIONS_DIR.trim().replace(/\/$/, "")
    : "/run/kisalora-ops";
  try {
    const raw = JSON.parse(await readFile(`${dir}/backup.status`, "utf8")) as unknown;
    const parsed = backupStatusSchema.safeParse(raw);
    if (!parsed.success) return { statusNum: -1, lastSuccessEpoch: 0 };
    const statusNum = parsed.data.status === "succeeded" ? 1 : parsed.data.status === "running" ? 2 : 0;
    const ts = parsed.data.completedAtUtc ?? parsed.data.startedAtUtc;
    const lastSuccessEpoch = parsed.data.status === "succeeded" && ts
      ? Math.floor(new Date(ts).getTime() / 1000)
      : 0;
    return { statusNum, lastSuccessEpoch };
  } catch {
    return { statusNum: -1, lastSuccessEpoch: 0 };
  }
}

async function collectPrometheusText(): Promise<string> {
  const lines: string[] = [];
  const nowSec = Math.floor(Date.now() / 1000);

  lines.push("# HELP kisalora_up Whether the Kisalora web process is up.");
  lines.push("# TYPE kisalora_up gauge");
  lines.push("kisalora_up 1");

  let ready = 0;
  let storageHealthOk = 0;
  let maintenanceActive = 0;
  let workerHeartbeatAge = -1;
  let openBillingReviews = 0;
  let webhookFailures = 0;
  let creditInvariantOk = 1;
  const genCounts: Array<{ status: string; total: number }> = [];
  const renderCounts: Array<{ status: string; total: number }> = [];
  const exportCounts: Array<{ status: string; total: number }> = [];
  const pgbossCounts: Array<{ queue: string; state: string; total: number }> = [];

  try {
    maintenanceActive = (await isMaintenanceEnabled()) ? 1 : 0;
  } catch {
    maintenanceActive = 1;
  }

  try {
    getAuthConfig();
    const db = getDatabase();
    const [plansCheck, storageCheck] = await Promise.allSettled([
      db.execute(sql`SELECT 1 FROM plans LIMIT 1`),
      getAssetStorage().checkHealth(),
    ]);
    const plansOk = plansCheck.status === "fulfilled" && plansCheck.value.rows.length > 0;
    storageHealthOk = storageCheck.status === "fulfilled" ? 1 : 0;
    ready = plansOk && storageHealthOk === 1 ? 1 : 0;

    const [
      hbRows,
      genRows,
      renderRows,
      exportRows,
      reviewRows,
      webhookFailureRows,
      invariantRows,
      housekeepingRows,
    ] = await Promise.all([
      db.select({ lastSeenAt: systemHeartbeats.lastSeenAt })
        .from(systemHeartbeats)
        .where(eq(systemHeartbeats.process, "worker"))
        .limit(1),
      db.select({ status: generationJobs.status, total: count() })
        .from(generationJobs)
        .groupBy(generationJobs.status),
      db.select({ status: renderJobs.status, total: count() })
        .from(renderJobs)
        .groupBy(renderJobs.status),
      db.select({ status: exportJobs.status, total: count() })
        .from(exportJobs)
        .groupBy(exportJobs.status),
      db.select({ total: count() })
        .from(billingReviews)
        .where(isNull(billingReviews.resolvedAt)),
      db.select({ total: count() }).from(paymentWebhookFailures),
      db.execute(sql`
        SELECT
          (SELECT COALESCE(SUM(total), 0)::bigint FROM ${creditReservations} WHERE state = 'RESERVED') AS reserved_jobs,
          (SELECT COALESCE(SUM(reserved_delta), 0)::bigint FROM ${creditLedger}) AS ledger_reserved,
          (SELECT COUNT(*)::int FROM (
            SELECT g.id
            FROM ${creditGrants} g
            LEFT JOIN ${creditLedger} l ON l.grant_id = g.id
            GROUP BY g.id
            HAVING COALESCE(SUM(l.available_delta), 0) < 0 OR COALESCE(SUM(l.reserved_delta), 0) < 0
          ) bad) AS negative_grants
      `),
      db.select({ value: appSettings.value })
        .from(appSettings)
        .where(eq(appSettings.key, STORAGE_HEALTH_SETTING_KEY))
        .limit(1),
    ]);

    if (hbRows[0]?.lastSeenAt) {
      workerHeartbeatAge = Math.max(0, nowSec - Math.floor(hbRows[0].lastSeenAt.getTime() / 1000));
    }
    for (const row of genRows) genCounts.push({ status: String(row.status), total: Number(row.total) });
    for (const row of renderRows) renderCounts.push({ status: String(row.status), total: Number(row.total) });
    for (const row of exportRows) exportCounts.push({ status: String(row.status), total: Number(row.total) });
    openBillingReviews = Number(reviewRows[0]?.total ?? 0);
    webhookFailures = Number(webhookFailureRows[0]?.total ?? 0);

    const inv = invariantRows.rows[0] as
      | { reserved_jobs?: string | number; ledger_reserved?: string | number; negative_grants?: string | number }
      | undefined;
    if (inv) {
      const reservedMatch = Number(inv.reserved_jobs ?? 0) === Number(inv.ledger_reserved ?? 0);
      const noNegative = Number(inv.negative_grants ?? 0) === 0;
      creditInvariantOk = reservedMatch && noNegative ? 1 : 0;
    }

    // If housekeeping recorded missing assets, reflect in storage health metric as degraded if storage check passed
    const hk = housekeepingRows[0]?.value as { missingAssets?: unknown } | undefined;
    if (hk && typeof hk.missingAssets === "number" && hk.missingAssets > 0) {
      storageHealthOk = 0;
    }

    try {
      const pgbossResult = await db.execute(sql`
        SELECT name AS queue, state, COUNT(*)::int AS total
        FROM pgboss.job
        WHERE state IN ('created', 'retry', 'active', 'failed')
        GROUP BY name, state
      `);
      for (const row of pgbossResult.rows as Array<{ queue?: unknown; state?: unknown; total?: unknown }>) {
        pgbossCounts.push({
          queue: String(row.queue ?? "unknown"),
          state: String(row.state ?? "unknown"),
          total: Number(row.total ?? 0),
        });
      }
    } catch {
      // pgboss schema is created on first worker boot when AI/payment is enabled
    }
  } catch {
    ready = 0;
  }

  const [backup, redisHealth] = await Promise.all([readBackupMetrics(), pingRedis()]);
  const cacheCfg = getCacheConfigSafe();
  if (cacheCfg.backend === "redis" && cacheCfg.url && cacheCfg.required && !redisHealth.ok) {
    ready = 0;
  }

  lines.push("# HELP kisalora_ready Whether Kisalora readiness checks pass (1=ready, 0=unavailable).");
  lines.push("# TYPE kisalora_ready gauge");
  lines.push(`kisalora_ready ${ready}`);

  lines.push("# HELP kisalora_redis_up Whether the Redis cache connection is healthy (1=up, 0=down/disabled).");
  lines.push("# TYPE kisalora_redis_up gauge");
  lines.push(`kisalora_redis_up ${redisHealth.ok ? 1 : 0}`);

  if (redisHealth.memory) {
    lines.push("# HELP kisalora_redis_used_memory_bytes Redis reported used_memory in bytes.");
    lines.push("# TYPE kisalora_redis_used_memory_bytes gauge");
    lines.push(`kisalora_redis_used_memory_bytes ${redisHealth.memory.usedBytes}`);

    lines.push("# HELP kisalora_redis_maxmemory_bytes Redis configured maxmemory limit in bytes.");
    lines.push("# TYPE kisalora_redis_maxmemory_bytes gauge");
    lines.push(`kisalora_redis_maxmemory_bytes ${redisHealth.memory.maxBytes}`);
  }

  lines.push("# HELP kisalora_storage_health_ok Whether the configured asset storage backend is healthy (1=ok, 0=error).");
  lines.push("# TYPE kisalora_storage_health_ok gauge");
  lines.push(`kisalora_storage_health_ok ${storageHealthOk}`);

  lines.push("# HELP kisalora_maintenance_gate_active Whether the write maintenance gate is closed (1=active, 0=open).");
  lines.push("# TYPE kisalora_maintenance_gate_active gauge");
  lines.push(`kisalora_maintenance_gate_active ${maintenanceActive}`);

  lines.push("# HELP kisalora_worker_heartbeat_age_seconds Seconds since the last worker heartbeat (-1 if never seen).");
  lines.push("# TYPE kisalora_worker_heartbeat_age_seconds gauge");
  lines.push(`kisalora_worker_heartbeat_age_seconds ${workerHeartbeatAge}`);

  lines.push("# HELP kisalora_credit_invariant_ok Whether credit ledger and reservation invariants hold (1=ok, 0=broken).");
  lines.push("# TYPE kisalora_credit_invariant_ok gauge");
  lines.push(`kisalora_credit_invariant_ok ${creditInvariantOk}`);

  lines.push("# HELP kisalora_billing_reconciliation_pending_total Count of unresolved billing review items.");
  lines.push("# TYPE kisalora_billing_reconciliation_pending_total gauge");
  lines.push(`kisalora_billing_reconciliation_pending_total ${openBillingReviews}`);

  lines.push("# HELP kisalora_payment_webhook_failures_total Total recorded payment webhook failures.");
  lines.push("# TYPE kisalora_payment_webhook_failures_total gauge");
  lines.push(`kisalora_payment_webhook_failures_total ${webhookFailures}`);

  lines.push("# HELP kisalora_backup_last_status Status of latest backup run (1=succeeded, 2=running, 0=failed, -1=unknown).");
  lines.push("# TYPE kisalora_backup_last_status gauge");
  lines.push(`kisalora_backup_last_status ${backup.statusNum}`);

  lines.push("# HELP kisalora_backup_last_success_timestamp_seconds Unix timestamp of last successful coherent backup.");
  lines.push("# TYPE kisalora_backup_last_success_timestamp_seconds gauge");
  lines.push(`kisalora_backup_last_success_timestamp_seconds ${backup.lastSuccessEpoch}`);

  lines.push("# HELP kisalora_generation_jobs Count of generation jobs by status.");
  lines.push("# TYPE kisalora_generation_jobs gauge");
  for (const item of genCounts) {
    lines.push(`kisalora_generation_jobs{status="${escapeLabelValue(item.status)}"} ${item.total}`);
  }

  lines.push("# HELP kisalora_render_jobs Count of video render jobs by status.");
  lines.push("# TYPE kisalora_render_jobs gauge");
  for (const item of renderCounts) {
    lines.push(`kisalora_render_jobs{status="${escapeLabelValue(item.status)}"} ${item.total}`);
  }

  lines.push("# HELP kisalora_export_jobs Count of async ZIP export jobs by status.");
  lines.push("# TYPE kisalora_export_jobs gauge");
  for (const item of exportCounts) {
    lines.push(`kisalora_export_jobs{status="${escapeLabelValue(item.status)}"} ${item.total}`);
  }

  lines.push("# HELP kisalora_pgboss_jobs Count of pg-boss queue jobs by queue and state.");
  lines.push("# TYPE kisalora_pgboss_jobs gauge");
  for (const item of pgbossCounts) {
    lines.push(
      `kisalora_pgboss_jobs{queue="${escapeLabelValue(item.queue)}",state="${escapeLabelValue(item.state)}"} ${item.total}`,
    );
  }

  return `${lines.join("\n")}\n`;
}

export async function GET(request: Request) {
  await connection();

  const expectedToken = getMetricsScrapeToken();
  if (!expectedToken) {
    return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (!constantTimeBearerMatch(request.headers.get("authorization"), expectedToken)) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" },
    });
  }

  const now = Date.now();
  if (!cachedPayload || cachedPayload.expiresAt <= now) {
    let sharedBody: string | null = null;
    if (isRedisBackendActive()) {
      sharedBody = await cacheGetRaw("ops", "metrics");
    }
    if (sharedBody !== null) {
      cachedPayload = {
        body: sharedBody,
        expiresAt: now + CACHE_TTL_MS,
      };
    } else {
      const freshBody = await collectPrometheusText();
      cachedPayload = {
        body: freshBody,
        expiresAt: now + CACHE_TTL_MS,
      };
      if (isRedisBackendActive()) {
        await cacheSetRaw("ops", "metrics", freshBody, Math.ceil(CACHE_TTL_MS / 1_000));
      }
    }
  }

  // Append process-local counters fresh per scrape so shared Redis caching never corrupts Prometheus rate().
  const redisCircuitLocal = getRedisCircuitSnapshot();
  const cacheMetricsLocal = snapshotCacheMetrics();
  const localLines = [
    "# HELP kisalora_redis_circuit_open Whether the Redis fail-open circuit breaker is currently open (1=open, 0=closed/half_open).",
    "# TYPE kisalora_redis_circuit_open gauge",
    `kisalora_redis_circuit_open ${redisCircuitLocal.state === "open" ? 1 : 0}`,
    "# HELP kisalora_cache_requests_total Process-local cache outcomes by namespace and outcome.",
    "# TYPE kisalora_cache_requests_total counter",
    ...cacheMetricsLocal.outcomes.map(
      (item) => `kisalora_cache_requests_total{namespace="${escapeLabelValue(item.namespace)}",outcome="${escapeLabelValue(item.outcome)}"} ${item.count}`,
    ),
    "# HELP kisalora_cache_invalidations_total Process-local cache tag invalidations by normalized tag.",
    "# TYPE kisalora_cache_invalidations_total counter",
    ...cacheMetricsLocal.invalidations.map(
      (item) => `kisalora_cache_invalidations_total{tag="${escapeLabelValue(item.tag)}"} ${item.count}`,
    ),
  ];

  return new Response(`${cachedPayload.body}${localLines.join("\n")}\n`, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
