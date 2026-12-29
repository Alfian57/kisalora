import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDatabase } from "@/db/client";
import { pingRedis } from "@/lib/cache/redis";
import { getAuthConfig, getCacheConfig } from "@/lib/config";
import { getAssetStorage } from "@/modules/asset/storage-adapter";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  await connection();

  try {
    getAuthConfig();
    const cacheConfig = getCacheConfig();
    const [result, , redisHealth] = await Promise.all([
      getDatabase().execute(sql`SELECT 1 FROM plans LIMIT 1`),
      getAssetStorage().checkHealth(),
      pingRedis(),
    ]);
    if (result.rows.length === 0) {
      return Response.json({ status: "unavailable" }, { status: 503, headers });
    }

    let cacheStatus: "disabled" | "up" | "degraded" | "down" = "disabled";
    if (cacheConfig.backend === "redis" && cacheConfig.url) {
      if (redisHealth.ok) {
        cacheStatus = "up";
      } else if (cacheConfig.required) {
        return Response.json({ status: "unavailable", cache: "down" }, { status: 503, headers });
      } else {
        cacheStatus = "degraded";
      }
    }

    return Response.json({ status: "ready", cache: cacheStatus }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
