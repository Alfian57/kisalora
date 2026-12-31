import { describe, expect, it } from "vitest";
import { evaluateVoucherMargin, PERMANENT_VOUCHER_CODE } from "@/modules/billing/vouchers";
import {
  effectiveMonthlyPriceCents,
  evaluatePlanUnitEconomics,
  plansCatalog,
  resolveCurrentMonthlyWindow,
  resolvePlanPriceCents,
} from "@/modules/plans/catalog";

describe("4-Plan Unit Economics, Decoy Anchor, Annual Billing & Voucher Margin Guardrail", () => {
  it("keeps every paid plan profitable above 44% contribution margin on both Monthly and Annual at 100% credit burn", () => {
    const paid = plansCatalog.filter((p) => p.code !== "explorer");
    expect(paid.map((p) => p.code)).toEqual(["starter", "creator", "studio"]);

    for (const plan of paid) {
      const monthly = evaluatePlanUnitEconomics(plan, "month");
      const annual = evaluatePlanUnitEconomics(plan, "year");
      expect(monthly.contributionCents).toBeGreaterThan(0);
      expect(monthly.contributionPct).toBeGreaterThanOrEqual(50);
      expect(annual.contributionCents).toBeGreaterThan(0);
      expect(annual.contributionPct).toBeGreaterThanOrEqual(44);
      // Annual effective monthly price must be strictly cheaper than monthly price
      expect(effectiveMonthlyPriceCents(plan, "year")).toBeLessThan(plan.priceCents);
      expect(resolvePlanPriceCents(plan, "year")).toBe(plan.annualPriceCents);
    }
  });

  it("ensures Studio anchor decoy is worthy and subsidizes 170+ free Explorer accounts per subscriber", () => {
    const studio = plansCatalog.find((p) => p.code === "studio")!;
    const report = evaluatePlanUnitEconomics(studio, "month");
    expect(report.freeUsersSubsidized).toBeGreaterThanOrEqual(170);
    expect(studio.limits.collaborators).toBe(10);
    expect(studio.limits.priorityQueue).toBe(true);
    expect(studio.limits.premiumGeneration).toBe(true);
  });

  it("verifies permanent KISALORA10 voucher preserves positive margin on monthly, annual, and top-up SKUs", () => {
    expect(PERMANENT_VOUCHER_CODE).toBe("KISALORA10");
    const check = evaluateVoucherMargin(
      {
        discountType: "percentage_capped",
        percentBps: 1000,
        fixedAmountCents: null,
        maxDiscountCents: 300,
        minPurchaseCents: 0,
        appliesTo: "all",
        allowedPlanCodes: null,
      },
      plansCatalog.map((p) => ({
        code: p.code,
        priceCents: p.priceCents,
        annualPriceCents: p.annualPriceCents,
        credits: p.limits.credits,
      })),
    );
    expect(check.safe).toBe(true);
    expect(check.lowestContributionCents).toBeGreaterThan(0);
    expect(check.items.some((i) => i.code === "starter:year")).toBe(true);
    expect(check.items.some((i) => i.code === "creator:year")).toBe(true);
    expect(check.items.some((i) => i.code === "studio:year")).toBe(true);
  });

  it("resets monthly quota windows accurately for annual subscribers", () => {
    const annualStart = new Date("2026-01-15T10:00:00.000Z");

    const midApril = resolveCurrentMonthlyWindow(annualStart, new Date("2026-04-20T12:00:00.000Z"));
    expect(midApril.start.toISOString()).toBe("2026-04-15T10:00:00.000Z");
    expect(midApril.end.toISOString()).toBe("2026-05-15T10:00:00.000Z");

    const earlyApril = resolveCurrentMonthlyWindow(annualStart, new Date("2026-04-10T12:00:00.000Z"));
    expect(earlyApril.start.toISOString()).toBe("2026-03-15T10:00:00.000Z");
    expect(earlyApril.end.toISOString()).toBe("2026-04-15T10:00:00.000Z");
  });
});
