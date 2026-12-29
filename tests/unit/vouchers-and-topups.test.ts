import { describe, expect, it } from "vitest";
import { updateTopUpPackInput } from "@/modules/billing/topups";
import { evaluateVoucherMargin, voucherInput } from "@/modules/billing/vouchers";
import { plansCatalog } from "@/modules/plans/catalog";

describe("vouchers margin & top-up input validation (TEST-P0-8 unit)", () => {
  it("validates voucherInput discount type rules and evaluates margin against custom topUpPacks", () => {
    const pct = voucherInput.parse({
      code: "save10",
      name: "Save 10%",
      discountType: "percentage_capped",
      percentBps: 1000,
      maxDiscountCents: 300,
      appliesTo: "all",
    });
    expect(pct.code).toBe("SAVE10");

    const planSummaries = plansCatalog.map((p) => ({
      code: p.code,
      priceCents: p.priceCents,
      annualPriceCents: p.annualPriceCents,
      credits: p.limits.credits,
    }));
    const marginDefault = evaluateVoucherMargin(
      {
        discountType: pct.discountType,
        percentBps: pct.percentBps ?? null,
        fixedAmountCents: pct.fixedAmountCents ?? null,
        maxDiscountCents: pct.maxDiscountCents ?? null,
        appliesTo: pct.appliesTo,
        allowedPlanCodes: pct.allowedPlanCodes ?? null,
        minPurchaseCents: pct.minPurchaseCents,
      },
      planSummaries,
    );
    expect(marginDefault.safe).toBe(true);

    // Custom DB top-up pack with razor-thin price triggers low margin detection (BUG-036)
    const freeVoucher = voucherInput.parse({
      code: "CHEAPTOP",
      name: "Cheap Topup",
      discountType: "fixed",
      fixedAmountCents: 200,
      appliesTo: "topup",
    });
    const customMargin = evaluateVoucherMargin(
      {
        discountType: freeVoucher.discountType,
        percentBps: freeVoucher.percentBps ?? null,
        fixedAmountCents: freeVoucher.fixedAmountCents ?? null,
        maxDiscountCents: freeVoucher.maxDiscountCents ?? null,
        appliesTo: freeVoucher.appliesTo,
        allowedPlanCodes: freeVoucher.allowedPlanCodes ?? null,
        minPurchaseCents: freeVoucher.minPurchaseCents,
      },
      planSummaries,
      [
        {
          code: "small",
          credits: 1000,
          priceCents: 250,
        },
      ],
    );
    expect(customMargin.safe).toBe(false);
    expect(customMargin.lowestContributionCents).toBeLessThan(0);
  });

  it("validates updateTopUpPackInput bounds strictly", () => {
    expect(updateTopUpPackInput.safeParse({ name: "Pack", credits: 100, priceCents: 500, active: true }).success).toBe(true);
    expect(updateTopUpPackInput.safeParse({ credits: 0 }).success).toBe(false);
    expect(updateTopUpPackInput.safeParse({ priceCents: -10 }).success).toBe(false);
    expect(updateTopUpPackInput.safeParse({ extraField: true }).success).toBe(false);
  });
});
