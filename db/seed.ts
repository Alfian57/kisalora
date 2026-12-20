import { plansCatalog } from "@/modules/plans/catalog";
import { connectDatabase } from "./connect";
import { plans } from "./schema";
import { getSeedAccountPasswords, seedAccounts } from "./seed-accounts";

const seedPasswords = await getSeedAccountPasswords();
const { db, pool } = connectDatabase(1);
try {
  await db.insert(plans).values([...plansCatalog]).onConflictDoNothing({
    target: [plans.code, plans.version],
  });
  console.log("Versioned plan catalog seeded.");
  await seedAccounts(db, seedPasswords, { replaceLegacy: process.argv.includes("--replace-legacy") });
  console.log("Verified seed accounts are ready. Change their temporary passwords after first sign-in.");
} finally {
  await pool.end();
}
