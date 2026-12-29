import { describe, expect, it } from "vitest";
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
