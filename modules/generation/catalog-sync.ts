import { and, eq, notInArray } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { generationModelCatalog, type PriceDriftStatus } from "@/db/schema";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import {
  allModelCodes,
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  modelRegistry,
  modelRegistryByCode,
} from "./model-registry";

export function evaluatePriceDrift(
  credits: number,
  unitPriceMicroUsd: number,
): PriceDriftStatus {
  const perCredit = credits > 0 ? unitPriceMicroUsd / credits : Number.POSITIVE_INFINITY;
  if (perCredit > MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT) return "exceeded";
  if (perCredit > MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT * 0.9) return "warning";
  return "ok";
}

/**
 * Synchronizes `generation_model_catalog` across all 4 active providers
 * (ElevenLabs Creator, Google Vertex AI, Alibaba Cloud Model Studio, NexaBot) while
 * respecting admin overrides and deactivating retired/removed model codes cleanly.
 */
export async function syncProviderModelCatalog(db: Database, now = new Date()) {
  let syncedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let driftAlertCount = 0;

  // Deactivate any legacy/retired models no longer in the verified 4-provider registry.
  await db
    .update(generationModelCatalog)
    .set({ active: false, enabled: false })
    .where(
      and(
        eq(generationModelCatalog.active, true),
        notInArray(generationModelCatalog.code, allModelCodes),
      ),
    );

  for (const entry of modelRegistry) {
    const [existing] = await db
      .select()
      .from(generationModelCatalog)
      .where(and(eq(generationModelCatalog.code, entry.code), eq(generationModelCatalog.active, true)))
      .limit(1);

    if (existing?.capabilities?.syncSource === "admin_override") {
      skippedCount += 1;
      continue;
    }

    const drift = evaluatePriceDrift(existing?.credits ?? entry.credits, entry.estimatedCostMicroUsd);
    if (drift !== "ok") driftAlertCount += 1;

    if (!existing) {
      await db
        .insert(generationModelCatalog)
        .values({
          code: entry.code,
          version: entry.version,
          active: true,
          enabled: true,
          credits: entry.credits,
          kind: entry.kind,
          displayName: entry.displayName,
          provider: entry.provider,
          endpoint: entry.endpoint,
          tier: entry.tier,
          estimatedCostMicroUsd: entry.estimatedCostMicroUsd,
          syncedUnitPriceMicroUsd: entry.estimatedCostMicroUsd,
          priceDriftStatus: drift,
          lastSyncedAt: now,
          capabilities: { ...entry.capabilities, lastSyncedAt: now.toISOString() },
          sortOrder: entry.sortOrder,
        })
        .onConflictDoNothing();
      syncedCount += 1;
      updatedCount += 1;
      continue;
    }

    const reg = modelRegistryByCode.get(existing.code);
    if (!reg) continue;
    await db
      .update(generationModelCatalog)
      .set({
        provider: reg.provider,
        endpoint: reg.endpoint,
        displayName: reg.displayName,
        tier: reg.tier,
        credits: reg.credits,
        estimatedCostMicroUsd: reg.estimatedCostMicroUsd,
        syncedUnitPriceMicroUsd: reg.estimatedCostMicroUsd,
        priceDriftStatus: drift,
        lastSyncedAt: now,
        capabilities: {
          ...reg.capabilities,
          lastSyncedAt: now.toISOString(),
        },
        sortOrder: reg.sortOrder,
      })
      .where(eq(generationModelCatalog.id, existing.id));
    syncedCount += 1;
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    await invalidateCacheTags([CacheTag.aiModels]);
  }

  return {
    syncedCount,
    updatedCount,
    driftAlertCount,
    skippedCount,
    syncedAt: now.toISOString(),
  };
}
