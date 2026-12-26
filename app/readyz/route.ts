import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDatabase } from "@/db/client";
import { getAuthConfig } from "@/lib/config";
import { getAssetStorage } from "@/modules/asset/storage-adapter";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  await connection();

  try {
    getAuthConfig();
    const [result] = await Promise.all([
      getDatabase().execute(sql`SELECT 1 FROM plans LIMIT 1`),
      getAssetStorage().checkHealth(),
    ]);
    if (result.rows.length === 0) {
      return Response.json({ status: "unavailable" }, { status: 503, headers });
    }
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
