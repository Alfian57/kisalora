import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
import {
  effectiveMonthlyPriceCents,
  evaluatePlanUnitEconomics,
  isModelAllowedForPlan,
  planLimits,
  plansCatalog,
  requiredPlanForModel,
  resolveCurrentMonthlyWindow,
  resolvePlanPriceCents,
} from "@/modules/plans/catalog";
import { enforceCount } from "@/modules/plans/entitlements";
import {
  displayCurrencyForLocale,
  formatExportDuration,
  formatRegionalPrice,
  localizedPrice,
  psychologicalIdrAmount,
  type DisplayCurrency,
} from "@/modules/plans/pricing-display";

describe("plans/pricing-display", () => {
  it("selects IDR only for the id locale and USD otherwise", () => {
    expect(displayCurrencyForLocale("id")).toBe("IDR");
    expect(displayCurrencyForLocale("en")).toBe("USD");
    expect(displayCurrencyForLocale("fr")).toBe("USD");
  });

  it("converts cents to rounded IDR and exact USD with expected formatting options", () => {
    expect(localizedPrice(900, "id")).toEqual({
      amount: psychologicalIdrAmount(900),
      currency: "IDR",
      prefix: "Rp",
      options: {
        style: "currency",
        currency: "IDR",
        currencyDisplay: "symbol",
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      },
      numberOptions: { maximumFractionDigits: 0 },
    });

    const usd = localizedPrice(1950, "en");
    expect(usd.amount).toBe(19.5);
    expect(usd.currency).toBe("USD");
    expect(usd.prefix).toBe("USD");
    expect(usd.options.minimumFractionDigits).toBe(0);
    expect(usd.options.maximumFractionDigits).toBe(2);
    expect(usd.options.currencyDisplay).toBe("code");
    expect(usd.options.style).toBe("currency");
    expect(usd.options.currency).toBe("USD");
    expect(usd.numberOptions).toEqual({ maximumFractionDigits: 2 });

    expect(localizedPrice(0, "id").amount).toBe(0);
    expect(localizedPrice(0, "en").amount).toBe(0);
  });

  it("formats regional prices with expected rounding, currencyDisplay, and fraction digits", () => {
    const usdWhole = formatRegionalPrice(1000, "USD", "en");
    expect(usdWhole.amount).toBe(10);
    expect(usdWhole.currency).toBe("USD");
    expect(usdWhole.formatted).toContain("USD");
    expect(usdWhole.formatted).not.toContain(".00");

    const usdFrac = formatRegionalPrice(1950, "USD", "en");
    expect(usdFrac.amount).toBe(19.5);
    expect(usdFrac.formatted).toContain("19.50");

    const idr = formatRegionalPrice(1000, "IDR", "id");
    expect(idr.amount).toBe(psychologicalIdrAmount(1000));
    expect(idr.currency).toBe("IDR");
    expect(idr.formatted).toContain("Rp");

    const eur = formatRegionalPrice(1000, "EUR", "en");
    expect(eur.amount).toBe(9.2);
    expect(eur.formatted).toContain("€");

    const fallback = formatRegionalPrice(1000, "ZZZ" as DisplayCurrency, "en");
    expect(fallback.amount).toBe(10);
  });

  it("formats export durations cleanly for unlimited, seconds, minutes, and mixed values", () => {
    expect(formatExportDuration(null, "en")).toBe("Unlimited duration");
    expect(formatExportDuration(null, "id")).toBe("Durasi bebas");
    expect(formatExportDuration(0, "en")).toBe("Unlimited duration");
    expect(formatExportDuration(45, "en")).toBe("45 seconds");
    expect(formatExportDuration(60, "en")).toBe("1 minute");
    expect(formatExportDuration(90, "en")).toBe("1 minute 30 seconds");
    expect(formatExportDuration(125, "id")).toBe("2 menit 5 detik");
  });
});

