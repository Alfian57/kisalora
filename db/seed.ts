import { modelRegistry } from "@/modules/generation/model-registry";
import { topUpCodes, topUps } from "@/modules/billing/contracts";
import { permanentVoucherSeed } from "@/modules/billing/voucher-seed";
import { plansCatalog } from "@/modules/plans/catalog";
import { DEFAULT_SUPPORT_CHAT_SETTING, SUPPORT_CHAT_SETTING_KEY } from "@/modules/support/settings-contract";
import { connectDatabase } from "./connect";
import { appSettings, creditTopupPacks, generationModelCatalog, plans, vouchers } from "./schema";
import { getSeedAccountPasswords, seedAccounts } from "./seed-accounts";

const seedPasswords = await getSeedAccountPasswords();
const { db, pool } = connectDatabase(1);
try {
  await db.insert(plans).values([...plansCatalog]).onConflictDoNothing({
    target: [plans.code, plans.version],
  });
  console.log("Versioned plan catalog seeded.");

  for (const model of modelRegistry) {
    await db
      .insert(generationModelCatalog)
      .values({
        code: model.code,
        version: model.version,
        active: true,
        enabled: true,
        credits: model.credits,
        kind: model.kind,
        displayName: model.displayName,
        provider: model.provider,
        endpoint: model.endpoint,
        tier: model.tier,
        estimatedCostMicroUsd: model.estimatedCostMicroUsd,
        capabilities: model.capabilities,
        sortOrder: model.sortOrder,
      })
      .onConflictDoNothing({
        target: [generationModelCatalog.code, generationModelCatalog.version],
      });
  }
  console.log(`Grouped AI model catalog seeded (${modelRegistry.length} models).`);

  await db
    .insert(vouchers)
    .values({ ...permanentVoucherSeed })
    .onConflictDoNothing({ target: vouchers.code });
  console.log(`Permanent profitable voucher seeded (${permanentVoucherSeed.code}).`);

  for (let i = 0; i < topUpCodes.length; i += 1) {
    const code = topUpCodes[i]!;
    const pack = topUps[code];
    await db
      .insert(creditTopupPacks)
      .values({
        code,
        name: pack.name,
        credits: pack.credits,
        priceCents: pack.priceCents,
        currency: "USD",
        active: true,
        sortOrder: (i + 1) * 10,
      })
      .onConflictDoNothing({ target: creditTopupPacks.code });
  }
  console.log(`Credit top-up packs seeded (${topUpCodes.length} packs).`);

  await db
    .insert(appSettings)
    .values({
      key: SUPPORT_CHAT_SETTING_KEY,
      value: { ...DEFAULT_SUPPORT_CHAT_SETTING },
    })
    .onConflictDoNothing({ target: appSettings.key });
  console.log("Default support chat model setting seeded.");

  const seeded = await seedAccounts(db, seedPasswords);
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
