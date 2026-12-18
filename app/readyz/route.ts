import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDatabase } from "@/db/client";
import { getAuthConfig, getStorageRoot } from "@/lib/config";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  await connection();

  try {
    getAuthConfig();
    const [result] = await Promise.all([
      getDatabase().execute(sql`SELECT 1 FROM plans LIMIT 1`),
      access(getStorageRoot(), constants.R_OK | constants.W_OK | constants.X_OK),
    ]);
    if (result.rows.length === 0) {
      return Response.json({ status: "unavailable" }, { status: 503, headers });
    }
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
