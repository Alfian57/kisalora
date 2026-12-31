import { asc, eq } from "drizzle-orm";
import type { Database, Transaction } from "@/db/connect";
import { generationModelCatalog } from "@/db/schema";
import { cachedRead } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import type { ModelCapabilities } from "./model-registry";

export type CachedModelCatalogRow = {
  id: string;
  code: string;
  version: number;
  active: boolean;
  enabled: boolean;
  credits: number;
  kind: string;
  displayName: string;
  provider: string;
  endpoint: string;
  tier: string;
  estimatedCostMicroUsd: number;
  capabilities: ModelCapabilities | null;
  sortOrder: number;
};

/**
 * Shared Redis-cached list of all active rows in `generation_model_catalog`.
 * Filters (`enabled`, `kind`, provider availability) are evaluated in memory on the tiny (~25 row) array
 * so all callers share one ultra-high-hit-rate cache entry.
 */
export async function listCachedActiveModelRows(db: Database | Transaction): Promise<CachedModelCatalogRow[]> {
  return cachedRead({
    namespace: "ai-models",
    key: "active-rows",
    tags: [CacheTag.aiModels],
    ttlSeconds: 300,
    staleSeconds: 120,
    l1TtlSeconds: 10,
    loader: async () => {
      const rows = await db
        .select({
          id: generationModelCatalog.id,
          code: generationModelCatalog.code,
          version: generationModelCatalog.version,
          active: generationModelCatalog.active,
          enabled: generationModelCatalog.enabled,
          credits: generationModelCatalog.credits,
          kind: generationModelCatalog.kind,
          displayName: generationModelCatalog.displayName,
          provider: generationModelCatalog.provider,
          endpoint: generationModelCatalog.endpoint,
          tier: generationModelCatalog.tier,
          estimatedCostMicroUsd: generationModelCatalog.estimatedCostMicroUsd,
          capabilities: generationModelCatalog.capabilities,
          sortOrder: generationModelCatalog.sortOrder,
        })
        .from(generationModelCatalog)
        .where(eq(generationModelCatalog.active, true))
        .orderBy(asc(generationModelCatalog.sortOrder), asc(generationModelCatalog.code));
      return rows;
    },
  });
}

export async function listCachedEnabledModelRows(db: Database | Transaction): Promise<CachedModelCatalogRow[]> {
  const all = await listCachedActiveModelRows(db);
  return all.filter((row) => row.enabled);
}
