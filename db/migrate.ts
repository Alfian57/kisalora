import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connectDatabase } from "./connect";

const { pool } = connectDatabase(1);
try {
  const client = await pool.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [382_414_033],
    );
    if (!result.rows[0]?.locked) {
      throw new Error("Another migration is already running.");
    }
    await migrate(drizzle(client), { migrationsFolder: "./db/migrations" });
    console.log("Database migrations applied.");
  } finally {
    client.release(true);
  }
} finally {
  await pool.end();
}
