import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getDatabaseUrl } from "@/lib/config";
import * as schema from "./schema";

export function connectDatabase(max = 8, connectionString = getDatabaseUrl()) {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 3000,
    query_timeout: 5000,
    max,
  });
  pool.on("error", () => console.error("[database] An idle connection failed."));
  return { pool, db: drizzle(pool, { schema }) };
}

export type Database = ReturnType<typeof connectDatabase>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
