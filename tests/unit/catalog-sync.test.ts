import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/db/connect";
import { clearLocalCacheForTests } from "@/lib/cache/cache-service";
import { listCachedActiveModelRows } from "@/modules/generation/catalog-cache";
import { evaluatePriceDrift } from "@/modules/generation/catalog-sync";
import { MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT } from "@/modules/generation/model-registry";

describe("evaluatePriceDrift exact boundaries (TEST-P1-4 unit)", () => {
  const ceiling = MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT;

  it("returns ok up to 90% of ceiling, warning for (90%, 100%], exceeded above 100%", () => {
    expect(evaluatePriceDrift(10, ceiling * 9)).toBe("ok"); // exact 90%
    expect(evaluatePriceDrift(100, Math.floor(ceiling * 90) + 1)).toBe("warning");
    expect(evaluatePriceDrift(10, ceiling * 10)).toBe("warning"); // exact 100%
    expect(evaluatePriceDrift(100, ceiling * 100 + 1)).toBe("exceeded");
  });

  it("treats zero or negative credits as exceeded", () => {
    expect(evaluatePriceDrift(0, 1)).toBe("exceeded");
    expect(evaluatePriceDrift(-2, 100)).toBe("exceeded");
  });
});

describe("listCachedActiveModelRows transaction bypass (IT2-07)", () => {
  it("queries directly without capturing Drizzle transaction handles inside cachedRead", async () => {
    clearLocalCacheForTests();
    const orderBy = vi.fn().mockResolvedValue([
      {
        id: "m1",
        code: "image-draft",
        version: 1,
        active: true,
        enabled: true,
        credits: 2,
        kind: "image",
        displayName: "Draft",
        provider: "alibaba",
        endpoint: "wan",
        tier: "draft",
        estimatedCostMicroUsd: 1000,
        capabilities: null,
        sortOrder: 1,
      },
    ]);
    const where = vi.fn(() => ({ orderBy }));
    const from = vi.fn(() => ({ where }));
    const select = vi.fn(() => ({ from }));
    const tx = { select, rollback: vi.fn() } as unknown as Transaction;

    const first = await listCachedActiveModelRows(tx);
    const second = await listCachedActiveModelRows(tx);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    // Because tx handles bypass L1/Redis cache, select runs on every call
    expect(select).toHaveBeenCalledTimes(2);
  });
});