describe("plans/catalog pricing and windows", () => {
  it("resolves monthly, explicit annual, and discounted fallback annual prices", () => {
    const plan = { priceCents: 1000, annualPriceCents: 9000 };
    expect(resolvePlanPriceCents(plan, "month")).toBe(1000);
    expect(resolvePlanPriceCents(plan, "year")).toBe(9000);
    expect(effectiveMonthlyPriceCents(plan, "month")).toBe(1000);
    expect(effectiveMonthlyPriceCents(plan, "year")).toBe(750);

    expect(resolvePlanPriceCents({ priceCents: 1000, annualPriceCents: 0 }, "year")).toBe(9600);
    expect(resolvePlanPriceCents({ priceCents: 1000, annualPriceCents: null }, "year")).toBe(9600);
  });

  it("resolves monthly quota windows across null, future, month-end, and multi-month spans", () => {
    const now = new Date("2026-03-15T12:00:00.000Z");
    expect(resolveCurrentMonthlyWindow(null, now)).toEqual({
      start: new Date("2026-03-01T00:00:00.000Z"),
      end: new Date("2026-04-01T00:00:00.000Z"),
    });
    expect(resolveCurrentMonthlyWindow(new Date("2026-04-01T00:00:00.000Z"), now)).toEqual({
      start: new Date("2026-03-01T00:00:00.000Z"),
      end: new Date("2026-04-01T00:00:00.000Z"),
    });

    const anchored = resolveCurrentMonthlyWindow(new Date("2026-01-31T08:00:00.000Z"), new Date("2026-03-01T07:59:59.000Z"));
    expect(anchored.start.toISOString()).toBe("2026-02-28T08:00:00.000Z");
    expect(anchored.end.toISOString()).toBe("2026-03-31T08:00:00.000Z");

    const advanced = resolveCurrentMonthlyWindow(new Date("2025-12-10T00:00:00.000Z"), new Date("2026-03-20T00:00:00.000Z"));
    expect(advanced.start.toISOString()).toBe("2026-03-10T00:00:00.000Z");
    expect(advanced.end.toISOString()).toBe("2026-04-10T00:00:00.000Z");

    const sameMonthBeforeAnchor = resolveCurrentMonthlyWindow(new Date("2026-01-25T00:00:00.000Z"), new Date("2026-03-10T00:00:00.000Z"));
    expect(sameMonthBeforeAnchor.start.toISOString()).toBe("2026-02-25T00:00:00.000Z");
    expect(sameMonthBeforeAnchor.end.toISOString()).toBe("2026-03-25T00:00:00.000Z");
  });

  it("evaluates unit economics accurately for explorer and paid plans across intervals", () => {
    const byCode = Object.fromEntries(plansCatalog.map((p) => [p.code, p]));
    const exp = evaluatePlanUnitEconomics(byCode.explorer, "month");
    expect(exp.monthlyRevenueCents).toBe(0);
    expect(exp.paymentFeeCents).toBe(0);
    expect(exp.variableReserveCents).toBe(5);
    expect(exp.contributionCents).toBe(-(exp.apiCeilingCents + 5));
    expect(exp.contributionPct).toBe(0);
    expect(exp.freeUsersSubsidized).toBe(0);

    const starterMonth = evaluatePlanUnitEconomics(byCode.starter, "month");
    expect(starterMonth.monthlyRevenueCents).toBe(byCode.starter.priceCents);
    expect(starterMonth.variableReserveCents).toBe(75);
    expect(starterMonth.contributionCents).toBe(
      starterMonth.monthlyRevenueCents - starterMonth.apiCeilingCents - starterMonth.paymentFeeCents - 75,
    );
    expect(starterMonth.freeUsersSubsidized).toBe(Math.max(0, Math.floor(starterMonth.contributionCents / 24)));

    const creatorYear = evaluatePlanUnitEconomics(byCode.creator, "year", { paymentFeeBps: 500, paymentFeeFixedCents: 30 });
    expect(creatorYear.variableReserveCents).toBe(180);
    expect(creatorYear.monthlyRevenueCents).toBe(Math.round(byCode.creator.annualPriceCents / 12));
    expect(creatorYear.paymentFeeCents).toBe(Math.round((Math.round((byCode.creator.annualPriceCents * 500) / 10_000) + 30) / 12));

    const studioMonth = evaluatePlanUnitEconomics(byCode.studio, "month");
    expect(studioMonth.variableReserveCents).toBe(450);
    expect(studioMonth.contributionPct).toBe(Number(((studioMonth.contributionCents / studioMonth.monthlyRevenueCents) * 100).toFixed(1)));

    const zeroPlan = evaluatePlanUnitEconomics({ ...byCode.starter, priceCents: 0, annualPriceCents: 0 }, "month");
    expect(zeroPlan.monthlyRevenueCents).toBe(0);
    expect(zeroPlan.contributionPct).toBe(0);
  });
});

