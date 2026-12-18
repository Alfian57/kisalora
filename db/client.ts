import "server-only";
import { connectDatabase } from "./connect";

let database: ReturnType<typeof connectDatabase> | undefined;

export function getDatabase() {
  database ??= connectDatabase();
  return database.db;
}
