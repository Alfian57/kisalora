import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { plans } from "@/db/schema";
import { cachedRead } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { planLimits, type PlanCode } from "./catalog";

export type CatalogPlan = {
  id: string;
  code: PlanCode;
  version: number;
  priceCents: number;
  annualPriceCents: number;
  currency: "USD";
  active: boolean;
  limits: ReturnType<typeof planLimits.parse>;
};

export async function activePlanCatalog(): Promise<CatalogPlan[]> {
  return cachedRead({
    namespace: "plans",
    key: "active",
    tags: [CacheTag.plans],
    ttlSeconds: 900,
    staleSeconds: 300,
    l1TtlSeconds: 15,
    loader: async () => {
      const rows = await getDatabase().select().from(plans).where(eq(plans.active, true)).orderBy(asc(plans.code));
      return rows.map((plan) => ({
        id: plan.id,
        code: plan.code,
        version: plan.version,
        priceCents: plan.priceCents,
        annualPriceCents: plan.annualPriceCents,
        currency: "USD",
        active: plan.active,
        limits: planLimits.parse(plan.limits),
      }));
    },
  });
}
