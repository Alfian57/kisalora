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
  const seeded = await seedAccounts(db, seedPasswords, { replaceLegacy: process.argv.includes("--replace-legacy") });
  console.log("Verified seed accounts are ready. Change their temporary passwords after first sign-in.");
  if (process.env.NODE_ENV !== "production") {
    const { seedWelcomeSampleProject } = await import("@/modules/universe/sample-seed");
    for (const account of seeded) {
      if (account.role !== "user") continue;
      const sampleId = await seedWelcomeSampleProject(db, account.id, account.locale, {
        allowMustChangePassword: true,
      });
      if (sampleId) {
        console.log(`Sample project seeded for ${account.email} (${sampleId}).`);
      }
    }
  }
} finally {
  await pool.end();
}
