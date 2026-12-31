import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { generationModelCatalog } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { invalidateCacheTags } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT, getModelRegistryEntry, type ActiveAiProvider } from "@/modules/generation/model-registry";
import { getProviderAvailabilityMap } from "@/modules/generation/provider-availability";
import { recordConfigAudit } from "./audit";

export const modelUpdateInput = z.strictObject({
  enabled: z.boolean(),
  credits: z.number().int().min(1).max(1_000_000),
  displayName: z.string().trim().min(2).max(80).optional(),
  estimatedCostMicroUsd: z.number().int().min(0).max(100_000_000).optional(),
});

export async function listModelVersions() {
  const db = getDatabase();
  const [rows, availability] = await Promise.all([
    db
      .select()
      .from(generationModelCatalog)
      .orderBy(asc(generationModelCatalog.sortOrder), asc(generationModelCatalog.code), desc(generationModelCatalog.version)),
    getProviderAvailabilityMap(db),
  ]);
  return rows.map((row) => {
    const registry = getModelRegistryEntry(row.code);
    const costMicroUsd = row.estimatedCostMicroUsd || registry?.estimatedCostMicroUsd || 0;
    const costPerCreditMicroUsd = row.credits > 0 ? Math.round(costMicroUsd / row.credits) : 0;
    const provider = (row.provider || registry?.provider || "elevenlabs") as ActiveAiProvider;
    const providerEnabled = availability[provider] !== false;
    return {
      ...row,
      displayName: row.displayName || registry?.displayName || row.code,
      kind: row.kind || registry?.kind || "image",
      provider,
      providerEnabled,
      effectiveEnabled: row.enabled && providerEnabled,
      endpoint: row.endpoint || registry?.endpoint || "",
      tier: row.tier || registry?.tier || "standard",
      estimatedCostMicroUsd: costMicroUsd,
      costPerCreditMicroUsd,
      withinCostCeiling: costPerCreditMicroUsd <= MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
      capabilities: { ...(registry?.capabilities ?? {}), ...(row.capabilities ?? {}) },
    };
  });
}

export async function updateModel(actorId: string, code: string, input: z.infer<typeof modelUpdateInput>) {
  const registry = getModelRegistryEntry(code);
  if (!registry) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
  const db = getDatabase();
  const result = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(generationModelCatalog)
      .where(and(eq(generationModelCatalog.code, code), eq(generationModelCatalog.active, true)))
      .for("update");
    if (!current) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const nextDisplayName = input.displayName ?? (current.displayName || registry.displayName);
    const nextCost = input.estimatedCostMicroUsd ?? (current.estimatedCostMicroUsd || registry.estimatedCostMicroUsd);
    if (
      current.enabled === input.enabled &&
      current.credits === input.credits &&
      current.displayName === nextDisplayName &&
      current.estimatedCostMicroUsd === nextCost
    ) {
      return {
        code: current.code,
        version: current.version,
        enabled: current.enabled,
        credits: current.credits,
        displayName: nextDisplayName,
        estimatedCostMicroUsd: nextCost,
      };
    }
    const version = current.version + 1;
    await tx.update(generationModelCatalog).set({ active: false }).where(eq(generationModelCatalog.id, current.id));
    const [next] = await tx
      .insert(generationModelCatalog)
      .values({
        code: current.code,
        version,
        active: true,
        enabled: input.enabled,
        credits: input.credits,
        kind: current.kind || registry.kind,
        displayName: nextDisplayName,
        provider: current.provider || registry.provider,
        endpoint: current.endpoint || registry.endpoint,
        tier: current.tier || registry.tier,
        estimatedCostMicroUsd: nextCost,
        capabilities: { ...(current.capabilities ?? registry.capabilities), syncSource: "admin_override" },
        sortOrder: current.sortOrder ?? registry.sortOrder,
        updatedBy: actorId,
      })
      .returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "generation_model.version.updated",
      entityType: "generation_model",
      entityId: next!.id,
      summary: `Updated model ${next!.code} to v${version}`,
      before: {
        version: current.version,
        enabled: current.enabled,
        credits: current.credits,
        displayName: current.displayName,
        estimatedCostMicroUsd: current.estimatedCostMicroUsd,
      },
      after: {
        version,
        enabled: input.enabled,
        credits: input.credits,
        displayName: nextDisplayName,
        estimatedCostMicroUsd: nextCost,
      },
    });
    return {
      code: next!.code,
      version,
      enabled: next!.enabled,
      credits: next!.credits,
      displayName: nextDisplayName,
      estimatedCostMicroUsd: nextCost,
    };
  });
  await invalidateCacheTags([CacheTag.aiModels]);
  return result;
}
