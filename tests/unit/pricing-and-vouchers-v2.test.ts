import { describe, expect, it } from "vitest";
import { topUps } from "@/modules/billing/contracts";
import { PROJECT_PASS_PRICE_CENTS } from "@/modules/billing/project-pass";
import { calculateVoucherDiscount } from "@/modules/billing/vouchers";
import {
  evaluatePlanUnitEconomics,
  plansCatalog,
  resolvePlanPriceCents,
} from "@/modules/plans/catalog";
import { formatRegionalPrice } from "@/modules/plans/pricing-display";

describe("Psychological Pricing (USD & IDR), Top-Ups & Zero-Loss Unit Economics", () => {
  it("uses psychological USD price anchors and clean .000 IDR display anchors across all plans, project pass, and top-ups", () => {
    const byCode = Object.fromEntries(plansCatalog.map((p) => [p.code, p]));
    expect(byCode.starter.priceCents).toBe(1299);
    expect(byCode.starter.annualPriceCents).toBe(11988);
    expect(byCode.creator.priceCents).toBe(2999);
    expect(byCode.creator.annualPriceCents).toBe(28788);
    expect(byCode.studio.priceCents).toBe(7999);
    expect(byCode.studio.annualPriceCents).toBe(76788);
    expect(PROJECT_PASS_PRICE_CENTS).toBe(1499);

    expect(topUps.small).toMatchObject({ credits: 300, priceCents: 999 });
    expect(topUps.medium).toMatchObject({ credits: 1000, priceCents: 2799 });
    expect(topUps.large).toMatchObject({ credits: 2500, priceCents: 5999 });
    expect(topUps.mega).toMatchObject({ credits: 6000, priceCents: 12999 });

    // Psychological IDR anchors end in clean .000 rupiah
    expect(formatRegionalPrice(999, "IDR", "id").amount).toBe(185_000);
    expect(formatRegionalPrice(1299, "IDR", "id").amount).toBe(239_000);
    expect(formatRegionalPrice(1499, "IDR", "id").amount).toBe(279_000);
    expect(formatRegionalPrice(2799, "IDR", "id").amount).toBe(515_000);
    expect(formatRegionalPrice(2999, "IDR", "id").amount).toBe(549_000);
    expect(formatRegionalPrice(5999, "IDR", "id").amount).toBe(1_099_000);
    expect(formatRegionalPrice(7999, "IDR", "id").amount).toBe(1_469_000);
    expect(formatRegionalPrice(12999, "IDR", "id").amount).toBe(2_389_000);
  });

  it("maintains >57% net contribution margin at 100% credit burn across every paid tier and prevents top-up cannibalization", () => {
    for (const plan of plansCatalog) {
      if (plan.code === "explorer") continue;
      for (const interval of ["month", "year"] as const) {
        const econ = evaluatePlanUnitEconomics(plan, interval);
        expect(econ.contributionCents, `${plan.code}/${interval}`).toBeGreaterThan(0);
        expect(econ.contributionPct, `${plan.code}/${interval}`).toBeGreaterThanOrEqual(57);
      }
    }

    const studioMonthly = plansCatalog.find((p) => p.code === "studio")!;
    const studioPerCredit = resolvePlanPriceCents(studioMonthly, "month") / studioMonthly.limits.credits;
    for (const [code, pack] of Object.entries(topUps)) {
      const packPerCredit = pack.priceCents / pack.credits;
      expect(packPerCredit, `topup ${code} must not undercut Studio $/credit`).toBeGreaterThan(studioPerCredit);
      // Even at 100% credit burn ($0.0042/cr = 0.42 cents/cr) + Dodo fee (7.5% + 45c), net margin is strongly positive
      const apiCeilingCents = pack.credits * 0.42;
      const dodoFeeCents = pack.priceCents * 0.075 + 45;
      const netMarginPct = ((pack.priceCents - apiCeilingCents - dodoFeeCents) / pack.priceCents) * 100;
      expect(netMarginPct, `topup ${code} net margin`).toBeGreaterThan(55);
    }
  });

  it("grants unlimited monthly exports and unlimited duration to every plan while keeping Explorer 720p watermarked", () => {
    for (const plan of plansCatalog) {
      expect(plan.limits.renders).toBeNull();
      expect(plan.limits.maxRenderSeconds).toBeNull();
      if (plan.code === "explorer") {
        expect(plan.limits.maxRenderHeight).toBe(720);
        expect(plan.limits.renderWatermark).toBe(true);
      } else {
        expect(plan.limits.maxRenderHeight).toBe(1080);
        expect(plan.limits.renderWatermark).toBe(false);
      }
    }
  });

  it("computes 100% Free Plan voucher discount with $0 subtotal and $0 external tax", () => {
    const freeResult = calculateVoucherDiscount(2999, {
      discountType: "percentage",
      percentBps: 10_000,
      fixedAmountCents: null,
      maxDiscountCents: null,
      minPurchaseCents: 0,
      appliesTo: "subscription",
      allowedPlanCodes: ["creator"],
      isFreePlanVoucher: true,
    });
    expect(freeResult).toEqual({
      originalPriceCents: 2999,
      discountCents: 2999,
      finalPriceCents: 0,
      estimatedTaxCents: 0,
    });

    const cappedResult = calculateVoucherDiscount(7999, {
      discountType: "percentage_capped",
      percentBps: 1000,
      fixedAmountCents: null,
      maxDiscountCents: 300,
      minPurchaseCents: 0,
      appliesTo: "all",
      allowedPlanCodes: null,
      isFreePlanVoucher: false,
    });
    expect(cappedResult.discountCents).toBe(300);
    expect(cappedResult.finalPriceCents).toBe(7699);
  });
});
