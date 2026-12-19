import { plansCatalog } from "@/modules/plans/catalog";
import { connectDatabase } from "./connect";
import { plans } from "./schema";
import { getSeedAccountPasswords, seedAccounts } from "./seed-accounts";

const seedPasswords = getSeedAccountPasswords();
const { db, pool } = connectDatabase(1);
try {
  await db.insert(plans).values([...plansCatalog]).onConflictDoNothing({
    target: [plans.code, plans.version],
  });
  console.log("Versioned plan catalog seeded.");
  await seedAccounts(db, seedPasswords);
  console.log("User and admin seed accounts prepared; verify their email addresses before sign-in.");
} finally {
  await pool.end();
}