describe("plans/catalog", () => {
  it("validates every catalog plan and keeps tier prices and quotas monotonically non-decreasing", () => {
    expect(plansCatalog.map((p) => p.code)).toEqual(["explorer", "starter", "creator", "studio"]);

    for (const plan of plansCatalog) {
      expect(planLimits.safeParse(plan.limits).success).toBe(true);
    }

    for (let i = 1; i < plansCatalog.length; i++) {
      const prev = plansCatalog[i - 1];
      const curr = plansCatalog[i];
      expect(curr.priceCents).toBeGreaterThan(prev.priceCents);
      expect(curr.limits.universes).toBeGreaterThanOrEqual(prev.limits.universes);
      expect(curr.limits.characters).toBeGreaterThanOrEqual(prev.limits.characters);
      expect(curr.limits.locations).toBeGreaterThanOrEqual(prev.limits.locations);
      expect(curr.limits.stories).toBeGreaterThanOrEqual(prev.limits.stories);
      expect(curr.limits.credits).toBeGreaterThanOrEqual(prev.limits.credits);
      expect(curr.limits.storageBytes).toBeGreaterThanOrEqual(prev.limits.storageBytes);
      expect(curr.limits.jobs).toBeGreaterThanOrEqual(prev.limits.jobs);
      expect(curr.limits.monthlyLlmCalls).toBeGreaterThanOrEqual(prev.limits.monthlyLlmCalls);
      if (curr.limits.renders !== null && prev.limits.renders !== null) {
        expect(curr.limits.renders).toBeGreaterThanOrEqual(prev.limits.renders);
      }
    }
  });

  it("matches Option B Explorer and Starter project, storage, and text-entity limits", () => {
    const byCode = Object.fromEntries(plansCatalog.map((p) => [p.code, p.limits]));
    expect(byCode.explorer).toMatchObject({
      universes: 3,
      storageBytes: 500_000_000,
      characters: 5,
      locations: 5,
      stories: 3,
    });
    expect(byCode.starter).toMatchObject({
      universes: 5,
      storageBytes: 2_000_000_000,
      characters: 10,
      locations: 10,
      stories: 5,
    });
  });

  it("applies safe defaults in planLimits and rejects negative or fractional counts", () => {
    const parsed = planLimits.parse({
      universes: 1,
      characters: 1,
      locations: 1,
      stories: 1,
      scenes: 1,
      shots: 1,
      storageBytes: 0,
      versions: 1,
      jobs: 1,
      credits: 0,
      creditPeriod: "once",
      renders: 0,
      maxRenderSeconds: 0,
      maxRenderHeight: 0,
      fullReferenceKit: false,
      advancedContinuity: false,
      standardVideo: false,
      premiumGeneration: false,
      individualShotRegeneration: false,
      sequencer: false,
      priorityQueue: false,
    });
    expect(parsed.monthlyLlmCalls).toBe(20);
    expect(parsed.modelMonthlyCaps).toEqual({});
    expect(parsed.allowedModelCodes).toContain("image-draft");

    expect(planLimits.safeParse({ ...parsed, credits: -1 }).success).toBe(false);
    expect(planLimits.safeParse({ ...parsed, universes: 1.5 }).success).toBe(false);
  });

  it("checks model entitlement and resolves the lowest required plan", () => {
    const explorer = plansCatalog[0].limits;
    expect(isModelAllowedForPlan(explorer, "image-draft")).toBe(true);
    expect(isModelAllowedForPlan(explorer, "image-wan-pro")).toBe(false);
    expect(isModelAllowedForPlan({ ...explorer, allowedModelCodes: [] }, "image-draft")).toBe(false);

    expect(requiredPlanForModel("image-draft")).toBe("explorer");
    expect(requiredPlanForModel("image-reference")).toBe("starter");
    expect(requiredPlanForModel("audio-scribe")).toBe("starter");
    expect(requiredPlanForModel("image-nano-banana-3")).toBe("creator");
    expect(requiredPlanForModel("video-veo-pro-8s")).toBe("studio");
    expect(requiredPlanForModel("llm-gemini-pro")).toBe("studio");
    expect(requiredPlanForModel("nonexistent-model")).toBeNull();
  });

  it("allows unlimited exports across all plans while keeping Explorer 720p watermarked and paid plans 1080p watermark-free", () => {
    const byCode = Object.fromEntries(plansCatalog.map((p) => [p.code, p.limits]));
    expect(byCode.explorer.renders).toBeNull();
    expect(byCode.explorer.maxRenderSeconds).toBeNull();
    expect(byCode.explorer.maxRenderHeight).toBe(720);
    expect(byCode.explorer.renderWatermark).toBe(true);
    expect(byCode.explorer.aiAutoCaption).toBe(false);
    expect(isModelAllowedForPlan(byCode.explorer, "audio-scribe")).toBe(false);

    for (const paid of ["starter", "creator", "studio"] as const) {
      expect(byCode[paid].renders).toBeNull();
      expect(byCode[paid].maxRenderSeconds).toBeNull();
      expect(byCode[paid].maxRenderHeight).toBe(1080);
      expect(byCode[paid].renderWatermark).toBe(false);
      expect(byCode[paid].aiAutoCaption).toBe(true);
      expect(isModelAllowedForPlan(byCode[paid], "audio-scribe")).toBe(true);
    }
  });
});

describe("plans/entitlements", () => {
  it("allows counts strictly below the limit and throws 403 PLAN_LIMIT_REACHED at or above it", () => {
    expect(() => enforceCount(0, 1)).not.toThrow();
    expect(() => enforceCount(2, 3)).not.toThrow();

    for (const [used, limit] of [
      [3, 3],
      [4, 3],
      [0, 0],
    ] as const) {
      let caught: unknown;
      try {
        enforceCount(used, limit);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({
        status: 403,
        code: "PLAN_LIMIT_REACHED",
        messageKey: "errors.planLimit",
      });
    }
  });
});
