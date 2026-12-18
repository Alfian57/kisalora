import { plansCatalog } from "@/modules/plans/catalog";
import { connectDatabase } from "./connect";
import { plans } from "./schema";

const { db, pool } = connectDatabase(1);
try {
  await db.insert(plans).values([...plansCatalog]).onConflictDoNothing({
    target: [plans.code, plans.version],
  });
  console.log("Versioned plan catalog seeded.");
} finally {
  await pool.end();
}
