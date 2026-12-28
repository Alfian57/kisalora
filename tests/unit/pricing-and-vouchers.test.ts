import { describe, expect, it } from "vitest";
import {
  calculateVoucherDiscount,
  evaluateVoucherMargin,
  PERMANENT_VOUCHER_CODE,
} from "@/modules/billing/vouchers";
import {
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  modelRegistry,
} from "@/modules/generation/model-registry";

const planCatalog = [
  { code: "explorer", priceCents: 0, credits: 30 },
  { code: "starter", priceCents: 900, credits: 400 },
  { code: "creator", priceCents: 1900, credits: 1200 },
  { code: "studio", priceCents: 3900, credits: 3000 },
];

describe("model registry unit economics", () => {
  it("keeps every model inside the $0.0042/credit API cost ceiling", () => {
    expect(modelRegistry.length).toBeGreaterThanOrEqual(20);
    for (const model of modelRegistry) {
      const costPerCredit = model.estimatedCostMicroUsd / model.credits;
      expect(costPerCredit, `${model.code} exceeds ceiling`).toBeLessThanOrEqual(
        MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
      );
    }
  });
});

describe("voucher discount calculation", () => {
  it("computes fixed, percentage, and percentage_capped discounts accurately", () => {
    expect(
      calculateVoucherDiscount(1900, {
        discountType: "fixed",
        percentBps: null,
        fixedAmountCents: 250,
        maxDiscountCents: null,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      }),
    ).toEqual({ originalPriceCents: 1900, discountCents: 250, finalPriceCents: 1650, estimatedTaxCents: 0 });

    expect(
      calculateVoucherDiscount(1900, {
        discountType: "percentage",
        percentBps: 1500,
        fixedAmountCents: null,
        maxDiscountCents: null,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      }),
    ).toEqual({ originalPriceCents: 1900, discountCents: 285, finalPriceCents: 1615, estimatedTaxCents: 0 });

    expect(
      calculateVoucherDiscount(3900, {
        discountType: "percentage_capped",
        percentBps: 1000,
        fixedAmountCents: null,
        maxDiscountCents: 300,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      }),
    ).toEqual({ originalPriceCents: 3900, discountCents: 300, finalPriceCents: 3600, estimatedTaxCents: 0 });
  });

  it("never reduces the final price below 1 cent", () => {
    const result = calculateVoucherDiscount(100, {
      discountType: "fixed",
      percentBps: null,
      fixedAmountCents: 500,
      maxDiscountCents: null,
      minPurchaseCents: 0,
      appliesTo: "all",
      allowedPlanCodes: null,
    });
    expect(result.finalPriceCents).toBe(1);
    expect(result.discountCents).toBe(99);
  });
});

describe("voucher profitability guardrail", () => {
  it(`confirms permanent voucher ${PERMANENT_VOUCHER_CODE} is profitable across all paid plans and top-ups`, () => {
    const evaluation = evaluateVoucherMargin(
      {
        discountType: "percentage_capped",
        percentBps: 1000,
        fixedAmountCents: null,
        maxDiscountCents: 300,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      },
      planCatalog,
    );
    expect(evaluation.safe).toBe(true);
    expect(evaluation.lowestContributionCents).toBeGreaterThanOrEqual(100);
    expect(evaluation.lowestContributionPct).toBeGreaterThanOrEqual(20);
    expect(evaluation.items.every((item) => item.profitable)).toBe(true);
  });

  it("flags an excessive 80% voucher as unsafe margin", () => {
    const evaluation = evaluateVoucherMargin(
      {
        discountType: "percentage",
        percentBps: 8000,
        fixedAmountCents: null,
        maxDiscountCents: null,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      },
      planCatalog,
    );
    expect(evaluation.safe).toBe(false);
    expect(evaluation.lowestContributionCents).toBeLessThan(0);
  });
});
